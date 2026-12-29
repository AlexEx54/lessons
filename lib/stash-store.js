'use strict';

// «Копилка» of a class. `access` comes from authorizeClass. In an individual class the teacher and the student keep one
// stash together. In a group the teacher's cards are for everybody, a student's ones only for them and the teacher.
// While the teacher keeps the stash locked, the students only read it and repeat its words.
const crypto = require('node:crypto');
const Rules = require('../assets/stash-rules.js');
const { immediateTransaction } = require('./db.js');
const { hasBoardImage } = require('./board-store.js');
const { readCardProgress, readStudentProgress, readClassProgress, saveAnswer, forgetCard } = require('./stash-progress-store.js');

const { MAX_TEXT, MAX_BATCH } = Rules;
const MAX_CARDS = 3000;

function fail(message, statusCode = 400) { throw Object.assign(new Error(message), { statusCode }); }

const isLocked = (classId, db) => Boolean(db.prepare('SELECT stash_locked FROM classes WHERE id = ?').get(classId).stash_locked);
const isTeacher = access => access.role === 'teacher';
const ownerOf = access => access.studentId ?? null;
const isOwn = (access, row) => Boolean(row.from_student) && row.student_id === ownerOf(access);
const canAdd = (access, locked) => isTeacher(access) || !locked;
const canEdit = (access, row, locked) => isTeacher(access) || !locked && isOwn(access, row);
const canSee = (access, row) => isTeacher(access) || !row.student_id || row.student_id === access.studentId;

// The newest first, the cards saved together in the order they stood in.
const CARDS = `SELECT k.*, s.title AS session_title, s.scheduled_at, st.name AS student_name FROM class_stash k
  LEFT JOIN class_sessions s ON s.id = k.session_id LEFT JOIN class_students st ON st.id = k.student_id WHERE k.class_id = ?`;
const visibleRows = (access, db) => db.prepare(`${CARDS} ORDER BY k.created_at DESC, k.seq`).all(access.classId).filter(row => canSee(access, row));

function present(access, row, locked, progress) {
  return {
    id: row.id, text: row.text, note: row.note, picture: row.picture, createdAt: row.created_at, repeats: Boolean(row.repeats),
    editable: canEdit(access, row, locked),
    lesson: row.session_id && { id: row.session_id, title: row.session_title, scheduledAt: row.scheduled_at },
    // Whose card it is matters only in a group: the student's name for the teacher, «от учителя» for the students.
    ...(access.isGroup ? { studentName: row.student_name } : {}),
    // The students of a group are each at their own step.
    ...(access.isGroup && isTeacher(access) ? {} : { progress: progress.of(row) }),
    ...(isTeacher(access) ? { mistakes: progress.mistakes(row) } : {}),
  };
}

// How each student gets on, for the teacher. The only student of an individual class has no name here.
function learners(access, rows, progress, db) {
  const asked = rows.filter(row => Rules.stateOf(row) === 'learning');
  if (!access.isGroup) return [{ name: null, ...progress.learner(asked, null) }];
  return db.prepare('SELECT id, name FROM class_students WHERE class_id = ?').all(access.classId)
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
    .map(({ id, name }) => ({ name, ...progress.learner(asked.filter(row => !row.student_id || row.student_id === id), id) }));
}

function readStash(access, db) {
  const locked = isLocked(access.classId, db), rows = visibleRows(access, db);
  const progress = isTeacher(access) ? readClassProgress(access.classId, db) : readStudentProgress(access.classId, ownerOf(access), db);
  return {
    isGroup: access.isGroup, locked, canAdd: canAdd(access, locked),
    cards: rows.map(row => present(access, row, locked, progress)),
    ...(isTeacher(access) ? { learners: learners(access, rows, progress, db) } : {}),
  };
}

