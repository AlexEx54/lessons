import { Editor, Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { linkNotesTransaction } from '../../lib/lesson-notes-links.js';
const NotesLinks = Extension.create({
  name: 'notesLinks',
  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction: (transactions, _old, state) => transactions.some(tr => tr.docChanged || tr.getMeta('notesLinksInit')) ? linkNotesTransaction(state) : null,
    })];
  },
  onCreate() { this.editor.view.dispatch(this.editor.state.tr.setMeta('notesLinksInit', true)); },
});
import Collaboration from '@tiptap/extension-collaboration';
import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import { StarterKit } from '@tiptap/starter-kit';
import { Highlight } from '@tiptap/extension-highlight';
import { starterOptions, isNotesLink } from '../../lib/lesson-notes-config.js';
const notesExtensions = () => [StarterKit.configure(starterOptions), Highlight, NotesLinks];
import { EMPTY_NOTES, validateNotes } from '../../lib/lesson-notes-schema.js';

const encode = value => {
  let text = '';
  for (let i = 0; i < value.length; i += 8192) text += String.fromCharCode(...value.subarray(i, i + 8192));
  return btoa(text);
};
const decode = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
let mounted = false;
window.LessonNotes = { mount, isDirty: () => false, flush: async () => {} };
// The tabs of the side panel. The plan comes first, the panels of the others are hidden until they are chosen.
function createTabs(heading) {
  const entries = [];
  const tabs = document.createElement('div');
  tabs.className = 'panel-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Материалы урока');
  heading.prepend(tabs);
  function select(index) {
    entries.forEach(({ button, panel }, i) => {
      button.setAttribute('aria-selected', String(index === i));
      button.tabIndex = index === i ? 0 : -1;
      panel.hidden = index !== i;
    });
    document.getElementById('hide-plan').hidden = index > 0;
  }
  function addTab({ id, label, panel }) {
    const index = entries.length, button = document.createElement('button');
    Object.assign(button, { type: 'button', id, textContent: label });
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panel.id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', id);
    button.addEventListener('click', () => select(index));
    button.addEventListener('keydown', event => {
      const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: -1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = (next + entries.length) % entries.length;
      select(target);
      entries[target].button.focus();
    });
    entries.push({ button, panel });
    tabs.append(button);
    select(0);
  }
  return { addTab };
}
// Returns { addTab } for the other tabs of the side panel.
// mode: 'class' — the shared notes of a session { id, role }; 'draft' — the notes of a lesson in its editor
// { id, url }; any other — read-only { content }.
function mount(options) {
  if (mounted) return;
  mounted = true;
  const aside = document.getElementById('lesson-plan');
  const plan = document.getElementById('lesson-stages');
  const heading = aside.querySelector('.lesson-plan__heading');
  heading.querySelector('strong').hidden = true;
  heading.classList.add('notes-heading');
  const { addTab } = createTabs(heading);
  addTab({ id: 'plan-tab', label: 'План', panel: plan });
  const panel = document.createElement('section');
  panel.id = 'lesson-notes';
  panel.className = 'lesson-notes';
  panel.innerHTML = '<div class="notes-status" role="status" aria-live="polite">Загружаем заметки…</div><div class="notes-presence" hidden></div><div class="notes-toolbar" role="toolbar" aria-label="Форматирование заметок"></div><div class="notes-editor"></div><p class="notes-hint"></p><button type="button" class="notes-retry" hidden>Повторить сохранение</button>';
  aside.append(panel);
  addTab({ id: 'notes-tab', label: 'Заметки', panel });
  const label = panel.querySelector('.notes-status');
  const hint = panel.querySelector('.notes-hint');
  const retry = panel.querySelector('.notes-retry');
  const status = (text, state = '') => { label.textContent = text; label.dataset.state = state; };
  let editor, dirty = false, disposed = false;
  window.LessonNotes.isDirty = () => dirty;
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
  function createEditor(content, doc, editable, onUpdate) {
    editor = new Editor({
      element: panel.querySelector('.notes-editor'),
      extensions: [...notesExtensions(), ...(doc ? [Collaboration.configure({ document: doc, field: 'notes' })] : [])],
      ...(doc ? {} : { content }),
      editable,
      editorProps: { attributes: { 'aria-label': 'Заметки к уроку', role: 'textbox', 'aria-multiline': 'true', title: 'Открыть ссылку: Cmd/Ctrl + клик', 'data-placeholder': 'Запишите слова, вопросы или важные мысли…' } },
      onUpdate: () => onUpdate?.(),
      onTransaction: () => queueMicrotask(refreshToolbar),
    });
    const toolbar = panel.querySelector('.notes-toolbar');
    const actions = [
      ['bold', '<path d="M7 4h6a4 4 0 0 1 0 8H7zm0 8h7a4 4 0 0 1 0 8H7z"/>', 'Жирный', 'toggleBold'],
      ['italic', '<path d="M10 4h9M5 20h9M15 4 9 20"/>', 'Курсив', 'toggleItalic'],
      ['bulletList', '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>', 'Маркированный список', 'toggleBulletList'],
      ['highlight', '<path d="m9 11 7-7 4 4-7 7zM9 11l-3 3 4 4 3-3M6 14l-2 6 6-2"/><path class="notes-marker-color" d="M3 22h18"/>', 'Выделить цветом', 'toggleHighlight'],
    ];
    for (const [name, icon, title, command] of actions) {
      const button = document.createElement('button');
      button.type = 'button'; button.title = title;
      button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icon}</svg>`;
      button.setAttribute('aria-label', title); button.dataset.mark = name;
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', () => editor.chain().focus()[command]().run());
      toolbar.append(button);
    }
    editor.view.dom.addEventListener('click', event => {
      const link = event.target.closest('a[href]');
      if (!link) return;
      event.preventDefault();
      if ((!editor.isEditable || event.metaKey || event.ctrlKey) && isNotesLink(link.getAttribute('href'))) {
        window.open(link.getAttribute('href'), '_blank', 'noopener,noreferrer');
      }
    });
    refreshToolbar();
  }
  function refreshToolbar() {
    if (!editor || disposed) return;
    for (const button of panel.querySelectorAll('[data-mark]')) {
      button.disabled = !editor.isEditable;
      button.setAttribute('aria-pressed', String(editor.isActive(button.dataset.mark)));
    }
  }
  function lock() { editor?.setEditable(false); refreshToolbar(); }
  async function draft() {
    window.LessonNotes.flush = async () => { throw new Error('Дождитесь загрузки заметок. Если загрузка не удалась, перезагрузите страницу.'); };
    const { url } = options;
    const response = await fetch(url, { cache: 'no-store' });
    const initial = await response.json();
    if (!response.ok) throw new Error(initial.error || 'Не удалось загрузить заметки.');
    let version = initial.version, timer, saving, conflict = false, serial = 0;
    const key = `lesson-notes:draft:${options.id}`;
    let restored;
    try { restored = JSON.parse(localStorage.getItem(key)); } catch {}
    let content = initial.content;
    if (restored && initial.editable) {
      try {
        validateNotes(restored.content);
        if (JSON.stringify(restored.content) !== JSON.stringify(initial.content)) {
          content = restored.content; dirty = true;
          conflict = restored.version !== version;
        } else localStorage.removeItem(key);
      } catch { restored = null; }
    }
    function localSave() {
      try { localStorage.setItem(key, JSON.stringify({ content: editor.getJSON(), version })); }
      catch { hint.textContent = 'Локальная копия недоступна. Не закрывайте страницу до сохранения.'; }
    }
    async function flush() {
      clearTimeout(timer);
      if (saving) { await saving; if (dirty && !conflict) return flush(); return; }
      if (!dirty) return;
      if (conflict) throw new Error('Заметки изменены в другой вкладке. Скопируйте свой текст и перезагрузите страницу.');
      const sent = serial;
      status('Сохраняем…', 'saving'); retry.hidden = true;
      saving = (async () => {
        try {
          const content = validateNotes(editor.getJSON());
          const response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, content }) });
          const result = await response.json();
          if (!response.ok) { if (response.status === 409) conflict = true; throw new Error(result.error || 'Не удалось сохранить заметки.'); }
          version = result.version;
          dirty = sent !== serial;
          if (dirty) localSave(); else { try { localStorage.removeItem(key); } catch {} }
          status(dirty ? 'Сохраняем…' : 'Сохранено', dirty ? 'saving' : 'saved');
        } catch (error) {
          status(error.message, 'error'); retry.hidden = conflict;
          throw error;
        } finally { saving = null; }
      })();
      await saving;
      if (dirty) return flush();
    }
    createEditor(content, null, initial.editable, () => {
      dirty = true; serial++; localSave(); status('Сохраняем…', 'saving');
      clearTimeout(timer); timer = setTimeout(() => flush().catch(() => {}), 500);
    });
    window.LessonNotes.flush = flush;
    retry.addEventListener('click', () => flush().catch(() => {}));
    window.addEventListener('online', () => { if (dirty && !conflict) flush().catch(() => {}); });
    hint.textContent = initial.editable ? 'Эти заметки станут заготовкой для новых занятий.' : 'Редактирование доступно в черновике на проверке.';
    status(conflict ? 'Восстановлена локальная копия. На сервере другая версия: скопируйте свой текст перед перезагрузкой.' : dirty ? 'Восстановлены несохранённые заметки' : 'Сохранено', conflict ? 'error' : 'saved');
    if (dirty && !conflict) flush().catch(() => {});
    window.addEventListener('pagehide', () => { clearTimeout(timer); });
  }
  function live() {
    const doc = new Y.Doc();
    let socket, persistence, identity, connected = false, stopped = false, slotTaken = false, reconnectTimer, sendTimer, editable = true;
    let vector, flight = null, sequence = 0, serial = 0, backoff = 500;
    const remote = {};
    hint.textContent = 'Общие заметки: учитель и ученик могут писать одновременно.';
    function flush() {
      clearTimeout(sendTimer);
      if (!editable || !connected || flight || !dirty || socket.readyState !== WebSocket.OPEN) return;
      flight = { id: ++sequence, serial };
      socket.send(JSON.stringify({ type: 'sync', id: flight.id, update: encode(Y.encodeStateAsUpdate(doc, vector)) }));
      status('Сохраняем…', 'saving');
    }
    doc.on('update', (_update, origin) => {
      if (origin === remote || origin === persistence) return;
      serial++; dirty = true;
      status(connected ? 'Сохраняем…' : 'Нет связи — изменения ожидают отправки', connected ? 'saving' : 'offline');
      clearTimeout(sendTimer); sendTimer = setTimeout(flush, 100);
    });
    function connect() {
      if (stopped) return;
      if (!slotTaken) status('Подключаемся…', 'saving');
      const socketPath = `/ws/notes/${options.id}?role=${options.role}`;
      socket = new WebSocket(window.ClassConnectionDiagnostics?.url(socketPath)
        || `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${socketPath}`);
      window.ClassConnectionDiagnostics?.attach(socket, 'notes');
      const current = socket;
      window.ClassSocketLiveness?.watch(current, () => { if (socket === current) disconnected({ code: 4000 }); });
      let messages = Promise.resolve();
      socket.addEventListener('message', event => {
        messages = messages.then(async () => {
          if (current !== socket || stopped) return;
          const message = JSON.parse(event.data);
          if (message.type === 'hello') {
            if (identity && identity !== message.identity) { stopped = true; lock(); status('Сессия изменилась. Перезагрузите страницу.', 'error'); current.close(); return; }
            identity = message.identity;
            if (!persistence) {
              persistence = new IndexeddbPersistence(`lesson-notes:class:${options.id}:${identity}`, doc);
              let timeout;
              try {
                await Promise.race([persistence.whenSynced, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Локальное хранилище недоступно. Проверьте настройки браузера и перезагрузите страницу.')), 8000); })]);
              } finally { clearTimeout(timeout); }
            }
            if (current !== socket || current.readyState !== WebSocket.OPEN || stopped) return;
            Y.applyUpdate(doc, decode(message.state), remote);
            vector = decode(message.vector);
            // In a group only the teacher writes; the students read along.
            editable = message.editable !== false;
            if (message.group) hint.textContent = editable ? 'Ученики видят эти заметки, писать в них можете только вы.' : 'Заметки ведёт преподаватель.';
            if (!editor) createEditor(null, doc, editable);
            connected = true; backoff = 500; slotTaken = false; flight = null; dirty = editable;
            if (editable) flush(); else status('Подключено', 'saved');
          } else if (message.type === 'update') {
            Y.applyUpdate(doc, decode(message.update), remote);
          } else if (message.type === 'ack' && flight?.id === message.id) {
            vector = decode(message.vector); dirty = serial !== flight.serial; flight = null;
            if (dirty) flush(); else status('Сохранено', 'saved');
          } else if (message.type === 'presence') {
            const presence = panel.querySelector('.notes-presence'); presence.hidden = false;
            presence.textContent = message.peerPresent ? 'Оба участника подключены' : options.role === 'teacher' ? 'Ожидаем ученика' : 'Ожидаем учителя';
          } else if (message.type === 'error') {
            stopped = true; lock(); status(message.error, 'error');
          }
        }).catch(error => { stopped = true; lock(); status(error.message || 'Не удалось открыть заметки.', 'error'); current.close(); });
      });
      // A replaced or abandoned socket may close long after its successor opened.
      socket.addEventListener('close', event => { if (current === socket) disconnected(event); });
    }
    function scheduleReconnect(delay) {
      reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, delay);
    }
    function disconnected(event) {
      socket = null; connected = false; flight = null;
      panel.querySelector('.notes-presence').hidden = true;
      if (stopped) return;
      // The student slot is held by another device; it may free up, so keep polling instead of giving up.
      if (event.code === 4003) {
        slotTaken = true;
        status('Место ученика занято другим устройством. Возможно, ссылка ученика открыта в другой вкладке. Подключимся автоматически.', 'offline');
        scheduleReconnect(5000); return;
      }
      slotTaken = false;
      if ([4001, 4004, 4008, 4009].includes(event.code)) {
        stopped = true; lock(); status(event.reason || 'Подключение закрыто.', 'error'); return;
      }
      status('Нет связи — переподключаемся…', 'offline');
      scheduleReconnect(backoff); backoff = Math.min(backoff * 2, 10000);
    }
    // The network or the tab is back: skip the remaining backoff instead of waiting up to 10 s.
    window.ClassSocketLiveness?.onWake(() => {
      if (!reconnectTimer || slotTaken || stopped) return;
      clearTimeout(reconnectTimer); reconnectTimer = null; backoff = 500;
      connect();
    });
    connect();
    window.addEventListener('pagehide', () => {
      stopped = true; clearTimeout(reconnectTimer); clearTimeout(sendTimer); socket?.close();
      persistence?.destroy().catch(() => {}); editor?.destroy(); doc.destroy(); disposed = true;
    });
  }
  if (options.mode === 'class') live();
  else if (options.mode === 'draft') draft().catch(error => status(error.message, 'error'));
  else {
    createEditor(options.content || EMPTY_NOTES, null, false);
    status('Заметки к уроку'); hint.textContent = 'В каждом занятии будет своя копия этих заметок.';
  }
  return { addTab };
}
