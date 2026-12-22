'use strict';
const { immediateTransaction } = require('./db.js');

const MAX_PAGES = 20;
const MAX_OBJECTS_PER_PAGE = 500;
const MAX_SCENE_BYTES = 1024 * 1024;
const validBoardId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const onlyKeys = (value, keys) => Object.keys(value).every(key => keys.includes(key));

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

function readBoard(sessionId, db) {
  const row = db.prepare('SELECT revision, scene_json FROM session_boards WHERE session_id = ?').get(sessionId);
  if (!row) return { revision: 0, pages: [{ id: 'first', objects: [] }] };
  return { revision: row.revision, pages: JSON.parse(row.scene_json).pages };
}

function isBoardShared(sessionId, db) {
  return Boolean(db.prepare('SELECT shared_at FROM session_boards WHERE session_id = ?').get(sessionId)?.shared_at);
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

function applyChange(pages, change) {
  if (!validBoardId(change?.pageId)) fail('Некорректный ID листа.');
  const page = pages.find(item => item.id === change.pageId);
  if (change.kind === 'add-page' && onlyKeys(change, ['kind', 'pageId'])) {
    if (page) fail('Такой лист уже есть.');
    if (pages.length >= MAX_PAGES) fail('Достигнут лимит листов.');
    pages.push({ id: change.pageId, objects: [] });
    return;
  }
  if (!page) fail('Лист не найден.');
  if (change.kind === 'remove' && onlyKeys(change, ['kind', 'pageId', 'objectId']) && validBoardId(change.objectId)) {
    const index = page.objects.findIndex(item => item.id === change.objectId);
    if (index < 0) fail('Объект не найден.');
    page.objects.splice(index, 1);
    return;
  }
  if (change.kind !== 'put' || !onlyKeys(change, ['kind', 'pageId', 'object'])) fail('Некорректное действие с доской.');
  const { object } = change;
  if (object?.kind !== 'text' || !onlyKeys(object, ['kind', 'id', 'x', 'y', 'text']) ||
      !validBoardId(object.id) || !Number.isFinite(object.x) || object.x < 0 || object.x > 1600 ||
      !Number.isFinite(object.y) || object.y < 0 || object.y > 960 ||
      typeof object.text !== 'string' || !object.text.trim() || [...object.text].length > 1000) {
    fail('Некорректная надпись.');
  }
  const index = page.objects.findIndex(item => item.id === object.id);
  if (index >= 0) page.objects[index] = object;
  else {
    if (page.objects.length >= MAX_OBJECTS_PER_PAGE) fail('На листе слишком много объектов.');
    page.objects.push(object);
  }
}

function applyBoardEdit(access, action, db) {
  if (access.role !== 'teacher') fail('Доску редактирует преподаватель.', 403);
  if (!validBoardId(action.id) || !onlyKeys(action, ['type', 'id', 'expectedRevision', 'changes']) ||
      !Number.isSafeInteger(action.expectedRevision) || action.expectedRevision < 0 ||
      !Array.isArray(action.changes) || !action.changes.length) fail('Некорректная правка доски.');

  return immediateTransaction(db, () => {
    const { revision, pages } = readBoard(access.sessionId, db);
    if (revision !== action.expectedRevision) fail('Доска изменилась.', 409);
    for (const change of action.changes) applyChange(pages, change);
    const scene = JSON.stringify({ pages });
    if (Buffer.byteLength(scene) > MAX_SCENE_BYTES) fail('Превышен размер доски.');
    db.prepare(`INSERT INTO session_boards (session_id, revision, scene_json) VALUES (?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET revision = excluded.revision, scene_json = excluded.scene_json`)
      .run(access.sessionId, revision + 1, scene);
    return revision + 1;
  });
}

module.exports = { readBoard, isBoardShared, applyBoardView, applyBoardEdit, validBoardId };
