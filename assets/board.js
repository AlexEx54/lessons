/* The board of a lesson or a free one: its sheets and what the others are shown.
   The parts are in the files next to this one: -scene (content), -sync (saving), -view (drawing), -camera, -follow, -pointer,
   and for those who may change it -toolbar, -gestures, -eraser, -selection, -editor, -images, -keyboard and -history. */
(() => {
  'use strict';

  const { HOME, MAX_PAGES, MAX_OBJECTS, newId } = window.BoardScene;
  const { freePlace, overlap, overview } = window.BoardGeometry;
  // One press on «+» or «−».
  const ZOOM_STEP = Math.SQRT2;
  const SIGHT_DELAY_MS = 250;
  // Room for a few words.
  const LABEL = { w: 320, h: 80 };

  // `api` is the address of the lesson or the free board on the server, `send` passes a message to the others.
  // `place` is where the board is on its page:
  //   mode              — 'board', 'split' next to an exercise or 'task' while the board is closed;
  //   show(mode)        — change it;
  //   offer(available)  — whether this participant may open the board;
  //   report(unsaved, message) — whether something waits for saving;
  //   attach({ open, close, onLayout }) — what the place calls by its own buttons and after it moved the board.
  // `stash(objects)` is the class's «Копилка», if there is one.
  // `canAddImages` is false for guests of a free board; `startsOnLast` opens the last sheet instead of the first.
  function create({ api, role, send, notify, place, stash, canAddImages = true, startsOnLast = false }) {
    const teacher = role === 'teacher';
    const byId = id => document.getElementById('board-' + id);
    const board = document.getElementById('board');
    const sheet = byId('sheet');
    const status = byId('status'), retry = byId('retry'), reload = byId('reload');
    const prev = byId('prev'), next = byId('next'), add = byId('add'), remove = byId('remove-page'), lock = byId('lock');
    const gather = byId('gather'), lost = byId('lost');
    const paper = board.querySelector('.board-paper');
    // The open sheet by its ID and its current place among the others.
    let openPage, index = startsOnLast ? Infinity : 0;
    // What the class was shown last.
    let presentedView, requestedPage, shownPage, viewError, sightTimer;
    // The areas of the sheets the viewer has left, by their ID.
    const areas = new Map();
    // A page that has been connected knows its own view better than the server.
    let connectedBefore = false;

    const sync = window.BoardSync.create({ api, role, send,
      beforeLoad: () => tools.settle(), onChange: refresh });
    const page = () => sync.visible[index];
    const numberOf = pageId => sync.pages.findIndex(item => item.id === pageId) + 1;
    const imagesUrl = `${api}/board/images`;
    const view = window.BoardView.create({ sheet, imageUrl: asset => `${imagesUrl}/${asset}?role=${role}` });
    const camera = window.BoardCamera.create(paper, {
      onChange() {
        tools.follow();
        follower.refresh();
        watchSight();
      },
      onMove() {
        follower.leave();
        if (teacher) guide.moved();
      },
    });
    const guide = window.BoardFollow.createGuide({ camera, send, presented: () => !board.hidden && presentedView?.pageId === openPage && openPage });
    const follower = window.BoardFollow.createFollower({ frame: paper, camera, button: byId('to-teacher'), openPage: () => openPage, numberOf });
    byId('zoom-out').addEventListener('click', () => camera.zoomBy(1 / ZOOM_STEP));
    byId('zoom-in').addEventListener('click', () => camera.zoomBy(ZOOM_STEP));
    for (const id of ['show-all', 'lost']) byId(id).addEventListener('click', () => { follower.leave(); showAll(); });
    byId('to-teacher').addEventListener('click', () => {
      follower.join();
      if (follower.pageId === openPage) follower.look();
      else select(numberOf(follower.pageId) - 1);
    });
    gather.addEventListener('click', () => {
      present();
      notify('Ученики видят то же место, что и вы.');
    });
    const pointer = window.BoardPointer.create({ spot: byId('point'), send });
    // A student only watches the teacher's pointer.
    const hidePointer = () => { if (teacher) pointer.hide(); };
    // The sheets, the lock and the pointer stay with the teacher.
    board.classList.toggle('board-teacher', teacher);
    add.hidden = remove.hidden = lock.hidden = gather.hidden = byId('tool-point').hidden = !teacher;
    byId('image').hidden = !canAddImages;
    const tools = createTools();

    // Everything that changes a sheet.
    function createTools() {
      const history = window.BoardHistory.create();
      const undo = byId('undo'), redo = byId('redo');
      // What the others are still drawing cannot be touched until it is finished, and what they are taking away is gone.
      const objects = () => (sync.local[index]?.objects ?? []).filter(({ id }) => view.node(id));
      const onPage = (changes, pageId = page().id) => changes.map(change => ({ ...change, pageId }));
      const saved = () => sync.pages[index].objects;
      const depths = () => objects().map(object => object.z ?? 0);

      function step(changes) {
        settle();
        if (sync.editable()) sync.edit(onPage(changes()));
      }
      // The board as the tools see it: the open sheet, which they change by drafts and finished changes.
      const desk = {
        objects, notify,
        editable: sync.editable,
        pageId: () => page().id,
        // The saved object as a list, empty when there is none.
        kept: id => saved().filter(object => object.id === id),
        top: () => Math.max(0, ...depths()) + 1,
        bottom: () => Math.min(0, ...depths()) - 1,
        hasRoom(count = 1) {
          const enough = saved().length + count <= MAX_OBJECTS;
          if (!enough) notify('На листе слишком много объектов. Добавьте новый лист.');
          return enough;
        },
        // Whoever works on the board stays where the work is.
        preview(changes) {
          if (changes.length) follower.leave();
          sync.preview(onPage(changes));
        },
        edit(changes) {
          follower.leave();
          sync.edit(onPage(changes));
        },
        remember(before, after) { history.record(page().id, before, after); refreshTools(); },
        commit(changes) {
          const before = saved();
          const created = changes.filter(({ kind, object }) => kind === 'put' && !desk.kept(object.id).length);
          if (!changes.length || (created.length && !desk.hasRoom(created.length))) { sync.preview([]); return false; }
          desk.edit(changes);
          desk.remember(before, saved());
          return true;
        },
        freePlace: findPlace,
        // A finished object from outside. Its sheet may be no longer the open one.
        place(object, pageId = page().id) {
          const target = sync.pages.find(item => item.id === pageId);
          if (!target || !sync.editable()) { notify('Доска сейчас недоступна. Попробуйте ещё раз.'); return; }
          if (pageId !== page().id) {
            const put = { ...object, z: Math.max(0, ...target.objects.map(item => item.z ?? 0)) + 1 };
            sync.edit([{ kind: 'put', pageId, object: put }]);
            history.record(pageId, target.objects, [...target.objects, put]);
            return;
          }
          if (!desk.commit([{ kind: 'put', object: { ...object, z: desk.top() } }])) return;
          toolbar.select('select');
          selection.set([object.id]);
        },
        typing: () => Boolean(editor.id),
        changeTyped: fields => editor.change(fields),
        finishTyping: () => editor.finish(),
        undo: () => step(() => history.undo(page().id)),
        redo: () => step(() => history.redo(page().id)),
      };

      const editor = window.BoardEditor.create({ field: byId('editor'), camera, view, desk });
      const selection = window.BoardSelection.create({ camera, view, desk, stash, edit: object => gestures.edit(object) });
      const toolbar = window.BoardToolbar.create({ root: board, frame: paper,
        onSelect(name) {
          gestures?.cancel();
          editor.finish();
          if (name !== 'select') selection.clear();
          hidePointer();
        } });
      if (teacher) pointer.follow(paper, { active: () => toolbar.tool.name === 'point' && sync.editable(), toField: camera.toField,
        onPoint: point => guide.cover([{ ...point, w: 0, h: 0 }]) });
      const gestures = window.BoardGestures.create({ frame: paper, camera, view, desk, selection, editor, toolbar });
      const images = window.BoardImages.create({ url: `${imagesUrl}?role=${role}`, button: byId('image'), input: byId('file'), desk, allowed: canAddImages });
      window.BoardKeyboard.create({ origin: api, board, frame: paper, camera, desk, selection, toolbar, gestures, images });

      byId('tools').addEventListener('click', event => {
        const name = event.target.closest('button[data-tool]')?.dataset.tool;
        if (!name) return;
        toolbar.select(name);
        // Without a pointer there is nowhere to press on the sheet.
        if (event.detail === 0 && ['text', 'card', 'note', 'frame'].includes(name)) gestures.use(name, findPlace());
      });
      undo.addEventListener('click', desk.undo);
      redo.addEventListener('click', desk.redo);
      paper.addEventListener('dragover', event => {
        if (event.dataTransfer.types.includes('Files') && sync.editable()) event.preventDefault();
      });
      paper.addEventListener('drop', event => {
        if (!event.dataTransfer.files.length || !sync.editable()) return;
        event.preventDefault();
        images.add(event.dataTransfer.files, camera.toField(event.clientX, event.clientY));
      });

      // Objects added one after another without a pointer should not cover each other.
      function findPlace(size = LABEL, pageId = page().id) {
        if (pageId === page().id) return freePlace(objects().map(view.bounds), size, camera.area());
        // Labels of a sheet that is not open have no size yet.
        const others = sync.pages.find(item => item.id === pageId)?.objects ?? [];
        return freePlace(others.map(object => ({ ...LABEL, ...object })), size, HOME);
      }

      // Finish typing and drop an unfinished gesture before the sheet changes under them.
      function settle() {
        gestures.cancel();
        editor.finish();
      }
      function refreshTools() {
        const editable = sync.editable(), id = page()?.id;
        // Without a connection the tools stay in their place and wait, under the lock there are none.
        byId('tools').hidden = !sync.allowed();
        board.classList.toggle('board-can-edit', sync.allowed());
        board.classList.toggle('board-waiting', !editable);
        for (const button of byId('tools').querySelectorAll('button')) button.disabled = !editable;
        undo.disabled = !editable || !history.canUndo(id);
        redo.disabled = !editable || !history.canRedo(id);
        editor.place();
        selection.refresh();
      }
      return { settle, refresh: refreshTools,
        // The panel over the selection stays in sight when the field moves.
        follow: selection.refresh,
        leavePage() { settle(); selection.clear(); toolbar.closePopover(); hidePointer(); },
        clearPage: () => desk.commit(objects().map(({ id }) => ({ kind: 'remove', objectId: id }))),
        forget: history.clear };
    }

    function update() {
      const count = sync.pages.length;
      const title = count ? `Лист ${index + 1} из ${count}` : sync.loading ? 'Загрузка…' : 'Доска';
      if (byId('count').textContent !== title) byId('count').textContent = title;
      prev.disabled = !count || !index;
      next.disabled = index + 1 >= count;
      add.disabled = !sync.editable() || count >= MAX_PAGES;
      add.title = count >= MAX_PAGES ? 'Достигнут лимит листов' : 'Добавить лист';
      // The board always has a sheet, so the only one is wiped instead.
      remove.disabled = !sync.editable() || (count === 1 && !page().objects.length);
      remove.title = count === 1 ? 'Очистить лист' : 'Удалить лист';
      remove.setAttribute('aria-label', remove.title);
      follower.refresh();
      const { connected, loading, readError, writeError } = sync;
      const error = readError || viewError || writeError;
      const unsaved = sync.unsaved();
      const message = !connected ? (unsaved ? 'Нет связи. Изменения не сохранены' : 'Нет связи')
        : loading ? '' : error || '';
      if (status.textContent !== message) {
        status.textContent = message;
        // A closed board has no status line in sight.
        if (message && connected && board.hidden && (unsaved || viewError)) notify(message);
      }
      lock.disabled = gather.disabled = !connected;
      lock.setAttribute('aria-pressed', String(sync.locked));
      lock.title = sync.locked ? 'Разрешить ученикам рисовать' : 'Запретить ученикам рисовать';
      retry.hidden = !connected || loading || !error;
      reload.hidden = !connected || loading || !writeError;
      place.report(unsaved, message);
    }

    // Sheets before the open one may be gone. When it is gone itself, its place is taken by the next one or the last.
    function locate() {
      if (!sync.pages.length) return;
      const found = sync.pages.findIndex(item => item.id === openPage);
      index = found < 0 ? Math.max(Math.min(index, sync.pages.length - 1), 0) : found;
      openPage = sync.pages[index].id;
    }

    function render() {
      const { id, objects } = page();
      view.render(objects);
      if (id !== shownPage && !board.hidden) look();
    }

    function showAll() {
      if (!page()) return;
      camera.fit(overview(page().objects.map(view.bounds)));
      if (teacher) guide.moved();
    }

    // A sheet opens where the teacher is or where it was left, for the first time it is shown whole.
    function look() {
      if (shownPage) areas.set(shownPage, camera.chosen);
      shownPage = page().id;
      const area = follower.areaOf(shownPage) ?? areas.get(shownPage);
      if (area) camera.fit(area);
      else showAll();
    }

    // Far from everything on the sheet the viewer is offered the way back. What the teacher sees is shown to the class.
    function watchSight() {
      sightTimer ??= window.setTimeout(() => {
        sightTimer = null;
        const boxes = (page()?.objects ?? []).map(view.bounds), area = camera.area();
        lost.hidden = !boxes.length || boxes.some(box => overlap(area, box));
        if (teacher) guide.cover(boxes);
      }, SIGHT_DELAY_MS);
    }

    // Called after every change of the board: made here, received or saved.
    function refresh({ loaded = false } = {}) {
      if (loaded && sync.ready && requestedPage) {
        openPage = requestedPage;
        requestedPage = null;
      }
      locate();
      pointer.setPage(openPage);
      if (page()) render();
      tools.refresh();
      update();
      watchSight();
      // The class follows to a new sheet as soon as the server knows it.
      if (teacher && !board.hidden && sync.isSaved(page()?.id) && page().id !== presentedView?.pageId) present();
    }

    const isPresented = ({ mode, pageId }) => pageId === presentedView?.pageId && mode === presentedView.mode;

    function present(reconnect = false) {
      if (!teacher || !sync.connected) return;
      viewError = null;
      if (place.mode === 'task') {
        presentedView = null;
        send({ type: 'board-view', mode: 'task' });
        return;
      }
      // The first sheet exists even before the board is read. New sheets wait until they are saved.
      const pageId = sync.ready ? page().id : 'first';
      if (sync.ready && !sync.isSaved(pageId)) return;
      const { mode } = place;
      const message = { type: 'board-view', mode, pageId };
      if (sync.ready) message.area = guide.area();
      if (reconnect && isPresented(message)) message.restore = true;
      if (send(message)) presentedView = { mode, pageId };
    }

    // The words being typed belong to the open sheet. Finish them before another author takes it away.
    const removesOpenPage = ({ changes = [] }) => changes.some(({ kind, pageId }) => kind === 'remove-page' && pageId === openPage);

    function receive(message) {
      if (message.type === 'board-view') {
        if (teacher) return;
        pointer.clear();
        // Work that is still going on would keep the student here.
        tools.settle();
        presentedView = message.mode === 'task' ? null : message;
        follower.join();
        follower.move(presentedView);
        if (!presentedView) close();
        else {
          place.offer(true);
          open(message.mode, message.pageId);
        }
      } else if (message.type === 'board-area') {
        follower.move(message);
      } else if (message.type === 'board-point') {
        pointer.receive(message);
      } else if (message.type === 'board-lock') {
        changeLock(message.locked);
      } else if (message.type === 'board-error' && !message.id) {
        viewError = message.error;
        update();
      } else {
        if (removesOpenPage(message)) tools.leavePage();
        sync.receive(message);
      }
    }

    function changeLock(locked) {
      if (locked && !teacher) tools.leavePage();
      sync.lock(locked);
      if (!teacher && !board.hidden) notify(locked ? 'Теперь на доске рисует только учитель.' : 'Теперь на доске можно рисовать.');
    }
    lock.addEventListener('click', () => send({ type: 'board-lock', locked: !sync.locked }));

    function select(pageIndex) {
      tools.leavePage();
      requestedPage = null;
      index = pageIndex;
      openPage = sync.pages[index].id;
      refresh();
    }
    function turn(step) {
      follower.leave();
      select(index + step);
    }
    prev.addEventListener('click', () => turn(-1));
    next.addEventListener('click', () => turn(1));
    add.addEventListener('click', () => {
      tools.leavePage();
      openPage = newId();
      sync.edit([{ kind: 'add-page', pageId: openPage }]);
    });
    remove.addEventListener('click', () => {
      tools.leavePage();
      if (sync.pages.length === 1) { tools.clearPage(); return; }
      const { id, objects } = page();
      if (objects.length && !window.confirm(`Удалить лист ${index + 1}? Он пропадёт и у учеников, вернуть его нельзя.`)) return;
      sync.edit([{ kind: 'remove-page', pageId: id }]);
    });
    retry.addEventListener('click', () => {
      if (viewError && !sync.readError) { present(); update(); }
      else sync.retry();
    });
    reload.addEventListener('click', () => {
      if (!window.confirm('Загрузить сохранённую доску? Несохранённые изменения пропадут.')) return;
      tools.forget();
      sync.discard();
    });

    function close() {
      if (board.hidden) return;
      tools.leavePage();
      sync.flush();
      requestedPage = null;
      place.show('task');
      present();
    }
    function open(mode, pageId) {
      place.show(mode);
      if (pageId) {
        requestedPage = pageId;
        const target = sync.ready ? sync.pages.findIndex(item => item.id === pageId) : -1;
        if (target >= 0) select(target);
      } else present();
      if (sync.connected && !sync.loading && (!sync.ready || requestedPage || sync.readError)) sync.load();
      else update();
    }
    function onLayout() {
      // Hidden texts have no size.
      view.fitNotes();
      if (page() && page().id !== shownPage) look();
      tools.refresh();
    }
    place.attach({ open, close, onLayout });
    place.offer(teacher);
    // A hidden page may be put to sleep or closed without another word.
    document.addEventListener('visibilitychange', () => { if (document.hidden) sync.flush(); });
    window.addEventListener('beforeunload', event => {
      sync.flush();
      if (!sync.unsaved()) return;
      event.preventDefault();
      event.returnValue = '';
    });

    return {
      close, receive,
      teacherLeft() {
        follower.move(null);
        pointer.clear();
      },
      connect(info) {
        const view = info?.view;
        sync.connect(Boolean(info?.locked));
        place.offer(teacher || Boolean(info?.shared));
        // A board that is not read yet shows its sheet to the others right after that.
        if (teacher && sync.ready && (!board.hidden || presentedView)) present(info?.shared);
        if (sync.ready || !board.hidden) sync.load();
        // The page of a teacher that was opened again goes back to what the class is looking at.
        if (teacher && view?.area && !connectedBefore) areas.set(view.pageId, view.area);
        // After a short loss of connection only what was missed is shown.
        const known = connectedBefore && (teacher || (view && isPresented(view)));
        if (!teacher) {
          if (!known) follower.join();
          follower.move(view ?? null);
        }
        if (view && !known) {
          // The class already looks at it, there is nothing to present.
          presentedView = view;
          open(view.mode, view.pageId);
        }
        connectedBefore = true;
      },
      disconnect() {
        tools.settle();
        pointer.clear();
        sync.disconnect();
        refresh();
      },
    };
  }
  window.Board = { create };
})();
