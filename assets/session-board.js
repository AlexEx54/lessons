/* The board of a live lesson: opening it, its place next to the exercise, its sheets and what the class is shown.
   The parts are in the files next to this one: -scene (content), -sync (saving), -view (drawing), -zoom, -pointer,
   and for those who may change it -toolbar, -gestures, -eraser, -selection, -editor, -images, -keyboard and -history. */
(() => {
  'use strict';

  const { WIDTH, HEIGHT, MAX_PAGES, MAX_OBJECTS, newId } = window.SessionBoardScene;
  // Room for a few words.
  const LABEL = { w: 320, h: 80 };

  function create({ sessionId, role, send, notify, onModeChange }) {
    const teacher = role === 'teacher';
    const byId = id => document.getElementById('board-' + id);
    const board = document.getElementById('session-board');
    const lesson = document.getElementById('lesson-content');
    const toggle = byId('toggle'), sheet = byId('sheet');
    const status = byId('status'), retry = byId('retry'), reload = byId('reload');
    const prev = byId('prev'), next = byId('next'), add = byId('add'), remove = byId('remove-page'), lock = byId('lock');
    const modeButton = byId('mode'), zoomButton = byId('zoom');
    const paper = board.querySelector('.board-paper');
    const wide = window.matchMedia('(min-width: 981px)');
    // The open sheet by its ID and its current place among the others.
    let openPage, index = 0;
    let focus, scroll, focusTop;
    // What the viewer last heard from the teacher, for a student who looks at another sheet.
    let teacherPage = null;
    let mode = 'task', presentedView, requestedPage, shownPage, viewError;
    // A page that has been connected knows its own view better than the server.
    let connectedBefore = false;

    const sync = window.SessionBoardSync.create({ sessionId, role, send,
      beforeLoad: () => tools.settle(), onChange: refresh });
    const page = () => sync.visible[index];
    const imagesUrl = `/api/sessions/${sessionId}/board/images`;
    const view = window.SessionBoardView.create({ sheet, imageUrl: asset => `${imagesUrl}/${asset}?role=${role}` });
    const zoom = window.SessionBoardZoom.create(paper, {
      onChange(enlarged) {
        board.classList.toggle('board-zoomed', enlarged);
        zoomButton.title = enlarged ? 'Показать весь лист' : 'Увеличить лист';
        zoomButton.setAttribute('aria-label', zoomButton.title);
        tools.refresh();
      },
      canDrag: event => !sync.allowed() || (board.dataset.tool === 'select' && !event.shiftKey),
    });
    zoomButton.addEventListener('click', zoom.toggle);
    const pointer = window.SessionBoardPointer.create({ spot: byId('point'), send });
    // A student only watches the teacher's pointer.
    const hidePointer = () => { if (teacher) pointer.hide(); };
    // The sheets, the lock and the pointer stay with the teacher.
    board.classList.toggle('board-teacher', teacher);
    add.hidden = remove.hidden = lock.hidden = byId('tool-point').hidden = !teacher;
    const tools = createTools();

    // Everything that changes a sheet.
    function createTools() {
      const canvas = byId('canvas');
      const history = window.SessionBoardHistory.create();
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
        preview: changes => sync.preview(onPage(changes)),
        edit: changes => sync.edit(onPage(changes)),
        remember(before, after) { history.record(page().id, before, after); refreshTools(); },
        commit(changes) {
          const before = saved();
          const created = changes.filter(({ kind, object }) => kind === 'put' && !desk.kept(object.id).length);
          if (!changes.length || (created.length && !desk.hasRoom(created.length))) { sync.preview([]); return false; }
          desk.edit(changes);
          desk.remember(before, saved());
          return true;
        },
        freePlace,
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
        finishTyping: () => editor.finish(),
        undo: () => step(() => history.undo(page().id)),
        redo: () => step(() => history.redo(page().id)),
      };

      const editor = window.SessionBoardEditor.create({ field: byId('editor'), view, desk });
      const selection = window.SessionBoardSelection.create({ canvas, zoom, view, desk, edit: object => gestures.edit(object) });
      const toolbar = window.SessionBoardToolbar.create({ root: board, canvas,
        onSelect(name) {
          gestures?.cancel();
          editor.finish();
          if (name !== 'select') selection.clear();
          hidePointer();
        } });
      if (teacher) pointer.follow(canvas, { active: () => toolbar.tool.name === 'point' && sync.editable(), toSheet: zoom.toSheet });
      const gestures = window.SessionBoardGestures.create({ canvas, zoom, view, desk, selection, editor, toolbar });
      const images = window.SessionBoardImages.create({ url: `${imagesUrl}?role=${role}`, button: byId('image'), input: byId('file'), desk });
      window.SessionBoardKeyboard.create({ sessionId, board, toggle, desk, selection, toolbar, gestures, images });

      byId('tools').addEventListener('click', event => {
        const name = event.target.closest('button[data-tool]')?.dataset.tool;
        if (!name) return;
        toolbar.select(name);
        // Without a pointer there is nowhere to press on the sheet.
        if (event.detail === 0 && ['text', 'card', 'note', 'frame'].includes(name)) gestures.use(name, freePlace());
      });
      undo.addEventListener('click', desk.undo);
      redo.addEventListener('click', desk.redo);
      canvas.addEventListener('dragover', event => {
        if (event.dataTransfer.types.includes('Files') && sync.editable()) event.preventDefault();
      });
      canvas.addEventListener('drop', event => {
        if (!event.dataTransfer.files.length || !sync.editable()) return;
        event.preventDefault();
        images.add(event.dataTransfer.files, zoom.toSheet(event.clientX, event.clientY));
      });

      // Objects added one after another without a pointer should not cover each other.
      function freePlace(size = LABEL, pageId = page().id) {
        const whole = { x: 0, y: 0, w: WIDTH, h: HEIGHT };
        if (pageId === page().id) return window.SessionBoardGeometry.freePlace(objects().map(view.bounds), size, zoom.enlarged ? zoom.area() : whole);
        // Labels of a sheet that is not open have no size yet.
        const others = sync.pages.find(item => item.id === pageId)?.objects ?? [];
        return window.SessionBoardGeometry.freePlace(others.map(object => ({ ...LABEL, ...object })), size, whole);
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
        leavePage() { settle(); selection.clear(); toolbar.closePopover(); hidePointer(); },
        clearPage: () => desk.commit(objects().map(({ id }) => ({ kind: 'remove', objectId: id }))),
        forget: history.clear };
    }

    function update() {
      const count = sync.pages.length;
      const title = count ? `Лист ${index + 1} из ${count}` : sync.loading ? 'Загрузка…' : 'Доска';
      if (byId('count').textContent !== title) byId('count').textContent = title;
      prev.disabled = !index;
      next.disabled = index + 1 >= count;
      add.disabled = !sync.editable() || count >= MAX_PAGES;
      add.title = count >= MAX_PAGES ? 'Достигнут лимит листов' : 'Добавить лист';
      // The board always has a sheet, so the only one is wiped instead.
      remove.disabled = !sync.editable() || (count === 1 && !page().objects.length);
      remove.title = count === 1 ? 'Очистить лист' : 'Удалить лист';
      remove.setAttribute('aria-label', remove.title);
      const teacherIndex = sync.pages.findIndex(item => item.id === teacherPage);
      byId('teacher-page').textContent = teacherIndex < 0 || teacherIndex === index ? '' : `Учитель на листе ${teacherIndex + 1}`;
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
      lock.disabled = !connected;
      lock.setAttribute('aria-pressed', String(sync.locked));
      lock.title = sync.locked ? 'Разрешить ученикам рисовать' : 'Запретить ученикам рисовать';
      retry.hidden = !connected || loading || !error;
      reload.hidden = !connected || loading || !writeError;
      toggle.toggleAttribute('data-unsaved', unsaved);
      toggle.title = unsaved ? 'Доска — ' + (message || 'Сохраняем…') : 'Доска';
    }

    // Sheets before the open one may be gone. When it is gone itself, its place is taken by the next one or the last.
    function locate() {
      const found = sync.pages.findIndex(item => item.id === openPage);
      index = found < 0 ? Math.max(Math.min(index, sync.pages.length - 1), 0) : found;
      openPage = sync.pages[index]?.id;
    }

    function render() {
      const { id, objects } = page();
      view.render(objects);
      // Edits keep the zoom. Another sheet is first shown whole.
      if (id !== shownPage) zoom.set(1);
      shownPage = id;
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
      // The class follows to a new sheet as soon as the server knows it.
      if (teacher && !board.hidden && sync.isSaved(page()?.id) && page().id !== presentedView?.pageId) present();
    }

    function present(reconnect = false) {
      if (!teacher || !sync.connected) return;
      viewError = null;
      if (mode === 'task') {
        presentedView = null;
        send({ type: 'board-view', mode: 'task' });
        return;
      }
      // The first sheet exists even before the board is read. New sheets wait until they are saved.
      const pageId = sync.ready ? page().id : 'first';
      if (sync.ready && !sync.isSaved(pageId)) return;
      const message = { type: 'board-view', mode, pageId };
      if (reconnect && pageId === presentedView?.pageId && mode === presentedView.mode) message.restore = true;
      if (send(message)) presentedView = { mode, pageId };
    }

    // The words being typed belong to the open sheet. Finish them before another author takes it away.
    const removesOpenPage = ({ changes = [] }) => changes.some(({ kind, pageId }) => kind === 'remove-page' && pageId === openPage);

    function receive(message) {
      if (message.type === 'board-view') {
        if (teacher) return;
        teacherPage = message.pageId ?? null;
        pointer.clear();
        if (message.mode === 'task') close();
        else {
          toggle.hidden = false;
          open(message.mode, message.pageId);
        }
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
      present();
      refresh();
    }
    prev.addEventListener('click', () => select(index - 1));
    next.addEventListener('click', () => select(index + 1));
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

    lesson.addEventListener('focusin', event => { focus = event.target; });
    // Keep the requested view across resizes. Only explicit navigation goes to the class.
    function applyLayout() {
      const layout = mode === 'split' && !wide.matches ? 'board' : mode;
      if (!lesson.hidden) {
        scroll = window.scrollY;
        // The same answer can be many lines higher after the column changes width.
        const top = focus?.getBoundingClientRect().top;
        focusTop = scroll && top > 0 && top < window.innerHeight ? top : null;
      }
      document.body.classList.toggle('lesson-board-split', layout === 'split');
      board.hidden = layout === 'task';
      lesson.hidden = layout === 'board';
      toggle.setAttribute('aria-expanded', String(!board.hidden));
      modeButton.setAttribute('aria-label', layout === 'split' ? 'Развернуть доску' : 'Показать рядом с заданием');
      onModeChange(layout);
      if (!board.hidden) {
        // Hidden texts have no size.
        view.fitNotes();
        tools.refresh();
      }
      if (lesson.hidden) return window.scrollTo(0, 0);
      const active = document.activeElement;
      if (active === document.body || (board.hidden && (board.contains(active) || active === toggle))) {
        const target = focus?.isConnected ? focus : board.hidden ? toggle : null;
        target?.focus({ preventScroll: true });
      }
      window.scrollTo(0, focusTop !== null && focus?.isConnected
        ? window.scrollY + focus.getBoundingClientRect().top - focusTop : scroll);
    }
    modeButton.hidden = !wide.matches;
    wide.addEventListener('change', () => {
      modeButton.hidden = !wide.matches;
      if (mode === 'split') applyLayout();
    });
    modeButton.addEventListener('click', () => open(mode === 'split' ? 'board' : 'split'));
    function close() {
      if (board.hidden) return;
      tools.leavePage();
      sync.flush();
      requestedPage = null;
      mode = 'task';
      applyLayout();
      present();
    }
    function open(nextMode = 'board', pageId) {
      if (mode !== nextMode) {
        mode = nextMode;
        applyLayout();
      }
      if (pageId) {
        requestedPage = pageId;
        const target = sync.ready ? sync.pages.findIndex(item => item.id === pageId) : -1;
        if (target >= 0) select(target);
      } else present();
      if (sync.connected && !sync.loading && (!sync.ready || requestedPage || sync.readError)) sync.load();
      else update();
    }
    toggle.hidden = !teacher;
    toggle.addEventListener('click', () => board.hidden ? open() : close());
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
        teacherPage = null;
        pointer.clear();
        update();
      },
      connect(info) {
        const view = info?.view;
        if (!teacher) teacherPage = view?.pageId ?? null;
        sync.connect(Boolean(info?.locked));
        toggle.hidden = !teacher && !info?.shared;
        if (teacher && (!board.hidden || presentedView)) present(info?.shared);
        if (sync.ready || !board.hidden) sync.load();
        if (view && !(teacher && connectedBefore)) {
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
  window.SessionBoard = { create };
})();
