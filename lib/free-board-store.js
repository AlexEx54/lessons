'use strict';

// The boards a teacher keeps outside lessons. Their own page is addressed by the board's id, the page for everyone else
// by the secret link, so the address alone tells the role.
const crypto = require('node:crypto');
const { getAuthenticatedUser } = require('./auth.js');
const { INVITE_TOKEN_PATTERN, createInviteToken } = require('./invite-token.js');

const BOARD_ID = /^[a-f0-9-]{36}$/;
const isTeacherAddress = key => BOARD_ID.test(key);
const LINK_TOKEN = new RegExp(`^${INVITE_TOKEN_PATTERN}$`);
const MAX_TITLE = 80;
const MAX_BOARDS = 200;
const COLUMNS = 'id, title, link_token, updated_at';

function fail(message, statusCode = 400) { throw Object.assign(new Error(message), { statusCode }); }
const present = row => ({ id: row.id, title: row.title, path: `/boards/${row.id}`, linkPath: `/boards/${row.link_token}`, updatedAt: row.updated_at });

function parseTitle(value) {
  const title = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!title || title.length > MAX_TITLE) fail(`Введите название доски (до ${MAX_TITLE} символов).`);
  return title;
}

// Who opens the board at this address: its teacher, a guest with the link or nobody.
function authorizeBoard(req, key, db) {
  if (LINK_TOKEN.test(key)) {
    const board = db.prepare('SELECT id FROM boards WHERE link_token = ?').get(key);
    return board ? { role: 'student', boardId: board.id } : null;
  }
  const user = isTeacherAddress(key) && getAuthenticatedUser(req, db);
  if (!user || !db.prepare('SELECT 1 FROM boards WHERE id = ? AND owner_id = ?').get(key, user.id)) return null;
  return { role: 'teacher', boardId: key, ownerId: user.id };
}

function listFreeBoards(ownerId, db) {
  return db.prepare(`SELECT ${COLUMNS} FROM boards WHERE owner_id = ? ORDER BY updated_at DESC, id`).all(ownerId).map(present);
}

function findFreeBoard(id, db) {
  const row = db.prepare(`SELECT ${COLUMNS} FROM boards WHERE id = ? AND owner_id IS NOT NULL`).get(id);
  return row ? present(row) : null;
}

// The link works from the start, so the board counts as shown to the students at once.
function createFreeBoard(input, ownerId, db) {
  const title = parseTitle(input?.title);
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM boards WHERE owner_id = ?').get(ownerId);
  if (n >= MAX_BOARDS) fail('Досок уже слишком много. Удалите ненужные.', 409);
  const id = crypto.randomUUID(), now = new Date().toISOString();
  db.prepare('INSERT INTO boards (id, owner_id, title, link_token, shared_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, ownerId, title, createInviteToken(title, 'board'), now, now);
  return findFreeBoard(id, db);
}

function changeFreeBoard(id, ownerId, column, value, db) {
  const { changes } = db.prepare(`UPDATE boards SET ${column} = ? WHERE id = ? AND owner_id = ?`).run(value, id, ownerId);
  return changes ? findFreeBoard(id, db) : fail('Доска не найдена.', 404);
}
const renameFreeBoard = (id, input, ownerId, db) => changeFreeBoard(id, ownerId, 'title', parseTitle(input?.title), db);
// The old link stops working.
const replaceBoardLink = (id, ownerId, db) => changeFreeBoard(id, ownerId, 'link_token', createInviteToken(findFreeBoard(id, db)?.title ?? '', 'board'), db);

function deleteFreeBoard(id, ownerId, db) {
  if (!db.prepare('DELETE FROM boards WHERE id = ? AND owner_id = ?').run(id, ownerId).changes) fail('Доска не найдена.', 404);
}

module.exports = { isTeacherAddress, authorizeBoard, listFreeBoards, findFreeBoard, createFreeBoard, renameFreeBoard, replaceBoardLink, deleteFreeBoard };
