'use strict';

const { json, readImageBody, readJsonBody } = require('./http.js');
const { mediaPath, saveMedia } = require('./media-store.js');
const { toWebp } = require('./webp.js');
const { authorizeSession } = require('./class-live-store.js');
const { readBoard, isBoardShared, canEditBoard, addBoardImage, hasBoardImage } = require('./board-store.js');
const store = require('./free-board-store.js');

// What is on a board: of a lesson at /api/sessions/:id/board?role=, of a free one at /api/boards/:key/board.
const CONTENT = /^\/api\/(sessions|boards)\/([a-z0-9-]+)\/board(\/images(?:\/([a-f0-9]{64}\.webp))?)?$/i;
const FREE_BOARDS = /^\/api\/boards(?:\/([a-z0-9-]+)(\/link)?)?$/;

// sendMedia(req, res, file) answers with a file whose name never gets other content.
// onAccessChange(boardId) runs after the link was changed or the board deleted.
function createBoardRoutes({ database, mediaDirectory, requireUser, sendMedia, onAccessChange }) {
  function authorizeContent(req, kind, key) {
    if (kind === 'boards') return store.authorizeBoard(req, key, database);
    const role = new URL(req.url, 'http://localhost').searchParams.get('role');
    if (!['teacher', 'student'].includes(role)) throw Object.assign(new Error('Укажите роль участника.'), { statusCode: 400 });
    return authorizeSession(req, key, database, role);
  }

  function sendImage(req, res, access, name) {
    if (hasBoardImage(access.boardId, name, database)) sendMedia(req, res, mediaPath(mediaDirectory, name));
    else json(res, 404, { error: 'Файл недоступен.' });
  }

  // Strangers may come with the link of a free board, so there only its teacher adds pictures.
  async function addImage(req, res, access, kind) {
    if (!canEditBoard(access, database) || (kind === 'boards' && access.role !== 'teacher')) {
      json(res, 403, { error: 'Сейчас картинки добавляет только преподаватель.' });
      return;
    }
    const name = await saveMedia(mediaDirectory, await toWebp((await readImageBody(req)).buffer), 'webp');
    addBoardImage(access, name, database);
    json(res, 201, { asset: name });
  }

  async function handleContent(req, res, [, kind, key, images, image]) {
    const reading = ['GET', 'HEAD'].includes(req.method);
    if (images && !image ? req.method !== 'POST' : !reading) return false;
    const access = authorizeContent(req, kind, key);
    if (!access || (access.role === 'student' && !isBoardShared(access.boardId, database))) json(res, 403, { error: 'Откройте действующую ссылку.' });
    else if (image) sendImage(req, res, access, image);
    else if (images) await addImage(req, res, access, kind);
    else json(res, 200, readBoard(access.boardId, database));
    return true;
  }

  const collection = {
    GET: (_req, res, user) => json(res, 200, { boards: store.listFreeBoards(user.id, database) }),
    POST: async (req, res, user) => json(res, 201, { board: store.createFreeBoard(await readJsonBody(req), user.id, database) }),
  };
  const single = {
    PATCH: async (req, res, user, id) => json(res, 200, { board: store.renameFreeBoard(id, await readJsonBody(req), user.id, database) }),
    DELETE: (_req, res, user, id) => {
      store.deleteFreeBoard(id, user.id, database);
      onAccessChange(id);
      json(res, 200, { deleted: true });
    },
  };
  const link = {
    POST: (_req, res, user, id) => {
      const board = store.replaceBoardLink(id, user.id, database);
      onAccessChange(id);
      json(res, 200, { board });
    },
  };

  // A guest asks for the name of the board they came to, the teacher also for its link.
  function describe(req, res, key) {
    const access = store.authorizeBoard(req, key, database);
    if (!access) { json(res, 404, { error: 'Доска не найдена. Проверьте ссылку или попросите у преподавателя новую.' }); return; }
    const board = store.findFreeBoard(access.boardId, database);
    json(res, 200, { role: access.role, board: access.role === 'teacher' ? board : { title: board.title } });
  }

  async function handleFreeBoards(req, res, [, key, isLink]) {
    if (key && !isLink && req.method === 'GET') { describe(req, res, key); return true; }
    const action = (isLink ? link : key ? single : collection)[req.method];
    if (!action) return false;
    const user = requireUser(req, res);
    if (user) await action(req, res, user, key);
    return true;
  }

  async function handle(req, res, pathname) {
    const content = pathname.match(CONTENT), board = !content && pathname.match(FREE_BOARDS);
    if (!content && !board) return false;
    try {
      return await (content ? handleContent(req, res, content) : handleFreeBoards(req, res, board));
    } catch (error) {
      if (!error.statusCode) console.error('Boards:', req.method, error);
      json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось выполнить действие с доской.' });
      return true;
    }
  }

  return { handle };
}

module.exports = { createBoardRoutes };
