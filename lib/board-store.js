'use strict';
// What is on a board and who may change it. `access` is { role, boardId } and the `sessionId` of a lesson's board.
const { immediateTransaction } = require('./db.js');
const Scene = require('../assets/board-scene.js');

const MAX_BOARD_BYTES = 2 * 1024 * 1024;
const MAX_IMAGES = 100;
const validBoardId = Scene.validId;
const onlyKeys = (value, keys) => Object.keys(value).every(key => keys.includes(key));
const isPageChange = change => ['add-page', 'remove-page'].includes(change?.kind);
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

// The sheets of a board without what is on them.
function readPages(boardId, db) {
  const row = db.prepare('SELECT revision, page_ids_json FROM boards WHERE id = ?').get(boardId);
  return row ? { revision: row.revision, pageIds: JSON.parse(row.page_ids_json) } : { revision: 0, pageIds: ['first'] };
}

function readBoard(boardId, db) {
  const { revision, pageIds } = readPages(boardId, db);
  const pages = new Map(pageIds.map(id => [id, { id, objects: [] }]));
  const rows = db.prepare('SELECT page_id, object_json FROM board_objects WHERE board_id = ? ORDER BY seq').all(boardId);
  for (const row of rows) pages.get(row.page_id).objects.push(JSON.parse(row.object_json));
  return { revision, pages: [...pages.values()] };
}

// Whether the students have the board and whether the teacher has locked it for them.
function boardAccess(boardId, db) {
  const row = db.prepare('SELECT shared_at, locked FROM boards WHERE id = ?').get(boardId);
  return { shared: Boolean(row?.shared_at), locked: Boolean(row?.locked) };
}
const isBoardShared = (boardId, db) => boardAccess(boardId, db).shared;

// A teacher creates a free board on purpose. The board of a lesson appears with the first thing written to it.
function createLessonBoard({ boardId, sessionId }, db) {
  if (sessionId) db.prepare('INSERT OR IGNORE INTO boards (id, session_id, updated_at) VALUES (?, ?, ?)').run(boardId, sessionId, new Date().toISOString());
}

function canEditBoard({ role, boardId }, db) {
  if (role === 'teacher') return true;
  const { shared, locked } = boardAccess(boardId, db);
  return shared && !locked;
}

function applyBoardLock(access, action, db) {
  if (access.role !== 'teacher') fail('Замком управляет преподаватель.', 403);
  if (typeof action.locked !== 'boolean' || !onlyKeys(action, ['type', 'locked'])) fail('Некорректный замок доски.');
  const { changes } = db.prepare('UPDATE boards SET locked = ? WHERE id = ? AND shared_at IS NOT NULL')
    .run(Number(action.locked), access.boardId);
  if (!changes) fail('Доска ещё не открыта.');
}

function applyBoardView(access, action, db) {
  if (access.role !== 'teacher') fail('Показом управляет преподаватель.', 403);
  if (action.mode === 'task' && onlyKeys(action, ['type', 'mode'])) return null;
  if (!['board', 'split'].includes(action.mode) || !validBoardId(action.pageId) ||
      !onlyKeys(action, ['type', 'mode', 'pageId', 'area', 'restore']) ||
      (action.area !== undefined && !isArea(action.area)) ||
      (action.restore !== undefined && action.restore !== true)) fail('Некорректный вид доски.');

  const { boardId } = access;
  if (!readPages(boardId, db).pageIds.includes(action.pageId)) fail('Лист не найден.');
  if (!isBoardShared(boardId, db)) {
    if (action.restore) fail('Доска ещё не открыта.');
    createLessonBoard(access, db);
    db.prepare('UPDATE boards SET shared_at = ? WHERE id = ? AND shared_at IS NULL').run(new Date().toISOString(), boardId);
  }
  // Without an area the teacher's page has not read the board yet.
  return { mode: action.mode, pageId: action.pageId, area: action.area };
}

// What the change asks for, checked without looking at the board itself.
function checkShape(change) {
  if (!validBoardId(change?.pageId)) fail('Некорректный ID листа.');
  const { kind, objectId, object, fields } = change;
  if (isPageChange(change) && onlyKeys(change, ['kind', 'pageId'])) return;
  if (kind === 'remove' && onlyKeys(change, ['kind', 'pageId', 'objectId']) && validBoardId(objectId)) return;
  if (kind === 'set' && onlyKeys(change, ['kind', 'pageId', 'objectId', 'fields']) && validBoardId(objectId) &&
      isRecord(fields) && Scene.validFields(fields)) return;
  if (kind === 'put' && onlyKeys(change, ['kind', 'pageId', 'object']) && Scene.validObject(object)) return;
  fail('Некорректное действие с доской.');
}

// Every image was uploaded for this very board.
function checkImage(asset, boardId, db) {
  if (!hasBoardImage(boardId, asset, db)) fail('Картинка недоступна. Добавьте её ещё раз.');
}