function setLock(input, access, db) {
  if (!isTeacher(access)) fail('Замок копилки открывает и закрывает учитель.', 403);
  if (typeof input?.locked !== 'boolean') fail('Некорректный замок копилки.');
  db.prepare('UPDATE classes SET stash_locked = ? WHERE id = ?').run(Number(input.locked), access.classId);
  return { locked: input.locked };
}

function findCard(id, access, db) {
  const row = db.prepare(`${CARDS} AND k.id = ?`).get(access.classId, id);
  return row && canSee(access, row) ? row : fail('Карточка не найдена.', 404);
}
function assertEditable(row, access, db) {
  if (canEdit(access, row, isLocked(access.classId, db))) return;
  fail(isOwn(access, row) ? 'Копилка закрыта: менять карточки сейчас может только учитель.' : 'Эту карточку добавил учитель, менять её может только он.', 403);
}

function parseLine(value, label) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length <= MAX_TEXT ? text : fail(`${label}: не больше ${MAX_TEXT} символов.`);
}
function parseWords(input, picture) {
  const text = parseLine(input?.text, 'Слово'), note = parseLine(input?.note, 'Пояснение');
  return text || picture ? { text, note } : fail('Введите слово или фразу.');
}

// The lesson the cards are added in belongs to the same class.
function parseSession(sessionId, access, db) {
  if (sessionId === undefined || sessionId === null) return null;
  return db.prepare('SELECT id FROM class_sessions WHERE id = ? AND class_id = ?').get(sessionId, access.classId)?.id ?? fail('Занятие не найдено.', 404);
}

const byKey = rows => new Map(rows.map(row => [Rules.cardKey(row), row]));

// Adds the cards that are not among the `known` ones, which are kept by their key. A known card is only completed with
// a translation or a picture it lacks, if `mayComplete(row)`. `origin` is what the new cards have in common.
// Returns how many were added, completed and known already.
function mergeCards(cards, known, origin, db, mayComplete = () => true) {
  const add = db.prepare(`INSERT INTO class_stash (id, class_id, student_id, from_student, session_id, text, note, picture, created_at)
    VALUES (:id, :class_id, :student_id, :from_student, :session_id, :text, :note, :picture, :created_at)`);
  const complete = db.prepare('UPDATE class_stash SET note = ?, picture = ? WHERE id = ?');
  const result = { added: 0, completed: 0, known: 0 };
  for (const { text, note, picture = null } of cards) {
    const key = Rules.cardKey({ text, picture }), row = known.get(key);
    if (!row) {
      const created = { ...origin, id: crypto.randomUUID(), text, note, picture };
      add.run(created);
      known.set(key, created);
      result.added++;
    } else if ((!row.note && note || !row.picture && picture) && mayComplete(row)) {
      Object.assign(row, { note: row.note || note, picture: row.picture ?? picture });
      complete.run(row.note, row.picture, row.id);
      result.completed++;
    } else result.known++;
  }
  return result;
}

function assertCanAdd(access, db) {
  if (!canAdd(access, isLocked(access.classId, db))) fail('Копилка закрыта: слова сейчас добавляет только учитель.', 403);
}

function insert(cards, sessionId, access, db) {
  assertCanAdd(access, db);
  // A card for the whole group is not the same as what a student keeps for themselves.
  const known = byKey(visibleRows(access, db).filter(row => !isTeacher(access) || !row.student_id));
  const origin = { class_id: access.classId, student_id: ownerOf(access), from_student: Number(!isTeacher(access)),
    session_id: sessionId, created_at: new Date().toISOString() };
  const result = mergeCards(cards, known, origin, db, row => isTeacher(access) || isOwn(access, row));
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM class_stash WHERE class_id = ?').get(access.classId);
  if (result.added && n > MAX_CARDS) fail('Копилка заполнена. Удалите ненужные карточки.', 409);
  return result;
}

