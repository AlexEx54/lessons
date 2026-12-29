/* The board of a lesson or a free one. Here its parts are put together.
   They are in the files next to this one: -scene (content), -sync (saving), -view (drawing), -pointer,
   -navigation (the open sheet and what the class is shown) with its -camera and -follow,
   and for those who may change it -toolbar, -gestures, -eraser, -selection, -editor, -images, -keyboard and -history. */
(() => {
  'use strict';

  const { HOME, MAX_PAGES, MAX_OBJECTS, newId } = window.BoardScene;
  const { freePlace } = window.BoardGeometry;
  // Room for a few words.
  const LABEL = { w: 320, h: 80 };

  // `api` is the address of the lesson or the free board on the server, `send` passes a message to the others.
  // `place` is where the board is on its page:
  //   mode              — 'board', 'split' next to an exercise or 'task' while the board is closed;
  //   show(mode)        — change it;
  //   offer(available)  — whether this participant may open the board;
  //   report(unsaved, message) — whether something waits for saving;
  //   attach({ open, close, onLayout }) — what the place calls by its own buttons and after it moved the board.
  // `stash` is the class's «Копилка», if there is one: { canSave(), save(objects) }.
  // `canAddImages` is false for guests of a free board; `startsOnLast` opens the last sheet instead of the first.
  function create({ api, role, send, notify, place, stash, canAddImages = true, startsOnLast = false }) {
    const teacher = role === 'teacher';
    const byId = id => document.getElementById('board-' + id);
    const board = document.getElementById('board');
    const sheet = byId('sheet');
    const status = byId('status'), retry = byId('retry'), reload = byId('reload');
    const add = byId('add'), remove = byId('remove-page'), lock = byId('lock');
    const paper = board.querySelector('.board-paper');

    const sync = window.BoardSync.create({ api, role, send,
      beforeLoad: () => tools.settle(), onChange: refresh });
    const imagesUrl = `${api}/board/images`;
    const view = window.BoardView.create({ sheet, imageUrl: asset => `${imagesUrl}/${asset}?role=${role}` });
    const navigation = window.BoardNavigation.create({ frame: paper, view, sync, place, role, send, notify, startsOnLast,
      onLeave: () => tools.leavePage(), onChange: refresh, onLook: () => tools.follow() });
    const { camera, page } = navigation;
    const pointer = window.BoardPointer.create({ spot: byId('point'), send });
    // A student only watches the teacher's pointer.
    const hidePointer = () => { if (teacher) pointer.hide(); };
    // The sheets, the lock and the pointer stay with the teacher.
    board.classList.toggle('board-teacher', teacher);
    add.hidden = remove.hidden = lock.hidden = byId('tool-point').hidden = !teacher;
    byId('image').hidden = !canAddImages;
    const tools = createTools();

    // Everything that changes a sheet.
    function createTools() {
      const history = window.BoardHistory.create();
      const undo = byId('undo'), redo = byId('redo');
      // What the others are still drawing cannot be touched until it is finished, and what they are taking away is gone.
      const objects = () => (sync.local[navigation.index]?.objects ?? []).filter(({ id }) => view.node(id));
      const onPage = (changes, pageId = page().id) => changes.map(change => ({ ...change, pageId }));
      const saved = () => sync.pages[navigation.index].objects;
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
        preview(changes) {
          if (changes.length) navigation.stay();
          sync.preview(onPage(changes));
        },
        edit(changes) {
          navigation.stay();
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
        onPoint: point => navigation.cover([{ ...point, w: 0, h: 0 }]) });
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
      add.disabled = !sync.editable() || count >= MAX_PAGES;
      add.title = count >= MAX_PAGES ? 'Достигнут лимит листов' : 'Добавить лист';
      // The board always has a sheet, so the only one is wiped instead.
      remove.disabled = !sync.editable() || (count === 1 && !page().objects.length);
      remove.title = count === 1 ? 'Очистить лист' : 'Удалить лист';
      remove.setAttribute('aria-label', remove.title);
      navigation.update();
      const { connected, loading, readError, writeError } = sync;
      const { presentError } = navigation;
      const error = readError || presentError || writeError;
      const unsaved = sync.unsaved();
      const message = !connected ? (unsaved ? 'Нет связи. Изменения не сохранены' : 'Нет связи')
        : loading ? '' : error || '';
      if (status.textContent !== message) {
        status.textContent = message;
        // A closed board has no status line in sight.
        if (message && connected && board.hidden && (unsaved || presentError)) notify(message);
      }
      lock.disabled = !connected;
      lock.setAttribute('aria-pressed', String(sync.locked));
      lock.title = sync.locked ? 'Разрешить ученикам рисовать' : 'Запретить ученикам рисовать';
      retry.hidden = !connected || loading || !error;
      reload.hidden = !connected || loading || !writeError;
      place.report(unsaved, message);
    }

    // Called after every change of the board: made here, received or saved.
    function refresh({ loaded = false } = {}) {
      navigation.locate(loaded);
      pointer.setPage(navigation.pageId);
      if (page()) {
        view.render(page().objects);
        navigation.look();
      }
      tools.refresh();
      update();
      navigation.changed();
    }

    // The words being typed belong to the open sheet. Finish them before another author takes it away.
    const removesOpenPage = ({ changes = [] }) => changes.some(({ kind, pageId }) => kind === 'remove-page' && pageId === navigation.pageId);

    function receive(message) {
      if (message.type === 'board-view') {
        if (teacher) return;
        pointer.clear();
        // Work that is still going on would keep the student here.
        tools.settle();
        const shown = message.mode === 'task' ? null : message;
        navigation.follow(shown);
        if (!shown) close();
        else {
          place.offer(true);
          open(shown.mode, shown.pageId);
        }
      } else if (message.type === 'board-area') {
        navigation.teacherAt(message);
      } else if (message.type === 'board-point') {
        pointer.receive(message);
      } else if (message.type === 'board-lock') {
        changeLock(message.locked);
      } else if (message.type === 'board-error' && !message.id) {
        navigation.refused(message.error);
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

    add.addEventListener('click', () => {
      tools.leavePage();
      const pageId = newId();
      navigation.expect(pageId);
      sync.edit([{ kind: 'add-page', pageId }]);
    });
    remove.addEventListener('click', () => {
      tools.leavePage();
      if (sync.pages.length === 1) { tools.clearPage(); return; }
      const { id, objects } = page();
      if (objects.length && !window.confirm(`Удалить лист ${navigation.index + 1}? Он пропадёт и у учеников, вернуть его нельзя.`)) return;
      sync.edit([{ kind: 'remove-page', pageId: id }]);
    });
    retry.addEventListener('click', () => {
      if (navigation.presentError && !sync.readError) { navigation.present(); update(); }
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
      place.show('task');
      navigation.closed();
    }
    function open(mode, pageId) {
      place.show(mode);
      if (pageId) navigation.request(pageId);
      else navigation.present();
      if (sync.connected && !sync.loading && (!sync.ready || navigation.isWaiting || sync.readError)) sync.load();
      else update();
    }
    function onLayout() {
      // Hidden texts have no size.
      view.fitNotes();
      navigation.look();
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
        navigation.teacherAt(null);
        pointer.clear();
      },
      connect(info) {
        sync.connect(Boolean(info?.locked));
        place.offer(teacher || Boolean(info?.shared));
        // A board that is not read yet shows its sheet to the others right after that.
        navigation.presentAgain(info?.shared);
        if (sync.ready || !board.hidden) sync.load();
        const shown = navigation.connect(info?.view);
        if (shown) open(shown.mode, shown.pageId);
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
