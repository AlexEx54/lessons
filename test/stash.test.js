'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const sharp = require('sharp');
const Rules = require('../assets/stash-rules.js');
const { applyMigrations, openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createSession } = require('../lib/session-store.js');
const { createClassSession, deleteClass } = require('../lib/class-store.js');
const { sweepUnusedMedia } = require('../lib/media-store.js');
const { addLibraryLesson } = require('./helpers/library.js');
const { syntheticLesson } = require('./helpers/synthetic-lessons.js');
const { insertOldUser, migratedBefore } = require('./helpers/migrations.js');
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

const today = () => new Date().toISOString().slice(0, 10);
const open = asTeacher => asTeacher('PATCH', '', { locked: false });
// The cards look as if they were added so many days ago.
const age = (db, days) => db.prepare('UPDATE class_stash SET created_at = ?').run(new Date(Date.now() - days * 86400000).toISOString());

test('the stash is locked for the students until the teacher opens it', async t => {
  const { asTeacher, as, student, dir } = await fixture(t);
  const asStudent = as(await student());
  await asTeacher('POST', '', { cards: [{ text: 'rain' }] });
  const { isGroup, locked, canAdd, cards: [rain], learners } = await asStudent('GET');
  assert.deepEqual([isGroup, locked, canAdd, rain.editable, learners, rain.mistakes], [false, true, false, false, undefined, undefined]);
  assert.equal((await asStudent('POST', '', { cards: [{ text: 'wind' }] })).status, 403);
  assert.equal((await asStudent('POST', '/pictures', form(await png('#3366cc')))).status, 403);
  assert.equal(fs.existsSync(path.join(dir, 'media')), false, 'a refused picture leaves no file');
  assert.equal((await asStudent('PATCH', '', { locked: false })).status, 403);
  assert.equal((await asTeacher('PATCH', '', { locked: 'no' })).status, 400);

  assert.deepEqual((await open(asTeacher)).locked, false);
  assert.equal((await asStudent('GET')).canAdd, true);
  assert.equal((await asStudent('POST', '', { cards: [{ text: 'wind' }] })).added, 1);
  const own = (await asStudent('GET')).cards.find(card => card.text === 'wind');
  assert.equal(own.editable, true);
  assert.equal((await asStudent('PATCH', `/${own.id}`, { text: 'wind', note: 'ветер' })).status, 200);
  // The words of the teacher stay the teacher's.
  assert.equal((await asStudent('PATCH', `/${rain.id}`, { text: 'changed' })).status, 403);
  assert.equal((await asStudent('DELETE', '', { ids: [own.id, rain.id] })).status, 403);
  assert.equal((await asStudent('GET')).cards.length, 2);

  await asTeacher('PATCH', '', { locked: true });
  assert.equal((await asStudent('DELETE', '', { ids: [own.id] })).status, 403);
  assert.equal((await asStudent('PATCH', `/${own.id}`, { text: 'storm' })).status, 403);
});

test('in an individual class the teacher and the student keep one stash together', async t => {
  const { asTeacher, as, student, stranger, lesson, db } = await fixture(t);
  const asStudent = as(await student());
  await open(asTeacher);
  const added = await asTeacher('POST', '', { sessionId: lesson.id, cards: [{ text: ' umbrella ', note: 'зонт' }, { text: 'rain' }] });
  assert.deepEqual([added.status, added.added], [201, 2]);
  age(db, 1);
  await asStudent('POST', '', { cards: [{ text: 'wind', note: '' }] });
  // The newest first, a list saved at once in its own order.
  const { cards: [wind, umbrella, rain] } = await asTeacher('GET');
  assert.deepEqual([wind.text, wind.lesson, umbrella.text, umbrella.note, umbrella.lesson.id, rain.text], ['wind', null, 'umbrella', 'зонт', lesson.id, 'rain']);
  assert.equal((await asTeacher('DELETE', '', { ids: [wind.id, randomUUID()] })).deleted, 1);
  assert.deepEqual(texts(await asStudent('GET')), ['umbrella', 'rain']);

  assert.equal((await as(stranger.cookie, 'teacher')('GET')).status, 403);
  assert.equal((await as('')('GET')).status, 403);
  assert.equal((await as(stranger.cookie, '')('GET')).status, 400);
  for (const body of [{}, { cards: [] }, { cards: [null] }, { cards: [{ text: ' ' }] }, { cards: [{ text: 'я'.repeat(1001) }] }, { cards: Array(201).fill({ text: 'a' }) },
    { cards: [{ text: 'ok' }, { note: 'only a note' }] }, { cards: [{ text: 'a', picture: `${'a'.repeat(64)}.webp` }], sessionId: lesson.id }]) {
    assert.equal((await asStudent('POST', '', body)).status, 400, JSON.stringify(body).slice(0, 60));
  }
  assert.equal((await asStudent('POST', '', { cards: [{ text: 'ok' }], sessionId: randomUUID() })).status, 404);
  for (const body of [{}, { ids: [] }, { ids: [1] }]) assert.equal((await asTeacher('DELETE', '', body)).status, 400);
  assert.equal((await asStudent('GET')).cards.length, 2);
});

