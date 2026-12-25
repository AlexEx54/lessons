/* The page of a free board: /boards/:id for its teacher, /boards/:link for everyone with the link. */
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const key = window.location.pathname.split('/')[2];
  const api = `/api/boards/${key}`;
  const section = byId('board'), notice = byId('board-notice'), presence = byId('board-presence'), toast = byId('board-toast');
  // The server recognises this page after a lost connection.
  const visitor = window.crypto.randomUUID();
  let role, board, socket, connected = false, stopped = false;
  let reconnectTimer, reconnectDelay = 500, toastTimer;

  function notify(message) {
    toast.textContent = message;
    toast.classList.add('board-toast--visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('board-toast--visible'), 5000);
  }
  function showNotice(message) {
    notice.hidden = !message;
    notice.textContent = message;
  }
  function send(message) {
    if (!connected || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  }

  // Here the board is the whole page: always open and nothing to show it next to.
  const place = { mode: 'board', attach() {}, show() {}, offer() {}, report() {} };

  function guestsLabel(count) {
    const form = new Intl.PluralRules('ru').select(count);
    return `${count} ${{ one: 'гость', few: 'гостя' }[form] ?? 'гостей'} на доске`;
  }
  function showPresence({ teacher, guests }) {
    const together = role === 'teacher' ? guests > 0 : teacher;
    presence.hidden = false;
    presence.dataset.state = together ? 'together' : 'alone';
    if (role === 'teacher') presence.textContent = together ? guestsLabel(guests) : 'Пока только вы';
    else {
      presence.textContent = together ? 'Учитель на доске' : 'Учителя пока нет';
      if (!teacher) board.teacherLeft();
    }
  }

  function receive(message) {
    if (message.type === 'snapshot') {
      connected = true;
      reconnectDelay = 500;
      showNotice('');
      section.hidden = false;
      board.connect(message.board);
    } else if (message.type === 'presence') showPresence(message);
    else if (message.type.startsWith('board-')) board.receive(message);
  }

  function connect() {
    reconnectTimer = null;
    const url = new URL(`/ws/boards/${key}?visitor=${visitor}`, window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const current = socket = new WebSocket(url);
    window.ClassSocketLiveness.watch(current, () => { if (socket === current) disconnected({ code: 4000 }); });
    current.addEventListener('message', event => { if (socket === current) receive(JSON.parse(event.data)); });
    // A replaced or abandoned socket may close long after its successor opened.
    current.addEventListener('close', event => { if (socket === current) disconnected(event); });
  }

  function disconnected({ code, reason }) {
    socket = null;
    connected = false;
    presence.hidden = true;
    board.disconnect();
    if (stopped) return;
    // Opened in another tab, access closed, too many messages.
    if ([4001, 4004, 4008].includes(code)) {
      stopped = true;
      showNotice(reason);
      return;
    }
    // The server is full: a place may become free.
    if (code === 4003) showNotice(`${reason} Подключимся, как только место освободится.`);
    reconnectTimer = window.setTimeout(connect, code === 4003 ? 5000 : reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 10000);
  }
  // The network or the tab is back: do not wait for the rest of the pause.
  window.ClassSocketLiveness.onWake(() => {
    if (!reconnectTimer || stopped) return;
    window.clearTimeout(reconnectTimer);
    reconnectDelay = 500;
    connect();
  });

  async function copyLink(linkPath) {
    try {
      await window.CopyText.copyText(new URL(linkPath, window.location.origin).href);
      notify('Ссылка скопирована. Отправьте её ученику.');
    } catch { notify('Не удалось скопировать ссылку.'); }
  }

  async function open() {
    let payload;
    try {
      const response = await fetch(api, { cache: 'no-store' });
      payload = await response.json();
      if (!response.ok) throw new Error(payload.error);
    } catch (error) {
      showNotice(error instanceof TypeError || !error.message ? 'Не удалось открыть доску. Проверьте связь и обновите страницу.' : error.message);
      return;
    }
    ({ role } = payload);
    const { title, linkPath } = payload.board;
    byId('board-title').textContent = title;
    document.title = `${title} — доска EasyClass`;
    if (role === 'teacher') {
      byId('board-exit').href = '/boards';
      byId('board-exit').setAttribute('aria-label', 'Мои доски');
      byId('board-exit-label').hidden = false;
      byId('board-share').hidden = false;
      byId('board-share').addEventListener('click', () => copyLink(linkPath));
    }
    byId('board-mode').hidden = true;
    board = window.Board.create({ api, role, send, notify, place, canAddImages: role === 'teacher', startsOnLast: true });
    connect();
  }

  window.addEventListener('pagehide', () => {
    stopped = true;
    window.clearTimeout(reconnectTimer);
    socket?.close();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
  open();
})();