// Writes one change by the rules of Scene.apply. `pageIds` follows the sheets that are added and removed.
function applyChange(pageIds, change, { role, boardId }, db) {
  checkShape(change);
  const { kind, pageId } = change;
  const known = pageIds.includes(pageId);
  if (isPageChange(change) && role !== 'teacher') fail('Листами управляет преподаватель.', 403);
  if (kind === 'add-page') {
    if (known) fail('Такой лист уже есть.');
    pageIds.push(pageId);
    return;
  }
  // Another author may have removed the sheet or the object a moment ago, that is not an error.
  if (!known) return;
  if (kind === 'remove-page') {
    pageIds.splice(pageIds.indexOf(pageId), 1);
    db.prepare('DELETE FROM board_objects WHERE board_id = ? AND page_id = ?').run(boardId, pageId);
    return;
  }
  const place = [boardId, pageId, change.objectId ?? change.object.id];
  if (kind === 'remove') {
    db.prepare('DELETE FROM board_objects WHERE board_id = ? AND page_id = ? AND object_id = ?').run(...place);
    return;
  }
  const row = db.prepare('SELECT object_json FROM board_objects WHERE board_id = ? AND page_id = ? AND object_id = ?').get(...place);
  if (kind === 'set' && !row) return;
  const object = kind === 'put' ? change.object : { ...JSON.parse(row.object_json), ...change.fields };
  if (!Scene.validObject(object)) fail('Некорректный объект.');
  if (!row) checkRoom(boardId, pageId, db);
  const { asset } = change.object ?? change.fields;
  if (asset) checkImage(asset, boardId, db);
  // A replaced object keeps its place among the others.
  db.prepare(`INSERT INTO board_objects (board_id, page_id, object_id, object_json) VALUES (?, ?, ?, ?)
    ON CONFLICT(board_id, page_id, object_id) DO UPDATE SET object_json = excluded.object_json`).run(...place, JSON.stringify(object));
}

function checkRoom(boardId, pageId, db) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM board_objects WHERE board_id = ? AND page_id = ?').get(boardId, pageId);
  if (n >= Scene.MAX_OBJECTS) fail('На листе слишком много объектов.');
}

function checkSize(boardId, db) {
  const { bytes } = db.prepare('SELECT SUM(octet_length(object_json)) AS bytes FROM board_objects WHERE board_id = ?').get(boardId);
  if (bytes > MAX_BOARD_BYTES) fail('Превышен размер доски.');
}

// Batches of several authors are written one after another in the order they arrive, the last one wins.
function applyBoardEdit(access, action, db) {
  const { boardId } = access;
  if (!canEditBoard(access, db)) fail('Сейчас доску меняет только преподаватель.', 403);
  if (!validBoardId(action.id) || !onlyKeys(action, ['type', 'id', 'changes']) ||
      !Array.isArray(action.changes) || !action.changes.length) fail('Некорректная правка доски.');

  return immediateTransaction(db, () => {
    createLessonBoard(access, db);
    const { revision, pageIds } = readPages(boardId, db);
    for (const change of action.changes) applyChange(pageIds, change, access, db);
    if (!pageIds.length) fail('На доске должен остаться хотя бы один лист.');
    if (pageIds.length > Scene.MAX_PAGES) fail('Достигнут лимит листов.');
    checkSize(boardId, db);
    db.prepare('UPDATE boards SET revision = ?, page_ids_json = ?, updated_at = ? WHERE id = ?')
      .run(revision + 1, JSON.stringify(pageIds), new Date().toISOString(), boardId);
    return revision + 1;
  });
}

// A line being drawn or a word being typed. The others see it at once, it is not kept. Sheets change only when saved.
function checkBoardDraft(action) {
  if (!onlyKeys(action, ['type', 'changes']) || !Array.isArray(action.changes) || action.changes.some(isPageChange)) fail('Некорректная правка доски.');
  action.changes.forEach(checkShape);
}

const isArea = value => isRecord(value) && Object.keys(value).length === 4 &&
  ['x', 'y', 'w', 'h'].every(key => key in value) && Scene.validFields(value);

// The part of the shown sheet on the teacher's screen. The students who follow the teacher go along.
function checkBoardArea(access, action) {
  if (access.role !== 'teacher') fail('Показом управляет преподаватель.', 403);
  if (!onlyKeys(action, ['type', 'pageId', 'area']) || !validBoardId(action.pageId) || !isArea(action.area)) fail('Некорректный вид доски.');
}

// The teacher's pointer on a sheet, or without a place when it is gone. Like a draft it is only passed on.
function checkBoardPoint(access, { type, pageId, ...place }) {
  if (access.role !== 'teacher') fail('Указкой управляет преподаватель.', 403);
  const gone = pageId === undefined && !Object.keys(place).length;
  if (!gone && !(validBoardId(pageId) && onlyKeys(place, ['x', 'y']) && 'x' in place && 'y' in place && Scene.validFields(place))) {
    fail('Некорректная указка.');
  }
}

function addBoardImage(access, name, db) {
  const { boardId } = access;
  createLessonBoard(access, db);
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM board_assets WHERE board_id = ?').get(boardId);
  if (n >= MAX_IMAGES) fail('На доске слишком много картинок.', 409);
  db.prepare(`INSERT INTO board_assets (board_id, file_name, uploaded_at) VALUES (?, ?, ?)
    ON CONFLICT DO UPDATE SET uploaded_at = excluded.uploaded_at`).run(boardId, name, new Date().toISOString());
}

function hasBoardImage(boardId, name, db) {
  return Boolean(db.prepare('SELECT 1 FROM board_assets WHERE board_id = ? AND file_name = ?').get(boardId, name));
}

// Forget pictures that are no longer on the board. A recent one may still come back with an undo.
function forgetUnusedBoardImages(db, now = Date.now()) {
  const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  db.prepare(`DELETE FROM board_assets WHERE uploaded_at < ? AND NOT EXISTS (
    SELECT 1 FROM board_objects o WHERE o.board_id = board_assets.board_id
      AND instr(o.object_json, board_assets.file_name) > 0)`).run(dayAgo);
}

module.exports = { readBoard, boardAccess, isBoardShared, canEditBoard, applyBoardLock, applyBoardView, applyBoardEdit, checkBoardDraft, checkBoardArea, checkBoardPoint,
  addBoardImage, hasBoardImage, forgetUnusedBoardImages, validBoardId };
