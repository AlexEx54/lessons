'use strict';

const crypto = require('node:crypto');
const { immediateTransaction } = require('./db.js');
const { STAGE_IDS_COLUMN, presentCard } = require('./lesson-card.js');
const { copyLesson, usedFiles } = require('./lesson-copy.js');
const { EMPTY_NOTES, validateNotes } = require('./lesson-notes-schema.js');
const { findLibraryLesson, libraryLessonFiles } = require('./library-store.js');

const MAX_TITLE_LENGTH = 120;
// Far above what a teacher needs; keeps a script from filling the disk.
const MAX_LESSONS = 300;
const COPY_SUFFIX = ' (копия)';
const CARD_COLUMNS = `id, source_lesson_id, source_revision, title, age, level, grammar_point, topic, season, description,
  skills_json, duration, cover, created_at, updated_at, ${STAGE_IDS_COLUMN},
  (SELECT MIN(s.scheduled_at) FROM class_sessions s WHERE s.teacher_lesson_id = teacher_lessons.id
    AND s.status = 'upcoming' AND s.scheduled_at > :now) AS next_session_at`;

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

const filesPrefix = id => `/api/teacher-lessons/${id}/assets/`;

function teacherLessonFiles(id, database) {
  const find = database.prepare('SELECT 1 FROM teacher_lesson_assets WHERE lesson_id = ? AND file_name = ?');
  return { prefix: filesPrefix(id), has: name => Boolean(find.get(id, name)) };
}

function listTeacherLessons(ownerId, database) {
  return database.prepare(`SELECT ${CARD_COLUMNS} FROM teacher_lessons WHERE owner_id = :ownerId ORDER BY updated_at DESC, id`)
    .all({ ownerId, now: new Date().toISOString() }).map(presentCard);
}

function findTeacherLesson(id, ownerId, database) {
  const row = database.prepare(`SELECT ${CARD_COLUMNS}, content_json FROM teacher_lessons WHERE id = :id AND owner_id = :ownerId`)
    .get({ id, ownerId, now: new Date().toISOString() });
  if (!row) return null;
  const { content_json, ...card } = row;
  return { ...presentCard(card), content: JSON.parse(content_json) };
}

function requireTeacherLesson(id, ownerId, database) {
  return findTeacherLesson(id, ownerId, database) ?? fail('Урок не найден в ваших материалах.', 404);
}

function saveFileList(id, files, database) {
  database.prepare('DELETE FROM teacher_lesson_assets WHERE lesson_id = ?').run(id);
  const insert = database.prepare('INSERT INTO teacher_lesson_assets (lesson_id, file_name) VALUES (?, ?)');
  for (const name of files) insert.run(id, name);
}

