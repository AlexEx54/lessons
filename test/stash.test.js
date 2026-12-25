'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const sharp = require('sharp');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createSession } = require('../lib/session-store.js');
const { createClassSession, deleteClass } = require('../lib/class-store.js');
const { sweepUnusedMedia } = require('../lib/media-store.js');
const { addLibraryLesson } = require('./helpers/library.js');
const { syntheticLesson } = require('./helpers/synthetic-lessons.js');
const { startServer } = require('./helpers/server.js');

async function fixture(t, { isGroup = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stash-'));
  const file = path.join(dir, 'app.sqlite');
  const db = openDatabase(file);
  const account = email => {
    const { id } = createUser({ email, displayName: 'Teacher', role: 'teacher', passwordHash: 'unused' }, db);
    return { id, cookie: `teach_session=${createSession(id, db).token}` };
  };
  const teacher = account('stash@test.local'), stranger = account('stranger@test.local');
  addLibraryLesson(db, syntheticLesson());
  const lesson = createClassSession({ level: 'A2', age: '12-14', className: 'Маша', isGroup, lessonId: 'superhero', expectedRevision: 1,
    requestKey: randomUUID(), scheduledAt: '2099-01-01T10:00:00Z' }, teacher.id, db);
  const { id: classId, invite_token: invite } = db.prepare('SELECT id, invite_token FROM classes').get();
  const base = await startServer(t, dir, file);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  async function student(name) {
    const cookie = (await fetch(`${base}/join/${invite}`)).headers.getSetCookie()[0].split(';')[0];
    if (name) await fetch(`${base}/api/join/${invite}/student`, { method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify({ name }) });
    return cookie;
  }
  // Who asks: the teacher or a student by their cookie.
  const as = (cookie, role = 'student') => async (method, address = '', body) => {
    const url = new URL(`${base}/api/classes/${classId}/stash${address}`);
    url.searchParams.set('role', role);
    const response = await fetch(url, { method, headers: { Cookie: cookie }, body: body instanceof FormData ? body : body && JSON.stringify(body) });
    const isJson = response.headers.get('content-type')?.includes('json');
    return { status: response.status, ...(isJson ? await response.json() : { bytes: Buffer.from(await response.arrayBuffer()) }) };
  };
  return { db, dir, base, lesson, classId, teacher, stranger, student, as, asTeacher: as(teacher.cookie, 'teacher') };
}
const texts = ({ cards }) => cards.map(card => card.text);
function form(picture, fields = {}, type = 'image/png') {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  if (picture) data.append('picture', new Blob([picture], { type }), 'зонт.png');
  return data;
}
const png = color => sharp({ create: { width: 8, height: 8, channels: 3, background: color } }).png().toBuffer();

test('in an individual class the teacher and the student keep one stash together', async t => {
  const { asTeacher, as, student, stranger, lesson } = await fixture(t);
  const asStudent = as(await student());
  const added = await asTeacher('POST', '', { sessionId: lesson.id, cards: [{ text: ' umbrella ', note: 'зонт' }, { text: 'rain' }] });
  assert.equal(added.status, 201);
  assert.deepEqual([added.cards[0].text, added.cards[0].note, added.cards[0].lesson.id, added.cards[0].editable], ['umbrella', 'зонт', lesson.id, true]);
  await asStudent('POST', '', { cards: [{ text: 'wind', note: '' }] });
  assert.deepEqual(texts(await asTeacher('GET')), ['wind', 'rain', 'umbrella']);
  const [wind, rain] = (await asStudent('GET')).cards;
  assert.equal(wind.lesson, null);
  assert.equal((await asStudent('PATCH', `/${rain.id}`, { text: 'rain', note: 'дождь' })).card.note, 'дождь');
  assert.equal((await asTeacher('DELETE', `/${wind.id}`)).status, 200);
  assert.deepEqual(texts(await asStudent('GET')), ['rain', 'umbrella']);

  assert.equal((await as(stranger.cookie, 'teacher')('GET')).status, 403);
  assert.equal((await as('')('GET')).status, 403);
  assert.equal((await as(stranger.cookie, '')('GET')).status, 400);
  for (const body of [{}, { cards: [] }, { cards: [null] }, { cards: [{ text: ' ' }] }, { cards: [{ text: 'я'.repeat(1001) }] },
    { cards: [{ text: 'ok' }, { note: 'only a note' }] }, { cards: [{ text: 'a', picture: `${'a'.repeat(64)}.webp` }], sessionId: lesson.id }]) {
    assert.equal((await asStudent('POST', '', body)).status, 400, JSON.stringify(body).slice(0, 60));
  }
  assert.equal((await asStudent('POST', '', { cards: [{ text: 'ok' }], sessionId: randomUUID() })).status, 404);
  assert.equal((await asStudent('GET')).cards.length, 2);
});

test('in a group the cards of the teacher are for everybody, the cards of a student only for them and the teacher', async t => {
  const { asTeacher, as, student } = await fixture(t, { isGroup: true });
  assert.equal((await as(await student())('GET')).status, 403);
  const masha = as(await student('Маша')), petya = as(await student('Петя'));
  await asTeacher('POST', '', { cards: [{ text: 'common' }] });
  await masha('POST', '', { cards: [{ text: 'own' }] });
  assert.deepEqual(texts(await masha('GET')), ['own', 'common']);
  assert.deepEqual(texts(await petya('GET')), ['common']);
  const { cards: [own, common] } = await asTeacher('GET');
  assert.deepEqual([own.studentName, common.studentName], ['Маша', null]);
  assert.deepEqual((await masha('GET')).cards.map(card => card.editable), [true, false]);
  assert.equal((await masha('PATCH', `/${common.id}`, { text: 'changed' })).status, 403);
  assert.equal((await masha('DELETE', `/${common.id}`)).status, 403);
  assert.equal((await petya('DELETE', `/${own.id}`)).status, 404);
  assert.equal((await asTeacher('PATCH', `/${own.id}`, { text: 'corrected' })).card.studentName, 'Маша');
});

test('a picture comes from the board of the lesson or from the device and outlives the board', async t => {
  const { asTeacher, as, student, lesson, base, teacher, db, dir, classId, stranger } = await fixture(t);
  const asStudent = as(await student());
  const upload = await fetch(`${base}/api/sessions/${lesson.id}/board/images?role=teacher`,
    { method: 'POST', headers: { Cookie: teacher.cookie, 'Content-Type': 'image/png' }, body: await png('#3366cc') });
  const { asset } = await upload.json();
  assert.equal((await asTeacher('POST', '', { cards: [{ picture: asset }] })).status, 400);
  assert.equal((await asTeacher('GET', `/pictures/${asset}`)).status, 404);
  const { cards: [card] } = await asTeacher('POST', '', { sessionId: lesson.id, cards: [{ picture: asset }] });
  assert.deepEqual([card.text, card.picture], ['', asset]);

  const orange = await png('#cc6633');
  const uploaded = await asStudent('POST', `/pictures?session=${lesson.id}`, form(orange, { text: ' orange ', note: 'апельсин' }));
  assert.equal(uploaded.status, 201);
  assert.deepEqual([uploaded.card.lesson.id, uploaded.card.text, uploaded.card.note], [lesson.id, 'orange', 'апельсин']);
  assert.equal((await asStudent('PATCH', `/${uploaded.card.id}`, { text: 'tangerine', note: '' })).card.picture, uploaded.card.picture);
  const refused = [[form(Buffer.from('not a picture')), 415], [form(orange, {}, 'image/gif'), 415], [form(null, { text: 'a' }), 415],
    [form(null, { picture: 'words' }), 415], [form(orange, { text: 'я'.repeat(1001) }), 400], [{ picture: 'json' }, 400],
    [form(Buffer.concat([orange, Buffer.alloc(6 * 1024 * 1024)])), 413]];
  for (const [body, status] of refused) assert.equal((await asStudent('POST', '/pictures', body)).status, status);
  // Nothing is left of a refused card.
  assert.equal((await asStudent('GET')).cards.length, 2);

  db.exec('DELETE FROM board_assets');
  const media = path.join(dir, 'media');
  assert.equal(sweepUnusedMedia(media, db), 0);
  assert.ok((await asStudent('GET', `/pictures/${asset}`)).bytes.length > 0);
  assert.equal((await as(stranger.cookie, 'teacher')('GET', `/pictures/${asset}`)).status, 403);
  deleteClass(classId, teacher.id, db);
  assert.equal(sweepUnusedMedia(media, db), 2);
});
