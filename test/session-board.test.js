'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { on, once } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebSocket } = require('ws');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createSession } = require('../lib/session-store.js');
const { createClassSession, updateClassSession, clearClassSessions } = require('../lib/class-store.js');
const sharp = require('sharp');
const { readBoard, applyBoardEdit, addBoardImage, hasBoardImage, forgetUnusedBoardImages } = require('../lib/session-board-store.js');
const Scene = require('../assets/session-board-scene.js');
const { addLibraryLesson } = require('./helpers/library.js');
const { syntheticLesson } = require('./helpers/synthetic-lessons.js');
const { startServer } = require('./helpers/server.js');

const blank = { revision: 0, pages: [{ id: 'first', objects: [] }] };
const add = pageId => ({ kind: 'add-page', pageId });
const put = (text, pageId = 'first', id = 'word') => ({ kind: 'put', pageId, object: { kind: 'text', id, x: 120, y: 80, text } });
const edit = (expectedRevision, ...changes) => ({ type: 'board-edit', id: randomUUID(), expectedRevision, changes });

function setup(db) {
  const account = email => {
    const { id } = createUser({ email, displayName: 'Teacher', role: 'teacher', passwordHash: 'unused' }, db);
    return { id, cookie: `teach_session=${createSession(id, db).token}` };
  };
  const teacher = account('board@test.local');
  addLibraryLesson(db, syntheticLesson());
  const schedule = classId => createClassSession({ classId, level: 'A2', age: '12-14', className: 'Board', lessonId: 'superhero',
    expectedRevision: 1, requestKey: randomUUID(), scheduledAt: '2099-01-01T10:00:00Z' }, teacher.id, db);
  return { teacher, lesson: schedule(), schedule, account };
}

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-board-'));
  const file = path.join(dir, 'app.sqlite');
  const db = openDatabase(file);
  const { teacher, lesson, schedule, account } = setup(db);
  const base = await startServer(t, dir, file);
  const sockets = [];
  t.after(() => {
    sockets.forEach(socket => socket.terminate());
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const api = (suffix, cookie, id = lesson.id) => fetch(`${base}/api/sessions/${id}/${suffix}`, { headers: { Cookie: cookie } });
  async function board(id) {
    const response = await api('board?role=teacher', teacher.cookie, id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  }
  async function connect(role = 'teacher', cookie = teacher.cookie) {
    const socket = new WebSocket(`${base.replace('http:', 'ws:')}/ws/sessions/${lesson.id}?role=${role}`,
      { headers: { Origin: base, Cookie: cookie } });
    sockets.push(socket);
    const messages = on(socket, 'message', { close: ['close'] });
    async function next() {
      for (;;) {
        const { value, done } = await messages.next();
        assert.ok(!done, 'Unexpected socket close');
        const message = JSON.parse(value[0]);
        if (message.type !== 'presence') return message;
      }
    }
    const snapshot = await next();
    assert.equal(snapshot.type, 'snapshot');
    assert.equal((await next()).type, 'pointer');
    assert.equal((await next()).type, 'snow');
    return { socket, snapshot, next, send(action) { socket.send(JSON.stringify(action)); } };
  }
  return { db, file, teacher, lesson, schedule, account, base, api, board, connect };
}

test('one committed revision per batch, scoped to the scheduled session and retained across connections', async t => {
  const { db, file, teacher, lesson, schedule, board, connect } = await fixture(t);
  const other = schedule(lesson.class_id);
  assert.deepEqual(await board(), blank);
  assert.equal(db.prepare('SELECT 1 FROM session_boards').get(), undefined);
  const first = await connect();
  const write = edit(0, add('second'), put('went', 'second'), put('go', 'second', 'infinitive'));
  first.send(write);
  assert.deepEqual(await first.next(), { type: 'board-saved', id: write.id, revision: 1 });
  const closed = once(first.socket, 'close');
  const replacement = await connect();
  assert.equal((await closed)[0], 4001);
  replacement.send(write);
  const conflict = await replacement.next();
  assert.deepEqual(conflict, { type: 'board-error', id: write.id, conflict: true, error: 'Доска изменилась.' });
  const update = edit(1, put('saw', 'second'), put('see'));
  replacement.send(update);
  assert.deepEqual(await replacement.next(), { type: 'board-saved', id: update.id, revision: 2 });
  const saved = { revision: 2, pages: [
    { id: 'first', objects: [put('see').object] },
    { id: 'second', objects: [put('saw').object, put('go', 'second', 'infinitive').object] },
  ] };
  assert.deepEqual(await board(), saved);
  assert.deepEqual(await board(other.id), blank);
  const reopened = openDatabase(file);
  try { assert.deepEqual(readBoard(lesson.id, reopened), saved); } finally { reopened.close(); }
  updateClassSession(lesson.id, { status: 'cancelled' }, teacher.id, db);
  const cancelled = once(replacement.socket, 'close');
  replacement.send(edit(2, add('third')));
  assert.equal((await cancelled)[0], 4004);
  assert.deepEqual(readBoard(lesson.id, db), saved);
  clearClassSessions(teacher.id, db);
  assert.equal(db.prepare('SELECT 1 FROM session_boards').get(), undefined);
});

test('remove targets one object on one page and rolls back an invalid batch', async t => {
  const { connect, board } = await fixture(t);
  const owner = await connect();
  const remove = { kind: 'remove', pageId: 'first', objectId: 'word' };
  owner.send(edit(0, add('other'), put('erase'), put('keep', 'other'), put('also keep', 'first', 'second')));
  assert.equal((await owner.next()).type, 'board-saved');
  const before = await board();
  for (const invalid of [{ ...remove, objectId: 'missing' }, { ...remove, extra: true }, { ...remove, objectId: null }, { ...remove, pageId: 'unknown' }]) {
    owner.send(edit(1, { ...remove, pageId: 'other' }, invalid));
    assert.equal((await owner.next()).type, 'board-error');
  }
  assert.deepEqual(await board(), before);
  owner.send(edit(1, remove));
  assert.equal((await owner.next()).type, 'board-saved');
  assert.deepEqual(await board(), { revision: 2, pages: [
    { id: 'first', objects: [put('also keep', 'first', 'second').object] },
    { id: 'other', objects: [put('keep', 'other').object] },
  ] });
});

test('only the owner can read or edit, and private changes never reach the lesson stream', async t => {
  const { db, teacher, lesson, account, base, api, board, connect } = await fixture(t);
  const invite = await fetch(base + lesson.sessionInvitePath, { redirect: 'manual' });
  const guest = invite.headers.get('set-cookie').split(';')[0];
  const denied = async () => {
    const response = await api('board?role=student', guest);
    assert.equal(response.status, 403);
    return response.json();
  };
  const before = await denied();
  for (const suffix of ['board', 'board?role=unknown']) assert.equal((await api(suffix, teacher.cookie)).status, 400);
  const owner = await connect();
  const student = await connect('student', guest);
  const answer = { type: 'choose-option', stageId: 'reading', componentId: 'reading-gist-quiz', itemId: 'main-idea',
    value: 'The writer discovered that an exchange week was challenging but rewarding.' };
  const secret = 'private-board-word';
  owner.send(edit(0, put(secret)));
  assert.equal((await owner.next()).type, 'board-saved');
  // The next lesson message fences off all earlier sends on this connection.
  student.send(answer);
  const result = await student.next();
  assert.equal(result.type, 'action');
  assert.equal(result.own, true);
  assert.equal((await owner.next()).type, 'action');
  const late = await connect('student', guest);
  const live = await api('live?role=student', guest);
  assert.equal(live.status, 200);
  for (const payload of [result, late.snapshot, await live.json()]) {
    assert.equal(JSON.stringify(payload).includes(secret), false);
    assert.equal(Object.hasOwn(payload, 'board'), false);
  }
  assert.deepEqual(await denied(), before);
  for (const cookie of ['', guest, account('other@test.local').cookie]) {
    assert.equal((await api('board?role=teacher', cookie)).status, 403);
  }
  for (const action of [edit(0, null), edit(1, put('overwrite')), edit(1, { kind: 'remove', pageId: 'first', objectId: 'word' })]) {
    late.send(action);
    assert.deepEqual(await late.next(), { type: 'board-error', id: action.id, error: 'Доску редактирует преподаватель.' });
  }
  assert.deepEqual(await board(), { revision: 1, pages: [{ id: 'first', objects: [put(secret).object] }] });
  updateClassSession(lesson.id, { status: 'cancelled' }, teacher.id, db);
  assert.equal((await api('board?role=teacher', teacher.cookie)).status, 403);
});

const show = pageId => ({ type: 'board-view', mode: 'board', pageId });
const task = { type: 'board-view', mode: 'task' };

test('only an explicit teacher open grants durable read access, even to a blank board with nobody present', async t => {
  const { db, lesson, teacher, schedule, base, api, board, connect } = await fixture(t);
  const other = schedule(lesson.class_id);
  const owner = await connect();
  assert.equal(owner.snapshot.board, undefined);
  assert.deepEqual(await board(), blank);
  for (const action of [show('missing'), { ...show('first'), restore: true }, { ...show('first'), extra: true },
    { ...show('first'), mode: 'unknown' }, { type: 'board-view', mode: 'split' }, { ...task, pageId: 'first' }]) {
    owner.send(action);
    assert.equal((await owner.next()).type, 'board-error');
  }
  owner.send(task);
  assert.deepEqual(await owner.next(), task);
  const invite = await fetch(base + lesson.sessionInvitePath, { redirect: 'manual' });
  const guest = invite.headers.get('set-cookie').split(';')[0];
  const read = () => api('board?role=student', guest);
  assert.equal((await read()).status, 403);
  owner.send(show('first'));
  assert.deepEqual(await owner.next(), show('first'));
  assert.deepEqual(await (await read()).json(), blank);
  assert.equal((await api('board?role=student', guest, other.id)).status, 403);
  assert.equal((await api('board?role=student', '')).status, 403);
  const late = await connect('student', guest);
  assert.deepEqual(late.snapshot.board, { shared: true, view: { mode: 'board', pageId: 'first' } });
  const split = { ...show('first'), mode: 'split' };
  for (const action of [show('first'), split, task, edit(0, add('bad'))]) {
    late.send(action);
    assert.equal((await late.next()).type, 'board-error');
  }
  // Reject any additional board writes on navigation.
  db.exec("CREATE TRIGGER forbid_write BEFORE UPDATE ON session_boards BEGIN SELECT RAISE(ABORT, 'unexpected write'); END");
  for (const action of [split, task, show('first')]) {
    owner.send(action);
    assert.deepEqual(await owner.next(), action);
    assert.deepEqual(await late.next(), action);
  }
  const replaced = once(owner.socket, 'close');
  const replacement = await connect();
  assert.equal((await replaced)[0], 4001);
  assert.deepEqual(replacement.snapshot.board, { shared: true, view: { mode: 'board', pageId: 'first' } }, 'a reloaded page returns to the class');
  replacement.send({ ...split, restore: true });
  assert.deepEqual(await replacement.next(), split);
  replacement.send({ type: 'select-stage', stageId: 'reading' });
  assert.equal((await late.next()).type, 'action', 'silent restore does not move viewers');
  const joined = await connect('student', guest);
  assert.deepEqual(joined.snapshot.board, { shared: true, view: null });
  replacement.send(show('first'));
  assert.deepEqual(await joined.next(), show('first'));
  const closed = once(replacement.socket, 'close');
  replacement.socket.close();
  await closed;
  assert.deepEqual((await connect('student', guest)).snapshot.board, { shared: true, view: null }, 'nobody shows the board without the teacher');
  assert.deepEqual((await connect()).snapshot.board, { shared: true, view: { mode: 'board', pageId: 'first' } });
  assert.deepEqual(await (await read()).json(), blank);
  updateClassSession(lesson.id, { status: 'cancelled' }, teacher.id, db);
  assert.equal((await read()).status, 403);
});

test('opening prepared pages preserves revision, streams only committed changes and rechecks viewer access', async t => {
  const { db, lesson, base, api, board, connect } = await fixture(t);
  const invite = await fetch(base + lesson.sessionInvitePath, { redirect: 'manual' });
  const guest = invite.headers.get('set-cookie').split(';')[0];
  const owner = await connect();
  const viewer = await connect('student', guest);
  owner.send(edit(0, add('second'), put('example', 'second')));
  assert.equal((await owner.next()).revision, 1);
  owner.send(show('second'));
  assert.deepEqual(await owner.next(), show('second'));
  assert.deepEqual(await viewer.next(), show('second'));
  const prepared = await board();
  assert.equal(prepared.revision, 1);
  assert.equal(prepared.pages[1].objects[0].text, 'example');
  assert.deepEqual(await (await api('board?role=student', guest)).json(), prepared);
  owner.send(edit(1, put('lost'), add('second')));
  assert.equal((await owner.next()).type, 'board-error');
  const batch = edit(1, put('go'), { kind: 'remove', pageId: 'second', objectId: 'word' }, add('third'));
  owner.send(batch);
  assert.equal((await owner.next()).revision, 2);
  assert.deepEqual(await viewer.next(), { type: 'board-changed', revision: 2, changes: batch.changes });
  assert.deepEqual(await (await api('board?role=student', guest)).json(), await board());
  db.exec('DELETE FROM class_guest_sessions');
  const closed = once(viewer.socket, 'close');
  owner.send(edit(2, put('restricted')));
  assert.equal((await owner.next()).revision, 3);
  assert.equal((await closed)[0], 4004);
});

test('every kind of object keeps its own fields, a partial change is checked against the whole object', async t => {
  const { connect, board } = await fixture(t);
  const teacher = await connect();
  const place = { x: 10, y: 20, z: 1 };
  const objects = [
    { id: 'text', kind: 'text', ...place, text: 'went', color: 'red', size: 'l', w: 300 },
    { id: 'card', kind: 'card', ...place, text: 'saw', color: 'purple' },
    { id: 'note', kind: 'note', ...place, w: 240, h: 240, text: '', color: 'yellow' },
    { id: 'frame', kind: 'frame', ...place, w: 600, h: 400, text: '', color: 'blue' },
    { id: 'stroke', kind: 'stroke', ...place, points: [0, 0, 10.5, 20], color: 'yellow', width: 40, marker: true },
    { id: 'sticker', kind: 'sticker', ...place, w: 110, sticker: '🗣️' },
  ];
  const write = object => ({ kind: 'put', pageId: 'first', object });
  const change = (objectId, fields) => ({ kind: 'set', pageId: 'first', objectId, fields });
  teacher.send(edit(0, ...objects.map(write)));
  assert.equal((await teacher.next()).type, 'board-saved');
  const [text, , note, , stroke, sticker] = objects;
  for (const invalid of [
    write({ ...text, points: [0, 0] }), write({ ...note, w: undefined }), write({ ...note, color: '#ff0000' }),
    write({ ...stroke, points: [0, 0, 1] }), write({ ...stroke, points: [0, NaN] }), write({ ...stroke, marker: false }),
    write({ ...sticker, sticker: 'two words' }), write({ ...sticker, kind: 'constructor' }),
    change('missing', { x: 1 }), change('text', {}), change('text', { x: -1 }), change('text', { id: 'other' }), change('text', { text: ' ' }),
    change('note', { points: [0, 0] }), change('text', { __proto__: null, toString: 1 }), change('text', ['x']),
  ]) {
    teacher.send(edit(1, change('card', { x: 500 }), invalid));
    assert.equal((await teacher.next()).type, 'board-error', JSON.stringify(invalid));
  }
  assert.deepEqual((await board()).pages[0].objects, objects);
  teacher.send(edit(1, change('text', { x: 700, color: 'green' })));
  assert.equal((await teacher.next()).revision, 2);
  assert.deepEqual((await board()).pages[0].objects[0], { ...text, x: 700, color: 'green' });
});

test('a sheet is removed with everything on it, the last one stays', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const { lesson } = setup(db);
  const access = { role: 'teacher', sessionId: lesson.id };
  const remove = pageId => ({ kind: 'remove-page', pageId });
  const save = (revision, ...changes) => applyBoardEdit(access, edit(revision, ...changes), db);
  save(0, add('second'), put('went', 'second'));
  save(1, remove('first'));
  assert.deepEqual(readBoard(lesson.id, db).pages.map(page => page.id), ['second']);
  assert.throws(() => save(2, remove('second')), /хотя бы один лист/);
  assert.throws(() => save(2, remove('first')), /не найден/);
  assert.throws(() => save(2, { ...remove('second'), objectId: 'word' }), /Некорректное/);
  save(2, remove('second'), add('third'));
  assert.deepEqual(readBoard(lesson.id, db).pages, [{ id: 'third', objects: [] }]);
});

test('the changes between two states always lead from one to the other', () => {
  const object = (id, fields) => ({ id, kind: 'text', x: 1, y: 1, text: id, ...fields });
  const pages = (...objects) => [{ id: 'first', objects }];
  const from = pages(object('a', { size: 'l' }), object('b'), object('c'));
  const to = [...pages(object('a'), object('c', { x: 5 }), object('d')), { id: 'second', objects: [object('a')] }];
  const changes = Scene.diff(from, to);
  assert.deepEqual(changes.map(change => change.kind), ['remove', 'put', 'set', 'put', 'add-page', 'put']);
  assert.deepEqual(changes[2].fields, { x: 5 });
  assert.deepEqual(Scene.apply(from, changes), to);
  assert.deepEqual(Scene.diff(to, structuredClone(to)), []);
  const other = [{ id: 'third', objects: [object('z')] }];
  assert.deepEqual(Scene.diff(to, other).map(change => change.kind), ['remove-page', 'remove-page', 'add-page', 'put']);
  assert.deepEqual(Scene.apply(to, Scene.diff(to, other)), other);
});

test('a draft reaches only the class of an open board and is never stored', async t => {
  const { lesson, base, board, connect } = await fixture(t);
  const invite = await fetch(base + lesson.sessionInvitePath, { redirect: 'manual' });
  const guest = invite.headers.get('set-cookie').split(';')[0];
  const owner = await connect();
  const viewer = await connect('student', guest);
  const draft = { type: 'board-draft', changes: [put('typing…')] };
  owner.send(draft);
  owner.send(show('first'));
  assert.deepEqual(await owner.next(), show('first'));
  assert.deepEqual(await viewer.next(), show('first'), 'nothing before the board is open');
  owner.send(draft);
  assert.deepEqual(await viewer.next(), draft);
  owner.send({ ...draft, changes: [] });
  assert.deepEqual(await viewer.next(), { ...draft, changes: [] });
  for (const invalid of [{ ...draft, changes: [{ ...put('bad'), html: '<b>' }] }, { type: 'board-draft' }, { ...draft, extra: 1 }]) {
    owner.send(invalid);
    assert.equal((await owner.next()).type, 'board-error');
  }
  viewer.send(draft);
  assert.equal((await viewer.next()).type, 'board-error');
  assert.deepEqual(await board(), blank);
});

test('the pointer reaches the class of an open board and only the teacher moves it', async t => {
  const { lesson, base, board, connect } = await fixture(t);
  const invite = await fetch(base + lesson.sessionInvitePath, { redirect: 'manual' });
  const guest = invite.headers.get('set-cookie').split(';')[0];
  const owner = await connect();
  const viewer = await connect('student', guest);
  const point = { type: 'board-point', pageId: 'first', x: 10, y: 20 };
  owner.send(point);
  owner.send(show('first'));
  await owner.next();
  assert.deepEqual(await viewer.next(), show('first'), 'nothing before the board is open');
  owner.send(point);
  assert.deepEqual(await viewer.next(), point);
  owner.send({ type: 'board-point' });
  assert.deepEqual(await viewer.next(), { type: 'board-point' });
  for (const invalid of [{ ...point, x: -1 }, { ...point, html: '<b>' }, { type: 'board-point', x: 1 }, { type: 'board-point', pageId: 'first' }]) {
    owner.send(invalid);
    assert.equal((await owner.next()).type, 'board-error');
  }
  viewer.send(point);
  assert.equal((await viewer.next()).type, 'board-error');
  assert.deepEqual(await board(), blank);
});

test('pictures belong to one board: only its teacher adds them, the class sees them after the board is open', async t => {
  const { lesson, teacher, account, schedule, base, board, connect } = await fixture(t);
  const other = schedule(lesson.class_id);
  const invite = await fetch(base + lesson.sessionInvitePath, { redirect: 'manual' });
  const guest = invite.headers.get('set-cookie').split(';')[0];
  const picture = await sharp({ create: { width: 60, height: 30, channels: 3, background: '#6545f5' } }).png().toBuffer();
  const upload = (cookie, body = picture, id = lesson.id) => fetch(`${base}/api/sessions/${id}/board/images`,
    { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/png' }, body });
  for (const cookie of ['', guest, account('stranger@test.local').cookie]) assert.equal((await upload(cookie)).status, 403);
  assert.equal((await upload(teacher.cookie, Buffer.from('not a picture'))).status, 415);
  const response = await upload(teacher.cookie);
  assert.equal(response.status, 201);
  const { asset } = await response.json();
  assert.match(asset, /^[a-f0-9]{64}\.webp$/);
  const read = (role, cookie, id = lesson.id) => fetch(`${base}/api/sessions/${id}/board/images/${asset}?role=${role}`, { headers: { Cookie: cookie } });
  assert.equal((await read('teacher', teacher.cookie)).headers.get('content-type'), 'image/webp');
  assert.equal((await read('student', guest)).status, 403);
  assert.equal((await read('teacher', teacher.cookie, other.id)).status, 404);

  const owner = await connect();
  const image = name => ({ kind: 'put', pageId: 'first', object: { id: 'image', kind: 'image', x: 0, y: 0, w: 60, h: 30, asset: name } });
  owner.send(edit(0, image('f'.repeat(64) + '.webp')));
  assert.equal((await owner.next()).type, 'board-error');
  owner.send(edit(0, image(asset)));
  assert.equal((await owner.next()).type, 'board-saved');
  owner.send(show('first'));
  await owner.next();
  assert.equal((await read('student', guest)).status, 200);
  assert.equal((await board()).pages[0].objects[0].asset, asset);
});

test('a picture is forgotten a day after it left the board', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const { lesson } = setup(db);
  const access = { role: 'teacher', sessionId: lesson.id };
  const [kept, removed] = ['a', 'b'].map(letter => letter.repeat(64) + '.webp');
  for (const name of [kept, removed]) addBoardImage(lesson.id, name, db);
  const object = { id: 'image', kind: 'image', x: 0, y: 0, w: 60, h: 30, asset: kept };
  applyBoardEdit(access, edit(0, { kind: 'put', pageId: 'first', object }), db);
  forgetUnusedBoardImages(db);
  assert.ok(hasBoardImage(lesson.id, removed, db));
  forgetUnusedBoardImages(db, Date.now() + 25 * 60 * 60 * 1000);
  assert.deepEqual([kept, removed].map(name => hasBoardImage(lesson.id, name, db)), [true, false]);
});

test('a malformed change rejects the whole batch without resetting the lesson or closing the socket', async t => {
  const { connect, board } = await fixture(t);
  const teacher = await connect();
  const text = put('hello');
  const invalidObjects = [{ id: '' }, { kind: 'html' }, { x: -1 }, { y: 2000 }, { x: '10' }, { text: '  ' },
    { text: 'я'.repeat(1500) }, { text: 10 }, { html: '<b>hello</b>' }];
  const invalid = [null, add('first'), add('bad id'), add('a'.repeat(200)), put('lost', 'missing'), { ...add('new'), objects: [] },
    { kind: 'delete', pageId: 'first' }, ...invalidObjects.map(fields => ({ ...text, object: { ...text.object, ...fields } }))];
  for (const action of [edit(0), edit(-1, text), edit('0', text), { ...edit(0, text), role: 'teacher' },
    ...invalid.map(change => edit(0, add('second'), change))]) {
    teacher.send(action);
    const error = await teacher.next();
    assert.equal(error.type, 'board-error');
    assert.equal(error.id, action.id);
    assert.equal(error.conflict, undefined);
  }
  teacher.send({ ...edit(0, text), id: { invalid: true } });
  const error = await teacher.next();
  assert.equal(error.type, 'board-error');
  assert.ok(!Object.hasOwn(error, 'id'));
  assert.deepEqual(await board(), blank);
  teacher.send(edit(0, text));
  assert.equal((await teacher.next()).type, 'board-saved');
  teacher.send({ type: 'select-stage', stageId: 'reading' });
  assert.equal((await teacher.next()).state.activeStageId, 'reading');
});

test('limits reject growth but allow replacing content on a full page and shrinking a large board', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const { lesson } = setup(db);
  const access = { role: 'teacher', sessionId: lesson.id };
  let revision = 0;
  function save(...changes) {
    revision = applyBoardEdit(access, edit(revision, ...changes), db);
  }
  // Fill up to each limit without assuming a specific page or object count.
  assert.throws(() => {
    for (let i = 0; i < 100; i++) save(add('sheet-' + i));
  }, /лимит листов/);
  assert.throws(() => {
    for (let batch = 0; batch < 100; batch++) {
      save(...Array.from({ length: 50 }, (_, i) => put('hello', 'first', 'word-' + (batch * 50 + i))));
    }
  }, /много объектов/);
  save(put('replacement', 'first', 'word-0'));
  // Unicode makes the scene exceed the byte budget well before its character count reaches it.
  const large = i => put('字'.repeat(1000), 'first', 'word-' + i);
  const words = readBoard(lesson.id, db).pages[0].objects;
  assert.throws(() => {
    for (let i = 0; i + 1 < words.length; i += 2) save(large(i), large(i + 1));
  }, /размер доски/);
  const full = readBoard(lesson.id, db);
  assert.equal(full.revision, revision);
  assert.throws(() => save(large(words.length - 2), large(words.length - 1)), /размер доски/);
  assert.deepEqual(readBoard(lesson.id, db), full);
  save(put('short', 'first', 'word-0'));
  assert.equal(readBoard(lesson.id, db).pages[0].objects[0].text, 'short');
});
