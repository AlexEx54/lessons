'use strict';
const crypto = require('node:crypto');
const { createInviteToken } = require('./invite-token.js');
const { copyLesson } = require('./lesson-copy.js');
const { findLibraryLesson, libraryLessonFiles, listLibraryLessons } = require('./library-store.js');
const { findTeacherLesson, teacherLessonFiles } = require('./teacher-lesson-store.js');
const { grammarTitle } = require('./lesson-program.js');
const { grammar: PROGRAM } = require('../assets/lesson-program.json');
const ClassPlan = require('../assets/class-plan.js');
const { LEVELS, ageLabel, isAgeGroup } = require('./learner-profile.js');
const SESSION_COLUMNS = `s.id, s.class_id, c.name AS class_name, c.invite_token, s.title, s.level, s.duration, s.cover,
  s.scheduled_at, s.time_zone, s.status, s.created_at, s.library_revision`;
const SESSIONS = 'class_sessions s JOIN classes c ON c.id = s.class_id';
function fail(message, statusCode = 400, code) {
  throw Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
}
function presentClass({ invite_token, is_group, ...row }) {
  return { ...row, age_label: ageLabel(row.age), isGroup: Boolean(is_group), invitePath: `/join/${invite_token}` };
}
function presentSession(row) {
  if (!row) return null;
  const { invite_token, content_json, ...result } = row;
  return { ...result, path: `/sessions/${row.id}`, sessionInvitePath: `/join/${invite_token}/${row.id}`, classInvitePath: `/join/${invite_token}`,
    ...(content_json ? { content: JSON.parse(content_json) } : {}) };
}
function className(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 80) fail('Введите название класса (до 80 символов).');
  return value.trim();
}
function learnerProfile({ level, age }) {
  if (!LEVELS.includes(level)) fail('Выберите уровень класса.');
  if (!isAgeGroup(age)) fail('Выберите возраст класса.');
  return { level, age };
}
// A session has been held once its time came and it was not cancelled.
const HELD = "s.status = 'upcoming' AND s.scheduled_at <= :now";
const AHEAD = "s.status = 'upcoming' AND s.scheduled_at > :now";
const CLASS_COLUMNS = 'c.id, c.name, c.invite_token, c.is_group, c.level, c.age, c.created_at';
// The sessions a class went through or has ahead; cancelled ones never happened, so they are left out.
const HISTORY = `SELECT s.id, s.class_id, s.title, s.level, s.scheduled_at, s.library_lesson_id, s.teacher_lesson_id, s.grammar_point, ${HELD} AS held
  FROM class_sessions s JOIN classes c ON c.id = s.class_id
  WHERE s.status = 'upcoming'`;
const historyRow = ({ held, ...row }) => ({ ...row, held: Boolean(held) });

// The next grammar point of each class, by the rules the library and the «Новое занятие» window use.
// A class without a level and age has none.
function nextPoints(classes, ownerId, db) {
  const known = classes.filter(item => item.level && item.age);
  if (!known.length) return new Map();
  const lessons = listLibraryLessons(db);
  const history = Map.groupBy(db.prepare(`${HISTORY} AND c.owner_id = :ownerId`).all({ ownerId, now: new Date().toISOString() }).map(historyRow),
    session => session.class_id);
  return new Map(known.map(item => {
    const { nextPoint } = ClassPlan.rank({ lessons, grammar: PROGRAM, profile: item, history: history.get(item.id) ?? [] });
    return [item.id, nextPoint && { key: nextPoint.key, title: nextPoint.title }];
  }));
}

// Classes the teacher planned for most recently come first.
function listClasses(ownerId, db) {
  const classes = db.prepare(`SELECT ${CLASS_COLUMNS}, COUNT(s.id) FILTER (WHERE ${HELD}) AS held_count,
    COUNT(s.id) FILTER (WHERE ${AHEAD}) AS planned_count, MIN(s.scheduled_at) FILTER (WHERE ${AHEAD}) AS next_session_at
    FROM classes c LEFT JOIN class_sessions s ON s.class_id = c.id
    WHERE c.owner_id = :ownerId GROUP BY c.id ORDER BY COALESCE(MAX(s.created_at), c.created_at) DESC, c.id`)
    .all({ ownerId, now: new Date().toISOString() }).map(presentClass);
  const points = nextPoints(classes, ownerId, db);
  return classes.map(item => ({ ...item, next_point: points.get(item.id) ?? null }));
}
function findClass(id, ownerId, db) {
  const row = db.prepare(`SELECT ${CLASS_COLUMNS} FROM classes c WHERE c.id = ? AND c.owner_id = ?`).get(id, ownerId);
  return row && presentClass(row);
}
// The name, level and age are edited together, as the class card shows them.
function updateClass(id, input, ownerId, db) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Некорректные данные класса.');
  const name = className(input.name);
  const { level, age } = learnerProfile(input);
  const { changes } = db.prepare('UPDATE classes SET name = ?, level = ?, age = ? WHERE id = ? AND owner_id = ?').run(name, level, age, id, ownerId);
  if (!changes) fail('Класс не найден.', 404);
  return listClasses(ownerId, db).find(item => item.id === id);
}
// The class goes with its students, permanent link and every session (media references, notes, chat, live state cascade).
// Returns the ids of the removed sessions, so their calls can be ended, or null when the class is not the owner's.
function deleteClass(id, ownerId, db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('SELECT 1 FROM classes WHERE id = ? AND owner_id = ?').get(id, ownerId)) { db.exec('ROLLBACK'); return null; }
    const sessionIds = db.prepare('SELECT id FROM class_sessions WHERE class_id = ?').all(id).map(row => row.id);
    db.prepare('DELETE FROM classes WHERE id = ?').run(id);
    db.exec('COMMIT');
    return sessionIds;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
