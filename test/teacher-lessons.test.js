'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createSession } = require('../lib/session-store.js');
const { createClassSession, listClassHistory, listClasses } = require('../lib/class-store.js');
const { editBlock, setPicture } = require('../lib/lesson-content-edits.js');
const { mediaPath, saveMedia, sweepUnusedMedia } = require('../lib/media-store.js');
const {
  MAX_LESSONS, deleteTeacherLesson, duplicateTeacherLesson, editTeacherLesson, filesPrefix, findTeacherLesson, listTeacherLessons,
  readTeacherLessonNotes, renameTeacherLesson, saveTeacherLessonNotes, takeLibraryLesson,
} = require('../lib/teacher-lesson-store.js');
const { addLibraryLesson } = require('./helpers/library.js');
const { startServer } = require('./helpers/server.js');

// A real 1×1 PNG: uploaded pictures are decoded and stored as WebP.
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC', 'base64');
const fileName = letter => `${letter.repeat(64)}.webp`;
const NOTES = text => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

const card = (id, text) => ({ type: 'markdownCard', id, title: 'Rules', icon: 'bulb', accentColor: '#6545F5', studentVisibility: 'always', text });
const word = (id, imageSrc) => ({ id, word: id, imagePrompt: `A picture of ${id}`, imageSrc });
const lessonContent = () => ({
  meta: { title: 'My Superhero', level: 'A1' },
  notes: NOTES('Из библиотеки'),
  stages: [{ id: 'warm-up', title: 'Warm Up', content: [
    card('rules', 'Be brave.'),
    { type: 'matchWords', id: 'words', items: [word('cat', `/api/library/superhero/assets/${fileName('a')}`), word('dog', `/api/library/superhero/assets/${fileName('b')}`)] },
    { type: 'videoPlayer', id: 'video', title: 'Watch', questions: [] },
  ] }],
});

function fixture(t, databasePath = ':memory:') {
  const db = openDatabase(databasePath);
  t.after(() => db.close());
  const user = name => createUser({ email: `${name}@test.local`, displayName: name, role: 'teacher', passwordHash: 'unused' }, db);
  addLibraryLesson(db, lessonContent());
  db.prepare("UPDATE library_lessons SET grammar_point = 'have-got', topic = 'Герои', cover = ?").run(`/api/library/superhero/assets/${fileName('c')}`);
  for (const letter of ['a', 'b', 'c']) db.prepare("INSERT INTO library_assets VALUES ('superhero', ?)").run(fileName(letter));
  return { db, teacher: user('teacher'), stranger: user('stranger') };
}

const filesOf = (id, db) => db.prepare('SELECT file_name FROM teacher_lesson_assets WHERE lesson_id = ? ORDER BY file_name').all(id).map(row => row.file_name);
const block = (lesson, index) => lesson.content.stages[0].content[index];
const notFound = error => error.statusCode === 404;

test('a library lesson is taken once, with its own addresses of the same files', t => {
  const { db, teacher, stranger } = fixture(t);
  const { lesson, created } = takeLibraryLesson('superhero', teacher.id, db);
  assert.equal(created, true);
  assert.equal(lesson.title, 'My Superhero');
  assert.equal(lesson.topic, 'Герои');
  assert.deepEqual(lesson.skills, ['Vocabulary']);
  assert.equal(lesson.source_lesson_id, 'superhero');
  assert.equal(lesson.cover, `${filesPrefix(lesson.id)}${fileName('c')}`);
  assert.equal(block(lesson, 1).items[0].imageSrc, `${filesPrefix(lesson.id)}${fileName('a')}`);
  assert.equal(JSON.stringify(lesson).includes('/api/library/'), false);
  assert.deepEqual(filesOf(lesson.id, db), [fileName('a'), fileName('b'), fileName('c')]);

  const again = takeLibraryLesson('superhero', teacher.id, db);
  assert.equal(again.created, false);
  assert.equal(again.lesson.id, lesson.id);
  assert.notEqual(takeLibraryLesson('superhero', stranger.id, db).lesson.id, lesson.id);
  assert.equal(listTeacherLessons(teacher.id, db).length, 1);
  assert.equal('content' in listTeacherLessons(teacher.id, db)[0], false);

  db.exec('UPDATE library_lessons SET is_published = 0');
  assert.equal(takeLibraryLesson('superhero', teacher.id, db).lesson.id, lesson.id, 'the copy outlives the publication');
  deleteTeacherLesson(lesson.id, teacher.id, db);
  assert.throws(() => takeLibraryLesson('superhero', teacher.id, db), notFound);
});

