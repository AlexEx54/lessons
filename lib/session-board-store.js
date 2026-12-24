'use strict';
const { immediateTransaction } = require('./db.js');
const Scene = require('../assets/session-board-scene.js');

const MAX_SCENE_BYTES = 2 * 1024 * 1024;
const MAX_IMAGES = 100;
const validBoardId = Scene.validId;
const onlyKeys = (value, keys) => Object.keys(value).every(key => keys.includes(key));
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

function readBoard(sessionId, db) {
  const row = db.prepare('SELECT revision, scene_json FROM session_boards WHERE session_id = ?').get(sessionId);
  if (!row) return { revision: 0, pages: [{ id: 'first', objects: [] }] };
  return { revision: row.revision, pages: JSON.parse(row.scene_json).pages };
}

// Whether the students have the board and whether the teacher has locked it for them.
function boardAccess(sessionId, db) {
  const row = db.prepare('SELECT shared_at, locked FROM session_boards WHERE session_id = ?').get(sessionId);
  return { shared: Boolean(row?.shared_at), locked: Boolean(row?.locked) };
}
const isBoardShared = (sessionId, db) => boardAccess(sessionId, db).shared;

function canEditBoard({ role, sessionId }, db) {
  if (role === 'teacher') return true;
  const { shared, locked } = boardAccess(sessionId, db);
  return shared && !locked;
}

function applyBoardLock(access, action, db) {
  if (access.role !== 'teacher') fail('Замком управляет преподаватель.', 403);
  if (typeof action.locked !== 'boolean' || !onlyKeys(action, ['type', 'locked'])) fail('Некорректный замок доски.');
  const { changes } = db.prepare('UPDATE session_boards SET locked = ? WHERE session_id = ? AND shared_at IS NOT NULL')
    .run(Number(action.locked), access.sessionId);
  if (!changes) fail('Доска ещё не открыта.');
}

function applyBoardView(access, action, db) {
  if (access.role !== 'teacher') fail('Показом управляет преподаватель.', 403);
  if (action.mode === 'task' && onlyKeys(action, ['type', 'mode'])) return null;
  if (!['board', 'split'].includes(action.mode) || !validBoardId(action.pageId) ||
      !onlyKeys(action, ['type', 'mode', 'pageId', 'restore']) ||
      (action.restore !== undefined && action.restore !== true)) fail('Некорректный вид доски.');

  const { sessionId } = access;
  const { pages } = readBoard(sessionId, db);
  if (!pages.some(page => page.id === action.pageId)) fail('Лист не найден.');
  if (!isBoardShared(sessionId, db)) {
    if (action.restore) fail('Доска ещё не открыта.');
    // One atomic statement for both an empty sheet and an existing preparation.
    db.prepare(`INSERT INTO session_boards (session_id, revision, scene_json, shared_at) VALUES (?, 0, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET shared_at = excluded.shared_at WHERE shared_at IS NULL`)
      .run(sessionId, JSON.stringify({ pages }), new Date().toISOString());
  }
  return { mode: action.mode, pageId: action.pageId };
}

// What the change asks for, checked without looking at the board itself.
function checkShape(change) {
  if (!validBoardId(change?.pageId)) fail('Некорректный ID листа.');
  const { kind, objectId, object, fields } = change;
  if (['add-page', 'remove-page'].includes(kind) && onlyKeys(change, ['kind', 'pageId'])) return;
  if (kind === 'remove' && onlyKeys(change, ['kind', 'pageId', 'objectId']) && validBoardId(objectId)) return;
  if (kind === 'set' && onlyKeys(change, ['kind', 'pageId', 'objectId', 'fields']) && validBoardId(objectId) &&
      isRecord(fields) && Scene.validFields(fields)) return;
  if (kind === 'put' && onlyKeys(change, ['kind', 'pageId', 'object']) && Scene.validObject(object)) return;
  fail('Некорректное действие с доской.');
}

// Every image was uploaded for this very session.
function checkImage(asset, sessionId, db) {
  if (!hasBoardImage(sessionId, asset, db)) fail('Картинка недоступна. Добавьте её ещё раз.');
}

