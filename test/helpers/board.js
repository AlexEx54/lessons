'use strict';
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { withBoard } = require('../../lib/board-kit.js');
const html = withBoard(fs.readFileSync('lesson-editor.html', 'utf8'));
// The scripts of the board exactly as the page loads them.
const scripts = ['/assets/call-chat-links.js', ...html.match(/\/assets\/board[a-z-]*\.js/g)];
const blank = { revision: 0, pages: [{ id: 'first', objects: [] }] };
const words = batch => batch.changes.map(change => change.object?.text ?? change.fields?.text);
const tick = () => new Promise(resolve => setImmediate(resolve));
const snapshot = object => ({ revision: 1, pages: [{ id: 'first', objects: [object] }] });

const SAVE_DELAY_MS = 300;

// `joined` is what the server says about the board when the page connects, `saved` is the board itself.
// Finished changes are saved at once until a test calls `collect`. `options` go to the board as they are.
function fixture(t, role = 'teacher', { joined, saved = blank, options } = {}) {
  const { window } = new JSDOM(html, { runScripts: 'outside-only' });
  t.after(() => window.close());
  const { document } = window;
  document.getElementById('lesson-content').hidden = false;
  const el = id => document.getElementById('board-' + id);
  // `areas` are the parts of the sheets the teacher's page showed to the class, with a new view or by a move.
  const sent = [], views = [], areas = [], drafts = [], requests = [], notices = [];
  const wide = new window.EventTarget();
  wide.matches = true;
  let server = saved, resizeFrame, collecting = false;
  // The last revision the page heard of.
  let revision = 0;
  Object.assign(window, {
    ResizeObserver: class { constructor(callback) { resizeFrame = callback; } observe() {} },
    TextEncoder, clearTimeout,
    setTimeout(run, delay) {
      if (delay === SAVE_DELAY_MS && !collecting) return void run();
      return setTimeout(run, delay);
    },
    matchMedia: () => wide,
    scrollTo(_x, y) { window.scrollY = y; },
    fetch: async url => {
      requests.push(url);
      const data = await server;
      revision = data.revision ?? revision;
      return { ok: !data.error, json: async () => data };
    },
  });
  for (const script of scripts) window.eval(fs.readFileSync(script.slice(1), 'utf8'));
  const paper = document.querySelector('.board-paper');
  // jsdom has no layout. The frame stands here, its size comes from `frame()` below.
  paper.setPointerCapture = () => {};
  // Everything on the field is placed by its style.
  for (const [offset, side] of [['offsetLeft', 'left'], ['offsetTop', 'top']]) {
    Object.defineProperty(window.HTMLElement.prototype, offset, { get() { return parseFloat(this.style[side]) || 0; } });
  }
  paper.getBoundingClientRect = () => ({ left: 30, top: 100 });
  const board = window.Board.create({ api: '/api/sessions/session', role, notify: msg => notices.push(msg),
    send(message) {
      const { area, ...rest } = structuredClone(message);
      if (area) areas.push({ type: rest.type, pageId: rest.pageId, area });
      if (rest.type !== 'board-area') ({ 'board-view': views, 'board-draft': drafts }[rest.type] ?? sent).push(rest);
      return true;
    },
    place: window.BoardInLesson.create({ onModeChange() {} }), ...options });
  board.connect(joined);
  const click = id => el(id).click();
  // Like Enter on a focused button: there is no pointer.
  const tool = name => document.querySelector(`button[data-tool="${name}"]`).click();
  function type(value, isComposing = false) {
    el('editor').value = value;
    el('editor').dispatchEvent(new window.InputEvent('input', { isComposing }));
  }
  function write(value) {
    tool('text');
    type(value);
    el('editor').blur();
  }
  function ack(batch = sent.at(-1)) {
    board.receive({ type: 'board-saved', id: batch.id, revision: ++revision });
  }
  // Another author's batch, written by the server before the one on its way from this page.
  function others(...changes) {
    board.receive({ type: 'board-changed', revision: ++revision, changes });
  }
  return { window, document, el, paper, board, requests, sent, views, areas, drafts, notices, click, tool, type, write, ack, others,
    // What the camera has done: the scale and the field point in the corner of the frame.
    camera() {
      const [left, top, scale] = el('sheet').parentElement.style.transform.match(/-?[\d.]+(e-?\d+)?/g).map(Number);
      return { scale, x: -left / scale, y: -top / scale };
    },
    frame(width, height) { resizeFrame([{ borderBoxSize: [{ inlineSize: width, blockSize: height }] }]); },
    resize(matches) { wide.matches = matches; wide.dispatchEvent(new window.Event('change')); },
    open() { click('toggle'); return tick(); },
    reply(data) { server = data; },
    sheetText: () => el('sheet').textContent,
    label() { return el('sheet').querySelector('.board-label'); },
    toolButton(name) { return document.querySelector(`button[data-tool="${name}"]`); },
    select(node = this.label()) {
      for (const type of ['pointerdown', 'pointerup']) {
        node.dispatchEvent(Object.assign(new window.MouseEvent(type, { bubbles: true }), { pointerId: 1 }));
      }
    },
    // Open the words of the first label for typing.
    edit() { this.label().dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true })); },
    // From here on the page collects changes before saving, as it does for real.
    collect() { collecting = true; },
    hide() {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new window.Event('visibilitychange'));
    },
    mayLeave() { return window.dispatchEvent(new window.Event('beforeunload', { cancelable: true })); },
  };
}

module.exports = { fixture, blank, tick, words, snapshot };