test('editing a lesson changes neither the library nor other copies and keeps the list of its files', t => {
  const { db, teacher } = fixture(t);
  const { lesson } = takeLibraryLesson('superhero', teacher.id, db);
  const copy = duplicateTeacherLesson(lesson.id, teacher.id, db);
  assert.equal(copy.title, 'My Superhero (копия)');
  assert.equal(copy.content.meta.title, copy.title);
  assert.equal(copy.source_lesson_id, 'superhero');

  editTeacherLesson(lesson.id, teacher.id, content => editBlock(content, { type: 'markdownCard', componentId: 'rules', changes: { title: 'Rules', text: 'Be kind.' } }), db);
  const src = `${filesPrefix(lesson.id)}${fileName('d')}`;
  const { lesson: edited, result } = editTeacherLesson(lesson.id, teacher.id,
    content => setPicture(content, { type: 'matchWords', componentId: 'words', itemId: 'cat' }, src), db, src);
  assert.equal(block(edited, 0).text, 'Be kind.');
  assert.equal(block(edited, 1).items[0].imageSrc, src);
  assert.deepEqual(result, [`${filesPrefix(lesson.id)}${fileName('a')}`]);
  assert.deepEqual(filesOf(lesson.id, db), [fileName('b'), fileName('c'), fileName('d')]);
  assert.equal(block(findTeacherLesson(copy.id, teacher.id, db), 0).text, 'Be brave.');
  assert.deepEqual(filesOf(copy.id, db), [fileName('a'), fileName('b'), fileName('c')]);
  assert.match(db.prepare('SELECT content_json FROM library_lessons').get().content_json, /Be brave/);

  // A refused change leaves the lesson as it was.
  const { updated_at: before } = findTeacherLesson(lesson.id, teacher.id, db);
  assert.throws(() => editTeacherLesson(lesson.id, teacher.id, content => editBlock(content, { type: 'markdownCard', componentId: 'missing', changes: {} }), db), notFound);
  assert.equal(findTeacherLesson(lesson.id, teacher.id, db).updated_at, before);

  assert.equal(renameTeacherLesson(lesson.id, teacher.id, '  Супергерои для Ани ', db).content.meta.title, 'Супергерои для Ани');
  for (const title of ['', '  ', 'x'.repeat(121), null]) assert.throws(() => renameTeacherLesson(lesson.id, teacher.id, title, db), /название урока/);
  const long = renameTeacherLesson(lesson.id, teacher.id, 'x'.repeat(120), db);
  assert.equal(duplicateTeacherLesson(long.id, teacher.id, db).title.length, 120);
});

test('the address of a file in a text gives no access to the file and does not break the lesson', t => {
  const { db, teacher } = fixture(t);
  const { lesson } = takeLibraryLesson('superhero', teacher.id, db);
  const write = text => editTeacherLesson(lesson.id, teacher.id,
    content => editBlock(content, { type: 'markdownCard', componentId: 'rules', changes: { title: 'Rules', text } }), db);
  const files = filesOf(lesson.id, db);
  for (const address of [`${filesPrefix(lesson.id)}${fileName('e')}`, `/api/library/another/assets/${fileName('e')}`]) {
    write(address);
    assert.deepEqual(filesOf(lesson.id, db), files);
    assert.equal(block(duplicateTeacherLesson(lesson.id, teacher.id, db), 0).text, address);
    assert.equal(block(createClassSession(sessionInput({ teacherLessonId: lesson.id }), teacher.id, db), 0).text, address);
  }
  // Nor can a picture show a file that was not uploaded to this lesson.
  assert.throws(() => editTeacherLesson(lesson.id, teacher.id, content => {
    block({ content }, 1).items[0].imageSrc = `${filesPrefix(lesson.id)}${fileName('e')}`;
  }, db), error => error.statusCode === 409);
  assert.deepEqual(filesOf(lesson.id, db), files);
});

