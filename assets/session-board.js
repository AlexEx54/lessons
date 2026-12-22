(() => {
  'use strict';

  // The sheet's own units, the same as in session-board.css.
  const WIDTH = 1600, HEIGHT = 960;

  // Copy only the affected pages. The sent snapshot stays unchanged while typing continues.
  function apply(pages, changes) {
    if (!changes.length) return pages;
    const result = pages.slice();
    for (const change of changes) {
      if (change.kind === 'add-page') {
        result.push({ id: change.pageId, objects: [] });
        continue;
      }
      const index = result.findIndex(page => page.id === change.pageId);
      const objects = result[index].objects.slice();
      const position = objects.findIndex(item => item.id === (change.objectId ?? change.object.id));
      if (change.kind === 'remove') objects.splice(position, 1);
      else if (position === -1) objects.push(change.object);
      else objects[position] = change.object;
      result[index] = { id: change.pageId, objects };
    }
    return result;
  }

  function advance(snapshot, { revision, changes }) {
    if (revision <= snapshot.revision) return snapshot;
    if (revision !== snapshot.revision + 1) return null;
    return { revision, pages: apply(snapshot.pages, changes) };
  }

  function create({ sessionId, role, send, notify, onModeChange }) {
    const teacher = role === 'teacher';
    const byId = id => document.getElementById('board-' + id);
    const board = document.getElementById('session-board');
    const lesson = document.getElementById('lesson-content');
    const toggle = byId('toggle'), sheet = byId('sheet'), editor = byId('editor');
    const status = byId('status'), retry = byId('retry'), reload = byId('reload');
    const prev = byId('prev'), next = byId('next'), add = byId('add'), text = byId('text');
    const modeButton = byId('mode');
    const wide = window.matchMedia('(min-width: 981px)');
    let connected = false, loading, readError, writeError, conflict = false;
    let saved, flight, pending = [], index = 0;
    let editing, timer, focus, scroll, focusTop;
    let mode = 'task', presentedView, requestedPage, viewError;
    add.hidden = text.parentElement.hidden = !teacher;
    const base = () => flight?.pages ?? saved?.pages;
    const pages = () => apply(base() || [], pending);
    const dirty = () => Boolean(flight || pending.length || editing?.changed);
    const editable = () => teacher && connected && saved && !loading && !readError && !conflict;

    function update() {
      const count = pages().length;
      const title = count ? `Лист ${index + 1} из ${count}` : loading ? 'Загрузка…' : 'Доска';
      if (byId('count').textContent !== title) byId('count').textContent = title;
      prev.disabled = !index;
      next.disabled = index + 1 >= count;
      add.disabled = !editable() || count >= 20;
      add.title = count >= 20 ? 'Достигнут лимит листов' : 'Добавить лист';
      text.disabled = !editable();
      if (teacher) sheet.setAttribute('aria-disabled', String(!editable()));
      const error = readError || viewError || (conflict ? 'Версии различаются. Скопируйте нужный текст перед загрузкой.' : writeError);
      const unsaved = dirty();
      const message = !connected ? (unsaved ? 'Нет связи. Изменения не сохранены' : 'Нет связи')
        : loading ? '' : error || '';
      if (status.textContent !== message) status.textContent = message;
      retry.hidden = !connected || loading || !(readError || viewError || (writeError && !conflict));
      reload.hidden = !connected || loading || !(conflict || writeError);
      toggle.toggleAttribute('data-unsaved', unsaved);
      toggle.title = unsaved ? 'Доска — ' + (message || 'Сохраняем…') : 'Доска';
    }

    function flush() {
      if (editable() && !writeError && !flight && pending.length) {
        const batch = { type: 'board-edit', id: crypto.randomUUID(), expectedRevision: saved.revision, changes: [] };
        const encoder = new TextEncoder();
        let size = encoder.encode(JSON.stringify(batch)).length;
        // A single validated text fits even with 1000 escaped code points.
        for (const change of pending) {
          size += encoder.encode(JSON.stringify(change)).length + (batch.changes.length ? 1 : 0);
          if (size > 8192) break;
          batch.changes.push(change);
        }
        if (send(batch)) {
          pending.splice(0, batch.changes.length);
          flight = { id: batch.id, changes: batch.changes, pages: apply(saved.pages, batch.changes) };
        }
      }
      update();
    }

    // Only the latest unsent value of each label matters. Removing an unsent new label cancels it.
    function queue(change) {
      if (change.kind !== 'add-page') {
        const id = change.objectId ?? change.object.id;
        const same = item => item.pageId === change.pageId && (item.objectId ?? item.object?.id) === id;
        const position = pending.findIndex(same);
        const original = base().find(page => page.id === change.pageId)?.objects.find(item => item.id === id);
        if (JSON.stringify(original) === JSON.stringify(change.object)) {
          if (position >= 0) pending.splice(position, 1);
          return;
        }
        if (position >= 0) { pending[position] = change; return; }
      }
      pending.push(change);
    }

    function requeue() {
      const changes = flight.changes.concat(pending);
      flight = null;
      pending = [];
      changes.forEach(queue);
    }

    function present(reconnect = false) {
      if (!teacher || !connected) return;
      viewError = null;
      if (mode === 'task') {
        presentedView = null;
        send({ type: 'board-view', mode: 'task' });
        return;
      }
      // The first sheet exists even before the initial GET. New sheets wait for their ACK.
      const pageId = saved ? saved.pages[index]?.id : 'first';
      if (!pageId) return;
      const message = { type: 'board-view', mode, pageId };
      if (reconnect && pageId === presentedView?.pageId && mode === presentedView.mode) message.restore = true;
      if (send(message)) presentedView = { mode, pageId };
    }

    function receive(message) {
      if (message.type === 'board-view') {
        if (teacher) return;
        if (message.mode === 'task') close();
        else {
          toggle.hidden = false;
          open(message.mode, message.pageId);
        }
        return;
      }
      if (message.type === 'board-changed') {
        if (loading) { loading.updates.push(message); return; }
        if (!saved || readError) return;
        const updated = advance(saved, message);
        if (!updated) return load();
        if (updated === saved) return;
        const previous = saved.pages[index];
        saved = updated;
        if (saved.pages[index] !== previous) render();
        else update();
        return;
      }
      if (!message.id) {
        viewError = message.error;
        if (board.hidden) notify(viewError);
        update();
        return;
      }
      if (!flight || flight.id !== message.id) return;
      if (message.type === 'board-saved') {
        const added = !saved.pages[index] && Boolean(flight.pages[index]);
        saved = { revision: message.revision, pages: flight.pages };
        if (added && !board.hidden) present();
        flight = null;
        flush();
      } else if (message.conflict) {
        load();
      } else {
        requeue();
        writeError = pending.length ? message.error : null;
        if (board.hidden && writeError) notify(writeError);
        update();
      }
    }

    async function load(discard = false) {
      const request = { controller: new AbortController(), updates: [] };
      loading = request;
      finish();
      readError = null;
      update();
      try {
        const response = await fetch(`/api/sessions/${sessionId}/board?role=${role}`, { cache: 'no-store', signal: request.controller.signal });
        let snapshot = await response.json();
        if (request !== loading) return;
        if (!response.ok) throw new Error(snapshot.error);
        // A commit can reach a viewer over WS before an older HTTP response arrives.
        for (const message of request.updates) {
          snapshot = advance(snapshot, message);
          if (!snapshot) return load();
        }
        // An ACK can be lost after COMMIT. Accept it only if the entire sent snapshot matches.
        if (discard || !dirty()) {
          pending = [];
          flight = null;
        } else if (snapshot.revision === saved.revision) {
          if (flight) requeue();
        } else if (flight && snapshot.revision === saved.revision + 1 &&
                   JSON.stringify(snapshot.pages) === JSON.stringify(flight.pages)) {
          flight = null;
        } else {
          conflict = true;
          if (board.hidden) notify('Доска изменилась. Откройте её для проверки.');
          return;
        }
        saved = snapshot;
        conflict = false;
        writeError = null;
        if (requestedPage) {
          index = snapshot.pages.findIndex(page => page.id === requestedPage);
          requestedPage = null;
        } else index = Math.min(index, pages().length - 1);
        if (teacher && !board.hidden && saved.pages[index] && saved.pages[index].id !== presentedView?.pageId) present();
        render();
      } catch (error) {
        if (request !== loading) return;
        readError = error.message || 'Не удалось загрузить доску.';
        if (board.hidden && dirty()) notify(readError);
      } finally {
        if (request === loading) {
          loading = null;
          flush();
        }
      }
    }

    // Leave room for the label and editor even at the bottom right corner of the sheet.
    function position({ x, y }) {
      return { x: Math.min(x, 1280), y: Math.min(y, 800) };
    }

    function place(node, object) {
      const { x, y } = position(object);
      node.style.left = x + 'px';
      node.style.top = y + 'px';
      node.style.maxWidth = WIDTH - x + 'px';
      node.style.maxHeight = HEIGHT - y + 'px';
    }

    // Show the whole sheet in the frame. The observer also fires when a hidden board appears, before it is painted.
    const canvas = sheet.parentElement;
    new ResizeObserver(([{ contentRect: frame }]) => {
      canvas.style.setProperty('--board-scale', Math.min(frame.width / WIDTH, frame.height / HEIGHT));
    }).observe(canvas.parentElement);

    function label(object) {
      const body = document.createElement('div');
      body.className = 'board-label';
      place(body, object);
      window.CallChatLinks.appendLinkedText(body, object.text);
      if (!teacher) return body;
      if (body.querySelector('a')) {
        // A label can consist entirely of a link. Leave a separate way to edit it.
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', 'Изменить надпись');
        button.textContent = '✎';
        body.append(button);
      }
      body.addEventListener('click', event => {
        if (!event.target.closest('a')) edit(object, body);
      });
      return body;
    }

    function render() {
      sheet.replaceChildren(...pages()[index].objects.map(label));
      update();
    }

    function edit(object, node) {
      if (!editable()) return;
      finish();
      const page = pages()[index];
      if (!node && page.objects.length >= 500) { notify('На листе слишком много объектов.'); return; }
      editing = { object, node, pageId: page.id };
      if (node) node.style.visibility = 'hidden';
      editor.value = object.text;
      place(editor, object);
      editor.hidden = false;
      editor.focus();
    }

    function commit() {
      window.clearTimeout(timer);
      editing.changed = false;
      const { object, pageId } = editing;
      const value = editor.value;
      queue(value.trim() ? { kind: 'put', pageId, object: { ...object, text: value } }
        : { kind: 'remove', pageId, objectId: object.id });
      writeError = null;
      flush();
    }

    function finish() {
      if (!editing) return;
      const { object, node } = editing;
      if (editing.changed) commit();
      editing = null;
      editor.hidden = true;
      const value = editor.value;
      if (!value.trim()) node?.remove();
      else {
        const replacement = label({ ...object, text: value });
        if (node) node.replaceWith(replacement);
        else sheet.append(replacement);
      }
    }

    function addText(x, y) {
      edit({ id: crypto.randomUUID(), kind: 'text', ...position({ x, y }), text: '' });
    }
    // A click outside the editor ends the current label before the browser dispatches click.
    let finishing;
    sheet.addEventListener('pointerdown', () => { finishing = Boolean(editing); });
    sheet.addEventListener('click', event => {
      if (!teacher || finishing || event.target !== sheet) return;
      const rect = sheet.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width * WIDTH;
      const y = (event.clientY - rect.top) / rect.height * HEIGHT;
      if (x >= 0 && x <= WIDTH && y >= 0 && y <= HEIGHT) addText(Math.round(x), Math.round(y));
    });
    text.addEventListener('click', () => {
      // Keyboard insertion should not cover a label previously added with the same button.
      const rect = sheet.getBoundingClientRect();
      const labels = [...sheet.children].map(node => {
        const bounds = node.getBoundingClientRect();
        return {
          left: (bounds.left - rect.left) / rect.width * WIDTH,
          right: (bounds.right - rect.left) / rect.width * WIDTH,
          top: (bounds.top - rect.top) / rect.height * HEIGHT,
          bottom: (bounds.bottom - rect.top) / rect.height * HEIGHT,
        };
      });
      for (let x = 80; x <= 1280; x += 400) {
        for (let y = 80; y <= 800; y += 80) {
          if (!labels.some(r => r.left < x + 320 && r.right >= x && r.top < y + 64 && r.bottom >= y)) return addText(x, y);
        }
      }
      notify('Нажмите на свободное место на листе.');
    });
    function input(event) {
      const firstInput = !editing.changed;
      editing.changed = true;
      window.clearTimeout(timer);
      const chars = [...editor.value];
      if (chars.length > 1000) {
        editor.value = chars.slice(0, 1000).join('');
        notify('В одной надписи помещается до 1000 символов.');
      }
      timer = event.isComposing ? null : window.setTimeout(commit, 500);
      if (firstInput) update();
    }
    editor.addEventListener('input', input);
    editor.addEventListener('compositionend', input);
    editor.addEventListener('blur', finish);
    editor.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape' && !event.isComposing) editor.blur();
    });

    function select(pageIndex) {
      finish();
      requestedPage = null;
      index = pageIndex;
      present();
      render();
    }
    prev.addEventListener('click', () => select(index - 1));
    next.addEventListener('click', () => select(index + 1));
    add.addEventListener('click', () => {
      finish();
      queue({ kind: 'add-page', pageId: crypto.randomUUID() });
      index = pages().length - 1;
      render();
      flush();
    });
    retry.addEventListener('click', () => {
      if (readError) load();
      else if (viewError) { present(); update(); }
      else { writeError = null; flush(); }
    });
    reload.addEventListener('click', () => {
      if (window.confirm('Загрузить сохранённую доску? Несохранённые изменения пропадут.')) load(true);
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
      finish();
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
        const target = saved?.pages.findIndex(page => page.id === pageId);
        if (target >= 0) select(target);
      } else present();
      if (connected && !loading && (!saved || requestedPage || readError)) load();
      else update();
    }
    toggle.hidden = !teacher;
    toggle.addEventListener('click', () => board.hidden ? open() : close());
    window.addEventListener('beforeunload', event => {
      if (!dirty()) return;
      event.preventDefault();
      event.returnValue = '';
    });
    return {
      close, receive,
      connect(info) {
        connected = true;
        toggle.hidden = !teacher && !info?.shared;
        if (teacher && (!board.hidden || presentedView)) present(info?.shared);
        if (saved || !board.hidden) load();
        if (!teacher && info?.view) open(info.view.mode, info.view.pageId);
      },
      disconnect() {
        connected = false;
        loading?.controller.abort();
        loading = null;
        finish();
        update();
      },
    };
  }
  window.SessionBoard = { create };
})();
