'use strict';

const { getDatabase, immediateTransaction } = require('./db.js');
const { markNotificationsReadForAll, notify } = require('./notification-store.js');

const MAX_MESSAGE_LENGTH = 2000;
const PREVIEW_LENGTH = 140;
const HISTORY_LIMIT = 200;
const THREAD_LIST_LIMIT = 100;
const CLIENT_ID_PATTERN = /^[a-f0-9-]{36}$/i;

function invalid(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

// A teacher's thread and the notifications about it, questions to admins and replies to the teacher, share this key.
function threadKey(teacherId) {
  return `support:${teacherId}`;
}

function publicMessage(row) {
  return { id: row.id, clientId: row.client_id, sender: row.sender, text: row.body, createdAt: row.created_at };
}

function preview(text) {
  const line = text.replace(/\s+/g, ' ');
  return line.length > PREVIEW_LENGTH ? `${line.slice(0, PREVIEW_LENGTH - 1)}…` : line;
}

// The first load shows the latest messages. Later reads continue right after the client's
// cursor, so a long gap is caught up page by page instead of being skipped.
function listSupportMessages(teacherId, { after = 0 } = {}, database = getDatabase()) {
  if (!after) {
    const rows = database.prepare(`
      SELECT * FROM support_messages WHERE teacher_id = ? ORDER BY id DESC LIMIT ?
    `).all(teacherId, HISTORY_LIMIT);
    return rows.reverse().map(publicMessage);
  }
  return database.prepare(`
    SELECT * FROM support_messages WHERE teacher_id = ? AND id > ? ORDER BY id LIMIT ?
  `).all(teacherId, after, HISTORY_LIMIT).map(publicMessage);
}

// Repeating a send with the same clientId returns the stored message instead of a duplicate.
// `orderId` marks a message about a lesson order, which neither asks support a question nor answers one.
// Needs an open transaction: what follows from the message is saved together with it.
function addMessage({ teacherId, sender, authorId, orderId = null }, { clientId, text }, database) {
  if (typeof clientId !== 'string' || !CLIENT_ID_PATTERN.test(clientId)) throw invalid('Некорректный идентификатор отправки.');
  const previous = database.prepare('SELECT * FROM support_messages WHERE teacher_id = ? AND client_id = ?').get(teacherId, clientId);
  if (previous) return { message: publicMessage(previous), created: false };

  const body = typeof text === 'string' ? text.trim() : '';
  if (!body) throw invalid('Напишите сообщение.');
  if (body.length > MAX_MESSAGE_LENGTH) throw invalid(`Сообщение должно быть не длиннее ${MAX_MESSAGE_LENGTH} символов.`);

  const { lastInsertRowid } = database.prepare(`
    INSERT INTO support_messages (teacher_id, sender, author_id, client_id, body, created_at, order_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(teacherId, sender, authorId, clientId, body, new Date().toISOString(), orderId);
  const row = database.prepare('SELECT * FROM support_messages WHERE id = ?').get(lastInsertRowid);
  return { message: publicMessage(row), created: true };
}

// Tells every active admin about something a teacher wrote.
function notifyAdmins(teacher, { type, subjectKey, text }, database) {
  const admins = database.prepare(`SELECT id FROM users WHERE role = 'admin' AND status = 'active' AND id != ?`).all(teacher.id);
  const payload = { teacherId: teacher.id, teacherName: teacher.displayName || teacher.email, preview: preview(text) };
  for (const admin of admins) notify(admin.id, { type, subjectKey, payload }, database);
}

function postTeacherMessage(teacher, input, database = getDatabase()) {
  return immediateTransaction(database, () => {
    const result = addMessage({ teacherId: teacher.id, sender: 'teacher', authorId: teacher.id }, input, database);
    if (result.created) notifyAdmins(teacher, { type: 'support_question', subjectKey: threadKey(teacher.id), text: result.message.text }, database);
    return result;
  });
}

// Replies are signed by support as a whole; author_id only records which admin wrote one.
function postSupportReply(admin, teacherId, input, database = getDatabase()) {
  if (!database.prepare('SELECT 1 FROM users WHERE id = ?').get(teacherId)) {
    throw Object.assign(new Error('Преподаватель не найден.'), { statusCode: 404 });
  }
  return immediateTransaction(database, () => {
    const result = addMessage({ teacherId, sender: 'support', authorId: admin.id }, input, database);
    if (!result.created) return result;
    notify(teacherId, { type: 'support_reply', subjectKey: threadKey(teacherId), payload: { preview: preview(result.message.text) } }, database);
    // Once one admin has answered, the question stops waiting in every admin's bell.
    markNotificationsReadForAll('support_question', threadKey(teacherId), database);
    return result;
  });
}

// One row per teacher who has written: those waiting for an answer first, then those waiting for an ordered lesson,
// then the most recent. An answer does not close an order and a delivered lesson does not answer a question.
function listSupportThreads(database = getDatabase()) {
  return database.prepare(`
    SELECT m.body, m.created_at, u.id AS teacher_id, u.display_name, u.email,
      (SELECT sender FROM support_messages WHERE teacher_id = u.id AND order_id IS NULL ORDER BY id DESC LIMIT 1) IS 'teacher' AS waiting,
      EXISTS (SELECT 1 FROM lesson_orders WHERE teacher_id = u.id AND delivered_at IS NULL) AS has_order
    FROM support_messages m JOIN users u ON u.id = m.teacher_id
    WHERE m.id IN (SELECT MAX(id) FROM support_messages GROUP BY teacher_id)
    ORDER BY waiting DESC, has_order DESC, m.id DESC
    LIMIT ?
  `).all(THREAD_LIST_LIMIT).map(row => ({
    teacherId: row.teacher_id,
    teacherName: row.display_name || row.email,
    teacherEmail: row.email,
    preview: preview(row.body),
    waiting: Boolean(row.waiting),
    hasOrder: Boolean(row.has_order),
    lastAt: row.created_at,
  }));
}

module.exports = {
  CLIENT_ID_PATTERN,
  MAX_MESSAGE_LENGTH,
  addMessage,
  listSupportMessages,
  listSupportThreads,
  notifyAdmins,
  postSupportReply,
  postTeacherMessage,
  threadKey,
};
