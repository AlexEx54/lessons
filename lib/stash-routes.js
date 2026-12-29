'use strict';

const { json, readImageForm, readJsonBody } = require('./http.js');
const { mediaPath, saveMedia } = require('./media-store.js');
const { toWebp } = require('./webp.js');
const { authorizeClass } = require('./class-live-store.js');
const store = require('./stash-store.js');

const PATH = /^\/api\/classes\/([a-f0-9-]{36})\/stash(?:\/(pictures)(?:\/([a-f0-9]{64}\.webp))?|\/([a-f0-9-]{36})(\/answer)?)?$/;

// «Копилка» of a class: /api/classes/:id/stash?role=, its cards at /:cardId, the answers of the review at /:cardId/answer
// and the pictures at /pictures/:name.
// sendMedia(req, res, file) answers with a file whose name never gets other content.
// onChange(classId, role) runs after a change; `role` names those who need to know, everybody without it.
function createStashRoutes({ database, mediaDirectory, sendMedia, onChange }) {
  const stash = {
    GET: (_req, access) => store.readStash(access, database),
    PATCH: async (req, access) => store.setLock(await readJsonBody(req), access, database),
    POST: async (req, access) => store.addCards(await readJsonBody(req), access, database),
    DELETE: async (req, access) => store.deleteCards(await readJsonBody(req), access, database),
  };
  const card = {
    PATCH: async (req, access, id) => { store.changeCard(id, await readJsonBody(req), access, database); return { changed: true }; },
  };
  const answer = {
    POST: async (req, access, id) => store.answerCard(id, await readJsonBody(req), access, database),
  };
  const pictures = {
    async POST(req, access, _id, query) {
      const { buffer, fields } = await readImageForm(req);
      // Before the picture takes any work or space.
      store.assertCanAdd(access, database);
      const picture = await saveMedia(mediaDirectory, await toWebp(buffer), 'webp');
      return store.addPicture(picture, fields, query.get('session') ?? undefined, access, database);
    },
  };

  async function respond(req, res, [, classId, isPicture, picture, cardId, isAnswer]) {
    const query = new URL(req.url, 'http://localhost').searchParams, role = query.get('role');
    if (!['teacher', 'student'].includes(role)) { json(res, 400, { error: 'Укажите роль участника.' }); return; }
    const access = authorizeClass(req, classId, database, role);
    if (!access) { json(res, 403, { error: 'Откройте действующую ссылку на класс.' }); return; }
    if (picture) {
      if (req.method === 'GET' && store.hasPicture(picture, access, database)) sendMedia(req, res, mediaPath(mediaDirectory, picture));
      else json(res, 404, { error: 'Файл недоступен.' });
      return;
    }
    const action = (isPicture ? pictures : isAnswer ? answer : cardId ? card : stash)[req.method];
    if (!action) { json(res, 405, { error: 'Действие недоступно.' }); return; }
    const result = await action(req, access, cardId, query);
    // An answer tells the student nothing new and concerns nobody but the teacher.
    if (req.method !== 'GET') onChange(classId, isAnswer ? 'teacher' : undefined);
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