// Cards typed in or taken from the board of the lesson. A picture may only be one of that board.
function addCards(input, access, db) {
  const { cards } = input ?? {};
  if (!Array.isArray(cards) || !cards.length) fail('Нечего добавить в копилку.');
  if (cards.length > MAX_BATCH) fail(`За один раз в копилку можно положить не больше ${MAX_BATCH} карточек.`);
  return immediateTransaction(db, () => {
    const sessionId = parseSession(input.sessionId, access, db);
    return insert(cards.map(card => {
      const picture = card?.picture ?? null;
      if (picture !== null && !(sessionId && hasBoardImage(sessionId, picture, db))) fail('Картинка недоступна.');
      return { ...parseWords(card, picture), picture };
    }), sessionId, access, db);
  });
}

// An uploaded picture becomes a card together with its words, if there are any.
function addPicture(picture, words, sessionId, access, db) {
  return immediateTransaction(db, () => insert([{ ...parseWords(words, picture), picture }], parseSession(sessionId, access, db), access, db));
}

// Another word on the card is learned from the beginning, a new translation changes nothing.
function changeWords(id, input, access, db) {
  immediateTransaction(db, () => {
    const row = findCard(id, access, db);
    assertEditable(row, access, db);
    const { text, note } = parseWords(input, row.picture);
    db.prepare('UPDATE class_stash SET text = ?, note = ? WHERE id = ?').run(text, note, id);
    if (Rules.wordKey(text) !== Rules.wordKey(row.text)) forgetCard(id, db);
  });
}

// «Не повторять» for a card that is not worth learning by heart.
function setRepeats(id, { repeats }, access, db) {
  if (!isTeacher(access)) fail('Какие слова повторять, решает учитель.', 403);
  if (typeof repeats !== 'boolean') fail('Некорректная настройка повторения.');
  db.prepare('UPDATE class_stash SET repeats = ? WHERE id = ?').run(Number(repeats), findCard(id, access, db).id);
}

const changeCard = (id, input, access, db) => ('repeats' in (input ?? {}) ? setRepeats : changeWords)(id, input, access, db);

// Cards somebody has already deleted are no reason to refuse the rest.
function deleteCards(input, access, db) {
  const { ids } = input ?? {};
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_CARDS || ids.some(id => typeof id !== 'string')) fail('Выберите карточки.');
  const chosen = new Set(ids);
  return immediateTransaction(db, () => {
    const rows = visibleRows(access, db).filter(row => chosen.has(row.id));
    rows.forEach(row => assertEditable(row, access, db));
    const remove = db.prepare('DELETE FROM class_stash WHERE id = ?');
    rows.forEach(row => remove.run(row.id));
    return { deleted: rows.length };
  });
}

// The student's calendar may be a day ahead of the server's or behind it.
function parseDay(day) {
  const known = typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day));
  const today = new Date().toISOString().slice(0, 10);
  return known && Math.abs(Rules.daysBetween(today, day)) <= 1 ? day : fail('Проверьте дату на устройстве.');
}

// The answer of a student in the review. An answer sent twice changes nothing: after the first one the word is not due.
function answerCard(id, input, access, db) {
  if (isTeacher(access)) fail('Слова повторяет ученик.', 403);
  if (typeof input?.remembered !== 'boolean') fail('Некорректный ответ.');
  const day = parseDay(input.day);
  return immediateTransaction(db, () => {
    const row = findCard(id, access, db), studentId = ownerOf(access);
    // Whether the day of a new word has come only the student's device knows.
    const progress = readCardProgress(id, studentId, db) ?? { step: 0, dueOn: day };
    if (!Rules.isDue({ ...row, progress }, day)) return { progress };
    const next = Rules.nextProgress(progress, input.remembered, day);
    saveAnswer(id, studentId, next, input.remembered, day, db);
    return { progress: next };
  });
}

const hasPicture = (name, access, db) => db.prepare('SELECT student_id FROM class_stash WHERE class_id = ? AND picture = ?')
  .all(access.classId, name).some(row => canSee(access, row));

module.exports = { readStash, setLock, assertCanAdd, addCards, addPicture, changeCard, deleteCards, answerCard, hasPicture, mergeCards };