// What the class went through, newest first.
function listClassHistory(classId, ownerId, db) {
  if (!db.prepare('SELECT 1 FROM classes WHERE id = ? AND owner_id = ?').get(classId, ownerId)) return null;
  return db.prepare(`${HISTORY} AND s.class_id = :classId ORDER BY s.scheduled_at DESC, s.id`)
    .all({ classId, now: new Date().toISOString() })
    .map(({ class_id, ...row }) => ({ ...historyRow(row), grammar_title: grammarTitle(row.grammar_point), path: `/sessions/${row.id}` }));
}
function findClassSession(id, ownerId, db) {
  return presentSession(db.prepare(`SELECT ${SESSION_COLUMNS}, s.content_json FROM ${SESSIONS} WHERE s.id = ? AND c.owner_id = ?`).get(id, ownerId));
}
function listClassSessions(ownerId, db) {
  return db.prepare(`SELECT ${SESSION_COLUMNS} FROM ${SESSIONS} WHERE c.owner_id = ? AND s.status = 'upcoming'
    ORDER BY s.scheduled_at DESC, s.id`).all(ownerId).map(presentSession);
}
function parseScheduledAt(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) fail('Укажите корректное время урока.');
  return new Date(value).toISOString();
}
function assertFuture(scheduledAt) {
  if (Date.parse(scheduledAt) <= Date.now()) fail('Выберите время в будущем.');
}
function hasClassSessionAsset(id, name, ownerId, db) {
  return Boolean(db.prepare(`SELECT 1 FROM class_assets a JOIN class_sessions s ON s.id = a.session_id JOIN classes c ON c.id = s.class_id
    WHERE a.session_id = ? AND a.file_name = ? AND c.owner_id = ?`).get(id, name, ownerId));
}
// A session goes either to an existing class or to a new one created in the same transaction.
function classTarget(input) {
  if (input.classId !== undefined) {
    if (typeof input.classId !== 'string' || !/^[a-f0-9-]{36}$/i.test(input.classId)) fail('Выберите класс.');
    return { classId: input.classId };
  }
  const name = className(input.className);
  if (input.isGroup !== undefined && typeof input.isGroup !== 'boolean') fail('Некорректный вид класса.');
  // A class becomes a group only when it is created; its level and age can change later.
  return { className: name, ...(input.isGroup ? { isGroup: true } : {}), ...learnerProfile(input) };
}
function insertClass({ className: name, isGroup, level, age }, ownerId, db) {
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO classes (id, owner_id, name, invite_token, is_group, level, age, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, ownerId, name, createInviteToken(name), isGroup ? 1 : 0, level, age, new Date().toISOString());
  return id;
}
// The lesson of a new session: one from the library or one of the teacher's own. A teacher changes only their
// own lessons and expects the latest text; a library lesson must be the version the teacher chose.
function lessonToSchedule({ lessonId, expectedRevision, teacherLessonId }, ownerId, db) {
  if (teacherLessonId !== undefined) {
    const lesson = findTeacherLesson(teacherLessonId, ownerId, db);
    if (!lesson) fail('Урока больше нет в ваших материалах. Выберите другой урок.', 409);
    return { lesson, files: teacherLessonFiles(lesson.id, db), libraryLessonId: lesson.source_lesson_id, libraryRevision: lesson.source_revision };
  }
  const lesson = findLibraryLesson(lessonId, db);
  if (!lesson) fail('Урок больше недоступен. Выберите другой урок.', 409);
  if (lesson.revision !== expectedRevision) fail('Урок обновлён. Выберите его заново.', 409);
  return { lesson, files: libraryLessonFiles(lesson.id, db), libraryLessonId: lesson.id, libraryRevision: lesson.revision };
}
// Which lesson the request names, in the form that is kept with the session.
function lessonChoice(input) {
  if (input.teacherLessonId !== undefined) {
    if (typeof input.teacherLessonId !== 'string' || !input.teacherLessonId) fail('Выберите урок из своих материалов.');
    return { teacherLessonId: input.teacherLessonId };
  }
  if (typeof input.lessonId !== 'string' || !input.lessonId || !Number.isInteger(input.expectedRevision)) fail('Выберите урок из библиотеки.');
  return { lessonId: input.lessonId, revision: input.expectedRevision };
}
function createClassSession(input, ownerId, db, { canSchedule = true } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Некорректные данные занятия.');
  const target = classTarget(input);
  const choice = lessonChoice(input);
  if (typeof input.requestKey !== 'string' || !/^[a-f0-9-]{36}$/i.test(input.requestKey)) fail('Некорректный ключ создания занятия.');
  const timeZone = input.timeZone || 'UTC';
  try { if (typeof timeZone !== 'string') throw new Error(); new Intl.DateTimeFormat('ru', { timeZone }); }
  catch { fail('Некорректный часовой пояс.'); }
  const scheduledAt = parseScheduledAt(input.scheduledAt);
  const requestJson = JSON.stringify({ ...target, ...choice, scheduledAt, timeZone });
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare(`SELECT s.id, s.request_json FROM ${SESSIONS} WHERE s.request_key = ? AND c.owner_id = ?`).get(input.requestKey, ownerId);
    if (existing) {
      if (existing.request_json !== requestJson) fail('Этот запрос уже использован для другого занятия.', 409);
      const result = findClassSession(existing.id, ownerId, db);
      db.exec('COMMIT');
      return result;
    }
    if (!canSchedule) {
      fail('Пробный период завершился. Оформите подписку, чтобы планировать новые занятия.', 402, 'SUBSCRIPTION_REQUIRED');
    }
    assertFuture(scheduledAt);
    if (target.classId && !db.prepare('SELECT 1 FROM classes WHERE id = ? AND owner_id = ?').get(target.classId, ownerId)) fail('Класс не найден.', 404);
    const { lesson, files: lessonFiles, libraryLessonId, libraryRevision } = lessonToSchedule(input, ownerId, db);
    const id = crypto.randomUUID();
    // The session keeps its own copy of the lesson and its own references to the media files, so later edits never change it.
    const { content, cover, files } = copyLesson(lesson, lessonFiles, `/api/sessions/${id}/assets/`);
    const classId = target.classId ?? insertClass(target, ownerId, db);
    db.prepare(`INSERT INTO class_sessions (id, class_id, request_key, request_json, library_lesson_id, library_revision, teacher_lesson_id,
      title, level, grammar_point, duration, cover, content_json, scheduled_at, time_zone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, classId, input.requestKey, requestJson, libraryLessonId, libraryRevision, choice.teacherLessonId ?? null, lesson.title, lesson.level, lesson.grammar_point, lesson.duration,
        cover, JSON.stringify(content), scheduledAt, timeZone, new Date().toISOString());
    for (const name of files) db.prepare('INSERT INTO class_assets (session_id, file_name) VALUES (?, ?)').run(id, name);
    const result = findClassSession(id, ownerId, db);
    db.exec('COMMIT');
    return result;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
function updateClassSession(id, input, ownerId, db) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Некорректные данные занятия.');
  const upcoming = "WHERE id = ? AND status = 'upcoming' AND class_id IN (SELECT id FROM classes WHERE owner_id = ?)";
  let changes;
  if (input.status === 'cancelled') changes = db.prepare(`UPDATE class_sessions SET status = 'cancelled' ${upcoming}`).run(id, ownerId).changes;
  else if ('scheduledAt' in input) {
    const scheduledAt = parseScheduledAt(input.scheduledAt);
    assertFuture(scheduledAt);
    changes = db.prepare(`UPDATE class_sessions SET scheduled_at = ? ${upcoming}`).run(scheduledAt, id, ownerId).changes;
  } else fail('Некорректные данные занятия.');
  if (!changes) fail('Занятие не найдено.', 404);
  return presentSession(db.prepare(`SELECT ${SESSION_COLUMNS} FROM ${SESSIONS} WHERE s.id = ?`).get(id));
}
// Classes and their permanent links stay; sessions cascade to media, notes and live state.
function clearClassSessions(ownerId, db) {
  return db.prepare('DELETE FROM class_sessions WHERE class_id IN (SELECT id FROM classes WHERE owner_id = ?)').run(ownerId).changes;
}
module.exports = { listClasses, findClass, updateClass, deleteClass, listClassHistory, createClassSession, updateClassSession, clearClassSessions, findClassSession, listClassSessions, hasClassSessionAsset };