test('a word the stash has already is not added again, only completed', async t => {
  const { asTeacher } = await fixture(t);
  const save = async cards => { const { added, completed, known } = await asTeacher('POST', '', { cards }); return [added, completed, known]; };
  assert.deepEqual(await save([{ text: 'intruder', note: 'взломщик' }, { text: 'whole' }]), [2, 0, 0]);
  assert.deepEqual(await save([{ text: ' Intruder', note: 'другой перевод' }, { text: 'whole', note: 'целый' }, { text: 'messy' }, { text: 'messy' }]), [1, 1, 2]);
  assert.deepEqual((await asTeacher('GET')).cards.map(({ text, note }) => [text, note]), [['messy', ''], ['intruder', 'взломщик'], ['whole', 'целый']]);
});

test('in a group the cards of the teacher are for everybody, the cards of a student only for them and the teacher', async t => {
  const { asTeacher, as, student, db } = await fixture(t, { isGroup: true });
  assert.equal((await as(await student())('GET')).status, 403);
  const masha = as(await student('Маша')), petya = as(await student('Петя'));
  await open(asTeacher);
  await asTeacher('POST', '', { cards: [{ text: 'common' }] });
  age(db, 1);
  await masha('POST', '', { cards: [{ text: 'own' }] });
  assert.deepEqual(texts(await masha('GET')), ['own', 'common']);
  assert.deepEqual(texts(await petya('GET')), ['common']);
  const { isGroup, cards: [own, common] } = await asTeacher('GET');
  assert.deepEqual([isGroup, own.studentName, common.studentName], [true, 'Маша', null]);
  assert.deepEqual((await masha('GET')).cards.map(card => card.editable), [true, false]);
  assert.equal((await masha('PATCH', `/${common.id}`, { text: 'changed' })).status, 403);
  assert.equal((await masha('DELETE', '', { ids: [common.id] })).status, 403);
  assert.equal((await petya('DELETE', '', { ids: [own.id] })).deleted, 0);
  assert.equal((await petya('PATCH', `/${own.id}`, { text: 'changed' })).status, 404);
  assert.equal((await asTeacher('PATCH', `/${own.id}`, { text: 'corrected' })).status, 200);
  // What Masha keeps for herself does not stop the teacher from giving the word to everybody.
  assert.equal((await asTeacher('POST', '', { cards: [{ text: 'corrected' }] })).added, 1);
});

test('a remembered word comes back later each time, a forgotten one the next day', async t => {
  const { asTeacher, as, student, db } = await fixture(t);
  const asStudent = as(await student());
  await asTeacher('POST', '', { cards: [{ text: 'rain', note: 'дождь' }, { text: 'wind', note: 'ветер' }, { text: 'whole' }] });
  const read = async (ask = asStudent) => Object.fromEntries((await ask('GET')).cards.map(card => [card.text, card]));
  const answer = async (word, remembered, day = today()) => asStudent('POST', `/${(await read())[word].id}/answer`, { remembered, day });
  // The device of the student knows when the first day of a new word comes.
  assert.equal((await read()).rain.progress, null);
  assert.deepEqual((await answer('rain', true)).progress, { step: 1, dueOn: Rules.addDays(today(), 3) });
  // The same answer sent again changes nothing.
  assert.equal((await answer('rain', false)).progress.step, 1);
  assert.deepEqual((await answer('wind', false)).progress, { step: 0, dueOn: Rules.addDays(today(), 1) });
  assert.equal((await answer('whole', true)).progress.step, 0);
  assert.deepEqual([(await read()).rain.progress.step, (await read(asTeacher)).wind.mistakes], [1, 1]);
  assert.deepEqual((await asTeacher('GET')).learners, [{ name: null, learning: 2, learned: 0, lastReview: { day: today(), words: 2, forgotten: 1 } }]);

  db.prepare("UPDATE stash_progress SET step = 5, due_on = ? WHERE card_id = ?").run(today(), (await read()).rain.id);
  assert.deepEqual((await answer('rain', true)).progress, { step: 6, dueOn: null });
  assert.equal((await asTeacher('GET')).learners[0].learned, 1);

  const { id } = (await read()).wind;
  for (const body of [{}, { remembered: true }, { remembered: true, day: 'today' }, { remembered: true, day: '2099-01-01' }]) {
    assert.equal((await asStudent('POST', `/${id}/answer`, body)).status, 400);
  }
  assert.equal((await asTeacher('POST', `/${id}/answer`, { remembered: true, day: today() })).status, 403);
  assert.equal((await asStudent('PATCH', `/${id}`, { repeats: false })).status, 403);
  assert.equal((await asTeacher('PATCH', `/${id}`, { repeats: 0 })).status, 400);
  assert.equal((await asTeacher('PATCH', `/${id}`, { repeats: false })).status, 200);
  assert.deepEqual([(await read()).wind.repeats, (await asTeacher('GET')).learners[0].learning], [false, 0]);
});