test('notes of two tabs do not overwrite each other', t => {
  const { db, teacher } = fixture(t);
  const { lesson } = takeLibraryLesson('superhero', teacher.id, db);
  const notes = readTeacherLessonNotes(lesson.id, teacher.id, db);
  assert.deepEqual(notes, { content: NOTES('Из библиотеки'), version: 0, editable: true });
  assert.equal(saveTeacherLessonNotes(lesson.id, teacher.id, { version: 0, content: NOTES('Моё') }, db).version, 1);
  assert.throws(() => saveTeacherLessonNotes(lesson.id, teacher.id, { version: 0, content: NOTES('Другая вкладка') }, db), error => error.statusCode === 409);
  assert.throws(() => saveTeacherLessonNotes(lesson.id, teacher.id, { version: 1, content: { type: 'script' } }, db), error => error.statusCode === 400);
  assert.deepEqual(readTeacherLessonNotes(lesson.id, teacher.id, db).content, NOTES('Моё'));
});

test('another teacher can do nothing with a lesson', t => {
  const { db, teacher, stranger } = fixture(t);
  const { lesson } = takeLibraryLesson('superhero', teacher.id, db);
  assert.equal(findTeacherLesson(lesson.id, stranger.id, db), null);
  assert.deepEqual(listTeacherLessons(stranger.id, db), []);
  for (const attempt of [
    () => duplicateTeacherLesson(lesson.id, stranger.id, db),
    () => editTeacherLesson(lesson.id, stranger.id, () => {}, db),
    () => renameTeacherLesson(lesson.id, stranger.id, 'Чужой', db),
    () => readTeacherLessonNotes(lesson.id, stranger.id, db),
    () => saveTeacherLessonNotes(lesson.id, stranger.id, { version: 0, content: NOTES('Чужое') }, db),
    () => deleteTeacherLesson(lesson.id, stranger.id, db),
  ]) assert.throws(attempt, notFound);
  assert.throws(() => createClassSession(sessionInput({ teacherLessonId: lesson.id }), stranger.id, db), error => error.statusCode === 409);
});