// Adds a lesson to the teacher's own; `lesson.files` are the names of the files it uses. Runs inside a transaction.
function addTeacherLesson(id, lesson, { ownerId, sourceLessonId = null, sourceRevision = 0 }, database) {
  const now = new Date().toISOString();
  database.prepare(`INSERT INTO teacher_lessons (id, owner_id, source_lesson_id, source_revision, title, age, level, grammar_point,
    topic, season, description, skills_json, duration, cover, content_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, ownerId, sourceLessonId, sourceRevision, lesson.title, lesson.age, lesson.level, lesson.grammarPoint,
      lesson.topic, lesson.season, lesson.description, JSON.stringify(lesson.skills), lesson.duration, lesson.cover,
      JSON.stringify(lesson.content), now, now);
  saveFileList(id, lesson.files, database);
  return requireTeacherLesson(id, ownerId, database);
}

// Adds a copy of the lesson to the teacher's own; `files` says where its files are. Runs inside a transaction.
function insertCopy(lesson, files, { title, ...source }, database) {
  const { count } = database.prepare('SELECT COUNT(*) AS count FROM teacher_lessons WHERE owner_id = ?').get(source.ownerId);
  if (count >= MAX_LESSONS) fail(`В материалах может быть до ${MAX_LESSONS} уроков. Удалите ненужные.`, 409);
  const id = crypto.randomUUID();
  const copy = copyLesson(lesson, files, filesPrefix(id));
  copy.content.meta = { ...copy.content.meta, title };
  return addTeacherLesson(id, { ...lesson, grammarPoint: lesson.grammar_point, ...copy, title }, source, database);
}

// A library lesson is taken once: a repeated request returns the copy the teacher has.
// More copies are made with duplicateTeacherLesson.
function takeLibraryLesson(libraryLessonId, ownerId, database) {
  return immediateTransaction(database, () => {
    const taken = database.prepare('SELECT id FROM teacher_lessons WHERE owner_id = ? AND source_lesson_id = ? ORDER BY updated_at DESC')
      .get(ownerId, libraryLessonId);
    if (taken) return { lesson: requireTeacherLesson(taken.id, ownerId, database), created: false };
    const lesson = findLibraryLesson(libraryLessonId, database) ?? fail('Урок больше недоступен в библиотеке.', 404);
    return {
      lesson: insertCopy(lesson, libraryLessonFiles(lesson.id, database),
        { ownerId, title: lesson.title, sourceLessonId: lesson.id, sourceRevision: lesson.revision }, database),
      created: true,
    };
  });
}

function duplicateTeacherLesson(id, ownerId, database) {
  return immediateTransaction(database, () => {
    const lesson = requireTeacherLesson(id, ownerId, database);
    const title = `${lesson.title.slice(0, MAX_TITLE_LENGTH - COPY_SUFFIX.length)}${COPY_SUFFIX}`;
    return insertCopy(lesson, teacherLessonFiles(id, database),
      { ownerId, title, sourceLessonId: lesson.source_lesson_id, sourceRevision: lesson.source_revision }, database);
  });
}

// Applies a change to the content and saves it together with the list of files the lesson uses now. The list also
// says which files the teacher may open, so only `uploaded`, the address of a file just saved, may add to it.
// Sessions that are already planned keep their own copy of the lesson.
function editTeacherLesson(id, ownerId, change, database, uploaded = null) {
  return immediateTransaction(database, () => {
    const { content, cover } = requireTeacherLesson(id, ownerId, database);
    const result = change(content);
    database.prepare('UPDATE teacher_lessons SET content_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(content), new Date().toISOString(), id);
    const { prefix, has } = teacherLessonFiles(id, database);
    const files = usedFiles({ content, cover }, { prefix, has: name => has(name) || uploaded === `${prefix}${name}` });
    saveFileList(id, files, database);
    return { lesson: requireTeacherLesson(id, ownerId, database), result };
  });
}

function renameTeacherLesson(id, ownerId, value, database) {
  const title = typeof value === 'string' ? value.trim() : '';
  if (!title || title.length > MAX_TITLE_LENGTH) fail(`Введите название урока (до ${MAX_TITLE_LENGTH} символов).`);
  return immediateTransaction(database, () => {
    const { content } = requireTeacherLesson(id, ownerId, database);
    content.meta = { ...content.meta, title };
    database.prepare('UPDATE teacher_lessons SET title = ?, content_json = ?, updated_at = ? WHERE id = ?')
      .run(title, JSON.stringify(content), new Date().toISOString(), id);
    return requireTeacherLesson(id, ownerId, database);
  });
}

function deleteTeacherLesson(id, ownerId, database) {
  const { changes } = database.prepare('DELETE FROM teacher_lessons WHERE id = ? AND owner_id = ?').run(id, ownerId);
  if (!changes) fail('Урок не найден в ваших материалах.', 404);
}

// The notes are a part of the content; their version tells apart the edits of two open tabs.
function readTeacherLessonNotes(id, ownerId, database) {
  const { content } = requireTeacherLesson(id, ownerId, database);
  const { notes_version: version } = database.prepare('SELECT notes_version FROM teacher_lessons WHERE id = ?').get(id);
  return { content: content.notes ?? EMPTY_NOTES, version, editable: true };
}

function saveTeacherLessonNotes(id, ownerId, input, database) {
  const notes = validateNotes(input?.content);
  if (!Number.isSafeInteger(input.version)) fail('Не указана версия заметок.');
  return immediateTransaction(database, () => {
    const { content } = requireTeacherLesson(id, ownerId, database);
    content.notes = notes;
    const { changes } = database.prepare(`UPDATE teacher_lessons SET content_json = ?, notes_version = notes_version + 1, updated_at = ?
      WHERE id = ? AND notes_version = ?`).run(JSON.stringify(content), new Date().toISOString(), id, input.version);
    if (!changes) fail('Заметки изменены в другой вкладке. Скопируйте свой текст и перезагрузите страницу.', 409);
    return readTeacherLessonNotes(id, ownerId, database);
  });
}

function hasTeacherLessonFile(id, name, ownerId, database) {
  return Boolean(database.prepare(`SELECT 1 FROM teacher_lesson_assets a JOIN teacher_lessons l ON l.id = a.lesson_id
    WHERE a.lesson_id = ? AND a.file_name = ? AND l.owner_id = ?`).get(id, name, ownerId));
}

module.exports = {
  MAX_LESSONS,
  addTeacherLesson,
  deleteTeacherLesson,
  duplicateTeacherLesson,
  editTeacherLesson,
  filesPrefix,
  findTeacherLesson,
  hasTeacherLessonFile,
  listTeacherLessons,
  readTeacherLessonNotes,
  renameTeacherLesson,
  requireTeacherLesson,
  saveTeacherLessonNotes,
  takeLibraryLesson,
  teacherLessonFiles,
};
