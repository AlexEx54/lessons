'use strict';

// «Копилка» of a class. `access` comes from authorizeClass. In an individual class the teacher and the student keep one
// stash together. In a group the teacher's cards are for everybody, a student's ones only for them and the teacher.
const crypto = require('node:crypto');
const { immediateTransaction } = require('./db.js');
const { hasBoardImage } = require('./board-store.js');

const MAX_TEXT = 1000;
const MAX_CARDS = 1000;
// More than anyone selects on a board at once.
const MAX_BATCH = 100;

function fail(message, statusCode = 400) { throw Object.assign(new Error(message), { statusCode }); }

const ownOnly = access => access.isGroup && access.role === 'student';
const canEdit = (access, row) => !ownOnly(access) || row.student_id === access.studentId;
const canSee = (access, row) => canEdit(access, row) || !row.student_id;

function present(access, row) {
  return {
    id: row.id, text: row.text, note: row.note, picture: row.picture, createdAt: row.created_at, editable: canEdit(access, row),
    lesson: row.session_id && { id: row.session_id, title: row.session_title, scheduledAt: row.scheduled_at },
    // Whose card it is matters only in a group: the student's name for the teacher, «от учителя» for the students.
    ...(access.isGroup ? { studentName: row.student_name } : {}),
  };
}

const CARDS = `SELECT k.*, s.title AS session_title, s.scheduled_at, st.name AS student_name FROM class_stash k
  LEFT JOIN class_sessions s ON s.id = k.session_id LEFT JOIN class_students st ON st.id = k.student_id WHERE k.class_id = ?`;

// Newest first.
function listStash(access, db) {
  return db.prepare(`${CARDS} ORDER BY k.seq DESC`).all(access.classId).filter(row => canSee(access, row)).map(row => present(access, row));
}
function findCard(id, access, db) {
  const row = db.prepare(`${CARDS} AND k.id = ?`).get(access.classId, id);
  return row && canSee(access, row) ? row : fail('Карточка не найдена.', 404);
}
function findEditable(id, access, db) {
  const row = findCard(id, access, db);
  return canEdit(access, row) ? row : fail('Эту карточку добавил учитель, менять её может только он.', 403);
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

function insert(cards, sessionId, access, db) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM class_stash WHERE class_id = ?').get(access.classId);
  if (n + cards.length > MAX_CARDS) fail('Копилка заполнена. Удалите ненужные карточки.', 409);
  const now = new Date().toISOString();
  const add = db.prepare('INSERT INTO class_stash (id, class_id, student_id, session_id, text, note, picture, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  return cards.map(({ text, note, picture = null }) => {
    const id = crypto.randomUUID();
    add.run(id, access.classId, ownOnly(access) ? access.studentId : null, sessionId, text, note, picture, now);
    return present(access, findCard(id, access, db));
  });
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
  return immediateTransaction(db, () => insert([{ ...parseWords(words, picture), picture }], parseSession(sessionId, access, db), access, db)[0]);
}

function changeCard(id, input, access, db) {
  const { picture } = findEditable(id, access, db);
  const { text, note } = parseWords(input, picture);
  db.prepare('UPDATE class_stash SET text = ?, note = ? WHERE id = ?').run(text, note, id);
  return present(access, findCard(id, access, db));
}

function deleteCard(id, access, db) {
  findEditable(id, access, db);
  db.prepare('DELETE FROM class_stash WHERE id = ?').run(id);
}

const hasPicture = (name, access, db) => db.prepare('SELECT student_id FROM class_stash WHERE class_id = ? AND picture = ?')
  .all(access.classId, name).some(row => canSee(access, row));

module.exports = { listStash, addCards, addPicture, changeCard, deleteCard, hasPicture };