function applyChange(pages, change, { role, sessionId }, db) {
  checkShape(change);
  if (role !== 'teacher' && ['add-page', 'remove-page'].includes(change.kind)) fail('Листами управляет преподаватель.', 403);
  const page = pages.find(item => item.id === change.pageId);
  if (change.kind === 'add-page') {
    if (page) fail('Такой лист уже есть.');
    return Scene.apply(pages, [change]);
  }
  // Another author may have removed the sheet or the object a moment ago, that is not an error.
  if (!page) return pages;
  const current = page.objects.find(item => item.id === (change.objectId ?? change.object?.id));
  if (change.kind === 'put' && !current && page.objects.length >= Scene.MAX_OBJECTS) fail('На листе слишком много объектов.');
  if (change.kind === 'set' && current && !Scene.validObject({ ...current, ...change.fields })) fail('Некорректный объект.');
  const { asset } = change.object ?? change.fields ?? {};
  if (asset) checkImage(asset, sessionId, db);
  return Scene.apply(pages, [change]);
}

// Batches of several authors are written one after another in the order they arrive, the last one wins.
function applyBoardEdit(access, action, db) {
  if (!canEditBoard(access, db)) fail('Сейчас доску меняет только преподаватель.', 403);
  if (!validBoardId(action.id) || !onlyKeys(action, ['type', 'id', 'changes']) ||
      !Array.isArray(action.changes) || !action.changes.length) fail('Некорректная правка доски.');

  return immediateTransaction(db, () => {
    const { revision, pages: saved } = readBoard(access.sessionId, db);
    const pages = action.changes.reduce((result, change) => applyChange(result, change, access, db), saved);
    if (!pages.length) fail('На доске должен остаться хотя бы один лист.');
    if (pages.length > Scene.MAX_PAGES) fail('Достигнут лимит листов.');
    const scene = JSON.stringify({ pages });
    if (Buffer.byteLength(scene) > MAX_SCENE_BYTES) fail('Превышен размер доски.');
    db.prepare(`INSERT INTO session_boards (session_id, revision, scene_json) VALUES (?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET revision = excluded.revision, scene_json = excluded.scene_json`)
      .run(access.sessionId, revision + 1, scene);
    return revision + 1;
  });
}

// A line being drawn or a word being typed. The others see it at once, it is not kept.
function checkBoardDraft(action) {
  if (!onlyKeys(action, ['type', 'changes']) || !Array.isArray(action.changes)) fail('Некорректная правка доски.');
  action.changes.forEach(checkShape);
}

// The teacher's pointer on a sheet, or without a place when it is gone. Like a draft it is only passed on.
function checkBoardPoint(access, { type, pageId, ...place }) {
  if (access.role !== 'teacher') fail('Указкой управляет преподаватель.', 403);
  const gone = pageId === undefined && !Object.keys(place).length;
  if (!gone && !(validBoardId(pageId) && onlyKeys(place, ['x', 'y']) && 'x' in place && 'y' in place && Scene.validFields(place))) {
    fail('Некорректная указка.');
  }
}

function addBoardImage(sessionId, name, db) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM session_board_assets WHERE session_id = ?').get(sessionId);
  if (n >= MAX_IMAGES) fail('На доске слишком много картинок.', 409);
  db.prepare(`INSERT INTO session_board_assets (session_id, file_name, uploaded_at) VALUES (?, ?, ?)
    ON CONFLICT DO UPDATE SET uploaded_at = excluded.uploaded_at`).run(sessionId, name, new Date().toISOString());
}

function hasBoardImage(sessionId, name, db) {
  return Boolean(db.prepare('SELECT 1 FROM session_board_assets WHERE session_id = ? AND file_name = ?').get(sessionId, name));
}

// Forget pictures that are no longer on the board. A recent one may still come back with an undo.
function forgetUnusedBoardImages(db, now = Date.now()) {
  const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  db.prepare(`DELETE FROM session_board_assets WHERE uploaded_at < ? AND NOT EXISTS (
    SELECT 1 FROM session_boards b WHERE b.session_id = session_board_assets.session_id
      AND instr(b.scene_json, session_board_assets.file_name) > 0)`).run(dayAgo);
}

module.exports = { readBoard, boardAccess, isBoardShared, canEditBoard, applyBoardLock, applyBoardView, applyBoardEdit, checkBoardDraft, checkBoardPoint,
  addBoardImage, hasBoardImage, forgetUnusedBoardImages, validBoardId };
