'use strict';

const { json, readImageForm, readJsonBody } = require('./http.js');
const { mediaPath, saveMedia } = require('./media-store.js');
const { toWebp } = require('./webp.js');
const { authorizeClass } = require('./class-live-store.js');
const store = require('./stash-store.js');

const PATH = /^\/api\/classes\/([a-f0-9-]{36})\/stash(?:\/(pictures)(?:\/([a-f0-9]{64}\.webp))?|\/([a-f0-9-]{36}))?$/;

// «Копилка» of a class: /api/classes/:id/stash?role=, its cards at /:cardId and its pictures at /pictures/:name.
// sendMedia(req, res, file) answers with a file whose name never gets other content.
// onChange(classId) runs after a card was added, changed or deleted.
function createStashRoutes({ database, mediaDirectory, sendMedia, onChange }) {
  const list = {
    GET: (_req, access) => ({ cards: store.listStash(access, database) }),
    POST: async (req, access) => ({ cards: store.addCards(await readJsonBody(req), access, database) }),
  };
  const card = {
    PATCH: async (req, access, id) => ({ card: store.changeCard(id, await readJsonBody(req), access, database) }),
    DELETE: (_req, access, id) => { store.deleteCard(id, access, database); return { deleted: true }; },
  };
  const pictures = {
    async POST(req, access, _id, query) {
      const { buffer, fields } = await readImageForm(req);
      const picture = await saveMedia(mediaDirectory, await toWebp(buffer), 'webp');
      return { card: store.addPicture(picture, fields, query.get('session') ?? undefined, access, database) };
    },
  };

  async function respond(req, res, [, classId, isPicture, picture, cardId]) {
    const query = new URL(req.url, 'http://localhost').searchParams, role = query.get('role');
    if (!['teacher', 'student'].includes(role)) { json(res, 400, { error: 'Укажите роль участника.' }); return; }
    const access = authorizeClass(req, classId, database, role);
    if (!access) { json(res, 403, { error: 'Откройте действующую ссылку на класс.' }); return; }
    if (picture) {
      if (req.method === 'GET' && store.hasPicture(picture, access, database)) sendMedia(req, res, mediaPath(mediaDirectory, picture));
      else json(res, 404, { error: 'Файл недоступен.' });
      return;
    }
    const action = (isPicture ? pictures : cardId ? card : list)[req.method];
    if (!action) { json(res, 405, { error: 'Действие недоступно.' }); return; }
    const result = await action(req, access, cardId, query);
    if (req.method !== 'GET') onChange(classId);
    json(res, req.method === 'POST' ? 201 : 200, result);
  }

  async function handle(req, res, pathname) {
    const match = pathname.match(PATH);
    if (!match) return false;
    try {
      await respond(req, res, match);
    } catch (error) {
      if (!error.statusCode) console.error('Stash:', req.method, error);
      json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось выполнить действие с копилкой.' });
    }
    return true;
  }

  return { handle };
}

module.exports = { createStashRoutes };