test('another word on a learned card is learned from the beginning, another translation is not', async t => {
  const { asTeacher, as, student } = await fixture(t);
  const asStudent = as(await student());
  await asTeacher('POST', '', { cards: [{ text: 'rain', note: 'дождь' }] });
  const read = async () => (await asStudent('GET')).cards[0];
  const { id } = await read();
  await asStudent('POST', `/${id}/answer`, { remembered: true, day: today() });
  await asTeacher('PATCH', `/${id}`, { text: 'Rain', note: 'ливень' });
  assert.equal((await read()).progress.step, 1);
  await asTeacher('PATCH', `/${id}`, { text: 'shower', note: 'ливень' });
  assert.equal((await read()).progress, null);
});

test('every student of a group repeats the words at their own pace', async t => {
  const { asTeacher, as, student, db } = await fixture(t, { isGroup: true });
  const petya = as(await student('Петя')), masha = as(await student('Маша'));
  await asTeacher('POST', '', { cards: [{ text: 'rain', note: 'дождь' }] });
  age(db, 1);
  const [rain] = (await masha('GET')).cards;
  await masha('POST', `/${rain.id}/answer`, { remembered: true, day: today() });
  assert.deepEqual([(await masha('GET')).cards[0].progress.step, (await petya('GET')).cards[0].progress], [1, null]);
  await petya('POST', `/${rain.id}/answer`, { remembered: false, day: today() });
  const { cards: [card], learners } = await asTeacher('GET');
  assert.deepEqual([card.progress, card.mistakes], [undefined, 1]);
  assert.deepEqual(learners.map(({ name, lastReview }) => [name, lastReview.forgotten]), [['Маша', 0], ['Петя', 1]]);
});

test('the cards saved before the lock are the teacher\'s, a student of a group keeps their own', t => {
  const db = migratedBefore(t, '052');
  const now = '2026-12-26T10:00:00Z';
  const { id: owner } = insertOldUser(db, { email: 'old@test.local', displayName: 'Teacher', role: 'teacher' });
  db.prepare("INSERT INTO classes (id, owner_id, name, invite_token, is_group, created_at) VALUES ('class', ?, 'Class', 'token', 1, ?)").run(owner, now);
  db.prepare("INSERT INTO class_students (id, class_id, name, created_at) VALUES ('student', 'class', 'Маша', ?)").run(now);
  const add = db.prepare("INSERT INTO class_stash (id, class_id, student_id, text, note, created_at) VALUES (?, 'class', ?, ?, '', ?)");
  add.run('common', null, 'rain', now);
  add.run('own', 'student', 'wind', now);
  applyMigrations(db);
  assert.deepEqual(db.prepare('SELECT id, from_student, repeats FROM class_stash ORDER BY id').all().map(row => ({ ...row })),
    [{ id: 'common', from_student: 0, repeats: 1 }, { id: 'own', from_student: 1, repeats: 1 }]);
  assert.equal(db.prepare('SELECT stash_locked FROM classes').get().stash_locked, 1);
});

test('a picture comes from the board of the lesson or from the device and outlives the board', async t => {
  const { asTeacher, as, student, lesson, base, teacher, db, dir, classId, stranger } = await fixture(t);
  const asStudent = as(await student());
  await open(asTeacher);
  const upload = await fetch(`${base}/api/sessions/${lesson.id}/board/images?role=teacher`,
    { method: 'POST', headers: { Cookie: teacher.cookie, 'Content-Type': 'image/png' }, body: await png('#3366cc') });
  const { asset } = await upload.json();
  assert.equal((await asTeacher('POST', '', { cards: [{ picture: asset }] })).status, 400);
  assert.equal((await asTeacher('GET', `/pictures/${asset}`)).status, 404);
  assert.equal((await asTeacher('POST', '', { sessionId: lesson.id, cards: [{ picture: asset }] })).added, 1);
  const [card] = (await asTeacher('GET')).cards;
  assert.deepEqual([card.text, card.picture], ['', asset]);

  const orange = await png('#cc6633');
  const uploaded = await asStudent('POST', `/pictures?session=${lesson.id}`, form(orange, { text: ' orange ', note: 'апельсин' }));
  assert.equal(uploaded.status, 201);
  const orangeCard = async () => (await asStudent('GET')).cards.find(({ id }) => id !== card.id);
  const { id, picture, text, note, lesson: { id: lessonId } } = await orangeCard();
  assert.deepEqual([lessonId, text, note], [lesson.id, 'orange', 'апельсин']);
  await asStudent('PATCH', `/${id}`, { text: 'tangerine', note: '' });
  assert.equal((await orangeCard()).picture, picture);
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
