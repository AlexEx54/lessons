'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once, on } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const sharp = require('sharp');
const { WebSocket } = require('ws');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createSession } = require('../lib/session-store.js');
const { startServer } = require('./helpers/server.js');

const put = (text, id = 'word') => ({ kind: 'put', pageId: 'first', object: { kind: 'text', id, x: 120, y: 80, text } });
const edit = (...changes) => ({ type: 'board-edit', id: randomUUID(), changes });

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'free-board-'));
  const file = path.join(dir, 'app.sqlite');
  const db = openDatabase(file);
  const account = email => {
    const { id } = createUser({ email, displayName: 'Teacher', role: 'teacher', passwordHash: 'unused' }, db);
    return `teach_session=${createSession(id, db).token}`;
  };
  const teacher = account('owner@test.local'), stranger = account('other@test.local');
  const base = await startServer(t, dir, file);
  const sockets = [];
  t.after(() => {
    sockets.forEach(socket => socket.terminate());
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function call(method, address, { cookie = teacher, body } = {}) {
    const response = await fetch(`${base}/api/boards${address}`, { method,
      headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: response.status, ...(await response.json()) };
  }
  // `key` is the last part of the page's address: the board's id for the teacher, the link for a guest.
  function open(key, { cookie = '', visitor = randomUUID(), origin = base } = {}) {
    const socket = new WebSocket(`${base.replace('http:', 'ws:')}/ws/boards/${key}?visitor=${visitor}`, { headers: { Origin: origin, Cookie: cookie } });
    sockets.push(socket);
    return socket;
  }
  async function connect(key, options) {
    const socket = open(key, options);
    const messages = on(socket, 'message', { close: ['close'] });
    // Skips everything before the first message of the type.
    async function next(type) {
      for (;;) {
        const { value, done } = await messages.next();
        assert.ok(!done, 'Unexpected socket close');
        const message = JSON.parse(value[0]);
        if (message.type === type) return message;
      }
    }
    const snapshot = await next('snapshot');
    return { socket, snapshot, next, send: action => socket.send(JSON.stringify(action)), closed: () => once(socket, 'close').then(([code]) => code) };
  }
  const create = async title => (await call('POST', '', { body: { title } })).board;
  const linkOf = board => board.linkPath.split('/').pop();
  return { base, teacher, stranger, call, connect, open, create, linkOf };
}

test('a teacher keeps a list of own boards and nobody else can touch them', async t => {
  const { call, create, linkOf, stranger, teacher, base } = await fixture(t);
  assert.equal((await call('GET', '', { cookie: '' })).status, 401);
  assert.deepEqual((await call('GET', '')).boards, []);
  for (const title of ['', '   ', 'я'.repeat(81), 5]) assert.equal((await call('POST', '', { body: { title } })).status, 400);
  const board = await create('  Маша   и Петя ');
  assert.equal(board.title, 'Маша и Петя');
  assert.match(board.linkPath, /^\/boards\/masha-i-petya-[a-f0-9]{48}$/);
  assert.deepEqual((await call('GET', '')).boards, [board]);
  assert.deepEqual((await call('GET', '', { cookie: stranger })).boards, []);
  for (const [method, address, body] of [['GET', ''], ['PATCH', '', { title: 'Чужая' }], ['DELETE', ''], ['POST', '/link'], ['GET', '/board']]) {
    const { status } = await call(method, `/${board.id}${address}`, { cookie: stranger, body });
    assert.ok([403, 404].includes(status), `${method} ${address}: ${status}`);
  }
  assert.equal((await call('PATCH', `/${board.id}`, { body: { title: 'Маша' } })).board.title, 'Маша');
  // The link opens the page for anyone, the teacher's address asks for a login, the teacher's own link leads to it.
  const page = (key, cookie) => fetch(`${base}/boards/${key}`, { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.match(await (await page(linkOf(board), '')).text(), /<section id="board"/);
  assert.equal((await page(board.id, '')).headers.get('location'), `/login?next=${encodeURIComponent(`/boards/${board.id}`)}`);
  assert.equal((await page(linkOf(board), teacher)).headers.get('location'), `/boards/${board.id}`);
  assert.deepEqual((await call('DELETE', `/${board.id}`)).deleted, true);
  assert.deepEqual((await call('GET', '')).boards, []);
  assert.equal((await call('GET', `/${linkOf(board)}`, { cookie: '' })).status, 404);
});

test('a guest with the link draws together with the teacher, without an account and without the teacher', async t => {
  const { call, connect, create, linkOf, teacher } = await fixture(t);
  const board = await create('Маша'), key = linkOf(board);
  assert.deepEqual(await call('GET', `/${key}`, { cookie: '' }), { status: 200, role: 'student', board: { title: 'Маша' } });
  const guest = await connect(key);
  assert.deepEqual(guest.snapshot.board, { shared: true, locked: false, view: null });
  assert.deepEqual(await guest.next('presence'), { type: 'presence', teacher: false, guests: 1 });
  guest.send(edit(put('hello')));
  assert.equal((await guest.next('board-saved')).revision, 1);
  const host = await connect(board.id, { cookie: teacher });
  assert.deepEqual(await guest.next('presence'), { type: 'presence', teacher: true, guests: 1 });
  guest.send(edit(put('world', 'second')));
  assert.equal((await host.next('board-changed')).changes[0].object.text, 'world');
  const { pages } = await call('GET', `/${key}/board`, { cookie: '' });
  assert.deepEqual(pages[0].objects.map(object => object.text), ['hello', 'world']);

  host.send({ type: 'board-lock', locked: true });
  await guest.next('board-lock');
  guest.send(edit(put('no')));
  assert.match((await guest.next('board-error')).error, /только преподаватель/);
  guest.send({ type: 'board-lock', locked: false });
  assert.ok((await guest.next('board-error')).error);
  host.send({ type: 'board-view', mode: 'board', pageId: 'first' });
  assert.equal((await guest.next('board-view')).pageId, 'first');
  guest.send({ type: 'board-view', mode: 'board', pageId: 'first' });
  assert.ok((await guest.next('board-error')).error);
});

test('pictures are added by the teacher and seen by the guests of this board only', async t => {
  const { base, create, linkOf, teacher } = await fixture(t);
  const board = await create('Маша'), other = await create('Петя');
  const picture = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#3366cc' } }).png().toBuffer();
  const upload = (key, cookie = '') => fetch(`${base}/api/boards/${key}/board/images`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/png' }, body: picture });
  assert.equal((await upload(linkOf(board))).status, 403);
  const response = await upload(board.id, teacher);
  assert.equal(response.status, 201);
  const { asset } = await response.json();
  const image = key => fetch(`${base}/api/boards/${key}/board/images/${asset}`);
  assert.equal((await image(linkOf(board))).status, 200);
  assert.equal((await image(linkOf(other))).status, 404);
});

test('a changed link and a deleted board send the guests away, the teacher stays with the new link', async t => {
  const { call, connect, create, linkOf, teacher, open } = await fixture(t);
  const board = await create('Маша');
  const guest = await connect(linkOf(board)), host = await connect(board.id, { cookie: teacher });
  const guestClosed = guest.closed();
  const { board: changed } = await call('POST', `/${board.id}/link`);
  assert.notEqual(changed.linkPath, board.linkPath);
  assert.equal(await guestClosed, 4004);
  await assert.rejects(once(open(linkOf(board)), 'open'), /403/);
  assert.equal(host.socket.readyState, WebSocket.OPEN);
  const again = await connect(linkOf(changed));
  const closed = Promise.all([again.closed(), host.closed()]);
  await call('DELETE', `/${board.id}`);
  assert.deepEqual(await closed, [4004, 4004]);
});

test('a returning page takes its own place, a ninth guest waits, foreign pages cannot connect', async t => {
  const { connect, create, linkOf, open } = await fixture(t);
  const key = linkOf(await create('Маша')), visitor = randomUUID();
  const first = await connect(key, { visitor }), replaced = first.closed();
  await connect(key, { visitor });
  assert.equal(await replaced, 4001);
  for (let i = 0; i < 7; i += 1) await connect(key);
  const [code, reason] = await once(open(key), 'close');
  assert.equal(code, 4003);
  assert.match(String(reason), /8 гостей/);
  await assert.rejects(once(open(key, { origin: 'https://example.com' }), 'open'), /403/);
});