test('the number of lessons is limited', t => {
  const { db, teacher } = fixture(t);
  const { lesson } = takeLibraryLesson('superhero', teacher.id, db);
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${MAX_LESSONS - 1})
    INSERT INTO teacher_lessons SELECT 'lesson-' || i, owner_id, source_lesson_id, source_revision, title, age, level, grammar_point, topic, season,
      description, skills_json, duration, cover, content_json, 0, created_at, updated_at FROM teacher_lessons, n`);
  assert.throws(() => duplicateTeacherLesson(lesson.id, teacher.id, db), error => error.statusCode === 409 && /до 300 уроков/.test(error.message));
});

function sessionInput(fields) {
  return { className: 'Аня', level: 'A1', age: '9-11', requestKey: crypto.randomUUID(), scheduledAt: '2099-01-01T10:00:00.000Z', timeZone: 'UTC', ...fields };
}

test('a session is made from the latest own lesson, keeps it and counts for the program', t => {
  const { db, teacher } = fixture(t);
  const { lesson } = takeLibraryLesson('superhero', teacher.id, db);
  const rename = text => editTeacherLesson(lesson.id, teacher.id, content => editBlock(content, { type: 'markdownCard', componentId: 'rules', changes: { title: 'Rules', text } }), db);
  rename('Мой текст');
  db.prepare("UPDATE library_lessons SET grammar_point = 'to-be'").run();
  const input = sessionInput({ teacherLessonId: lesson.id });
  const session = createClassSession(input, teacher.id, db);
  assert.equal(createClassSession(input, teacher.id, db).id, session.id, 'a repeated request returns the same session');
  assert.equal(block(session, 0).text, 'Мой текст');
  assert.equal(block(session, 1).items[0].imageSrc, `/api/sessions/${session.id}/assets/${fileName('a')}`);
  assert.equal(session.cover, `/api/sessions/${session.id}/assets/${fileName('c')}`);
  assert.equal(findTeacherLesson(lesson.id, teacher.id, db).next_session_at, '2099-01-01T10:00:00.000Z');

  const [history] = listClassHistory(session.class_id, teacher.id, db);
  assert.equal(history.library_lesson_id, 'superhero');
  assert.equal(history.teacher_lesson_id, lesson.id);
  assert.equal(history.grammar_title, 'have got / has got', 'the grammar of the own lesson, as on its card');
  assert.equal(listClasses(teacher.id, db)[0].planned_count, 1);

  rename('Поздняя правка');
  deleteTeacherLesson(lesson.id, teacher.id, db);
  const saved = db.prepare('SELECT content_json, library_lesson_id, teacher_lesson_id FROM class_sessions').get();
  assert.match(saved.content_json, /Мой текст/);
  assert.deepEqual([saved.library_lesson_id, saved.teacher_lesson_id], ['superhero', null]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM class_assets').get().n, 3);

  assert.throws(() => createClassSession(sessionInput({ teacherLessonId: lesson.id }), teacher.id, db), /больше нет в ваших материалах/);
  assert.throws(() => createClassSession(sessionInput({ teacherLessonId: 5 }), teacher.id, db), error => error.statusCode === 400);
  assert.throws(() => createClassSession(sessionInput({ lessonId: 'superhero', expectedRevision: 7 }), teacher.id, db), /обновлён/);
});

test('the sweep keeps the files of own lessons', async t => {
  const { db, teacher } = fixture(t);
  const media = fs.mkdtempSync(path.join(os.tmpdir(), 'teacher-lessons-'));
  t.after(() => fs.rmSync(media, { recursive: true, force: true }));
  const { lesson } = takeLibraryLesson('superhero', teacher.id, db);
  const [used, unused] = [await saveMedia(media, Buffer.from('used'), 'webp'), await saveMedia(media, Buffer.from('unused'), 'webp')];
  const src = `${filesPrefix(lesson.id)}${used}`;
  editTeacherLesson(lesson.id, teacher.id, content => setPicture(content, { type: 'matchWords', componentId: 'words', itemId: 'cat' }, src), db, src);
  assert.equal(sweepUnusedMedia(media, db), 1);
  assert.equal(fs.existsSync(mediaPath(media, used)), true);
  assert.equal(fs.existsSync(mediaPath(media, unused)), false);
});

test('the server gives a teacher their own lessons and nobody else', { timeout: 20000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'teacher-lessons-server-'));
  const databasePath = path.join(directory, 'app.sqlite');
  const { db, teacher, stranger } = fixture(t, databasePath);
  const base = await startServer(t, path.join(directory, 'drafts'), databasePath);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const cookies = new Map([teacher, stranger].map(user => [user, `teach_session=${createSession(user.id, db).token}`]));
  const as = (user, method, address, body, headers = {}) => fetch(`${base}/api/teacher-lessons${address}`, {
    method,
    headers: { ...(user ? { Cookie: cookies.get(user) } : {}), ...(body && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body && !Buffer.isBuffer(body) ? JSON.stringify(body) : body,
  });

  const page = (user, address) => fetch(base + address, { redirect: 'manual', headers: user ? { Cookie: cookies.get(user) } : {} });
  const guest = await page(null, '/my-lessons');
  assert.deepEqual([guest.status, guest.headers.get('location')], [302, '/login?next=%2Fmy-lessons']);
  assert.match(await (await page(teacher, '/my-lessons')).text(), /id="my-lessons-grid"/);

  assert.equal((await as(null, 'GET', '')).status, 401);
  assert.equal((await as(null, 'POST', '', { libraryLessonId: 'superhero' })).status, 401);
  assert.equal((await as(teacher, 'POST', '', {})).status, 400);
  assert.equal((await as(teacher, 'POST', '', { libraryLessonId: 'missing' })).status, 404);
  const taken = await as(teacher, 'POST', '', { libraryLessonId: 'superhero' });
  assert.equal(taken.status, 201);
  const { lesson } = await taken.json();
  assert.equal((await as(teacher, 'POST', '', { libraryLessonId: 'superhero' })).status, 200);
  assert.equal((await (await as(teacher, 'GET', '')).json()).lessons.length, 1);
  assert.equal((await (await as(teacher, 'PATCH', `/${lesson.id}`, { title: 'Новое имя' })).json()).lesson.title, 'Новое имя');

  for (const address of [`/my-lessons/${lesson.id}`, `/my-lessons/${lesson.id}/edit`]) {
    assert.equal((await page(null, address)).status, 302);
    const html = await (await page(teacher, address)).text();
    assert.match(html, /id="lesson-content"[\s\S]*my-lesson-editor\.js[\s\S]*id="class-modal"/);
  }

  const form = { title: 'Правила', text: 'Будь смелым.' };
  const saved = await as(teacher, 'PATCH', `/${lesson.id}/components/markdownCard/rules`, form);
  assert.equal(saved.status, 200);
  assert.equal(block((await saved.json()).lesson, 0).text, 'Будь смелым.');
  assert.equal((await as(teacher, 'PUT', `/${lesson.id}/notes`, { version: 0, content: NOTES('План') })).status, 200);
  assert.deepEqual((await (await as(teacher, 'GET', `/${lesson.id}/notes`)).json()).content, NOTES('План'));

  const picture = `/${lesson.id}/match-words/words/items/cat/image`;
  const png = { 'Content-Type': 'image/png' };
  const uploaded = await as(teacher, 'PUT', picture, TINY_PNG, png);
  assert.equal(uploaded.status, 200);
  const src = block((await uploaded.json()).lesson, 1).items[0].imageSrc;
  assert.match(src, new RegExp(`^/api/teacher-lessons/${lesson.id}/assets/[a-f0-9]{64}\\.webp$`));
  const file = user => fetch(base + src, { headers: { Cookie: cookies.get(user) } });
  const own = await file(teacher);
  assert.equal(own.status, 200);
  assert.equal(own.headers.get('content-type'), 'image/webp');
  assert.equal((await file(stranger)).status, 404);
  assert.equal((await fetch(base + src)).status, 401);
  assert.deepEqual(fs.readdirSync(path.join(directory, 'media')).filter(name => name.endsWith('.tmp')), []);
  assert.equal((await as(teacher, 'PUT', picture, Buffer.from('not a picture'), png)).status, 415);
  // The video of a lesson stays as it is; only its questions change.
  assert.equal((await as(teacher, 'DELETE', `/${lesson.id}/video-player/video/video`)).status, 405);

  const refused = [
    ['GET', `/${lesson.id}`], ['PATCH', `/${lesson.id}`, { title: 'Чужое' }], ['DELETE', `/${lesson.id}`],
    ['POST', '', { copyOf: lesson.id }], ['GET', `/${lesson.id}/notes`], ['PUT', `/${lesson.id}/notes`, { version: 1, content: NOTES('Чужое') }],
    ['PATCH', `/${lesson.id}/components/markdownCard/rules`, form],
  ];
  for (const [method, address, body] of refused) assert.equal((await as(stranger, method, address, body)).status, 404, `${method} ${address}`);
  assert.equal((await as(stranger, 'PUT', picture, TINY_PNG, png)).status, 404);
  assert.equal((await as(teacher, 'PATCH', `/${lesson.id}/components/markdownCard/rules`, form, { Origin: 'https://evil.example' })).status, 403);

  assert.equal((await as(teacher, 'POST', '', { copyOf: lesson.id })).status, 201);
  assert.equal((await as(teacher, 'DELETE', `/${lesson.id}`)).status, 200);
  assert.equal((await as(teacher, 'GET', `/${lesson.id}`)).status, 404);
});
