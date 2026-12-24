'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { json, readJsonBody } = require('./http.js');
const { createLessonEditRoutes } = require('./lesson-edit-routes.js');
const { mediaPath, saveMedia } = require('./media-store.js');
const { createRateLimiter } = require('./rate-limiter.js');
const store = require('./teacher-lesson-store.js');

const PREFIX = '/api/teacher-lessons';
const LESSON = new RegExp(`^${PREFIX}/([a-f0-9-]{36})$`, 'i');
const FILE = new RegExp(`^${PREFIX}/([a-f0-9-]{36})/assets/([a-f0-9]{64}\\.(?:jpg|png|webp|mp3|wav|m4a|mp4))$`, 'i');
// Enough to change every picture of several lessons, too few to fill the disk.
const UPLOADS_PER_HOUR = 100;

// Uploads go to the media store under the hash of their bytes. A file no lesson uses any more may still be
// used by a session, so nothing is removed here: the startup sweep does it.
function createLessonFiles(mediaDirectory) {
  async function save(lessonId, extension, write) {
    const temporary = path.join(mediaDirectory, `${crypto.randomUUID()}.tmp`);
    await fs.promises.mkdir(mediaDirectory, { recursive: true });
    try {
      const written = await write(temporary);
      const name = await saveMedia(mediaDirectory, await fs.promises.readFile(temporary), extension.slice(1));
      return { src: `${store.filesPrefix(lessonId)}${name}`, written };
    } finally {
      await fs.promises.rm(temporary, { force: true });
    }
  }
  return { save, remove() {} };
}

// «Мои материалы»: the teacher's own lessons and the addresses their editor saves to.
// sendMedia(req, res, file) answers with a file whose name never gets other content.
function createTeacherLessonRoutes({ database, mediaDirectory, requireUser, sendMedia }) {
  const uploads = createRateLimiter({ limit: UPLOADS_PER_HOUR, windowMs: 60 * 60 * 1000 });
  const editRoutes = createLessonEditRoutes({
    prefix: PREFIX,
    requireUser,
    acceptsVideo: false,
    files: createLessonFiles(mediaDirectory),
    checkUpload(user) {
      if (uploads.retryAfter(user.id)) {
        throw Object.assign(new Error('Слишком много загрузок за час. Попробуйте позже.'), { statusCode: 429 });
      }
    },
    lessons: {
      open: (id, user) => store.requireTeacherLesson(id, user.id, database),
      edit: (id, user, change, uploaded) => {
        const { lesson, result } = store.editTeacherLesson(id, user.id, change, database, uploaded);
        return { payload: { lesson }, result };
      },
      readNotes: (id, user) => store.readTeacherLessonNotes(id, user.id, database),
      saveNotes: (id, user, input) => store.saveTeacherLessonNotes(id, user.id, input, database),
    },
  });

  // Either { libraryLessonId } to take a lesson from the library or { copyOf } to copy one's own.
  async function create(req, res, user) {
    const input = await readJsonBody(req);
    if (typeof input?.libraryLessonId === 'string') {
      const { lesson, created } = store.takeLibraryLesson(input.libraryLessonId, user.id, database);
      json(res, created ? 201 : 200, { lesson });
    } else if (typeof input?.copyOf === 'string') {
      json(res, 201, { lesson: store.duplicateTeacherLesson(input.copyOf, user.id, database) });
    } else {
      json(res, 400, { error: 'Не указан урок.' });
    }
  }

  const collection = {
    GET: (_req, res, user) => json(res, 200, { lessons: store.listTeacherLessons(user.id, database) }),
    POST: create,
  };
  const single = {
    GET: (_req, res, user, id) => json(res, 200, { lesson: store.requireTeacherLesson(id, user.id, database) }),
    PATCH: async (req, res, user, id) => {
      const input = await readJsonBody(req);
      json(res, 200, { lesson: store.renameTeacherLesson(id, user.id, input?.title, database) });
    },
    DELETE: (_req, res, user, id) => {
      store.deleteTeacherLesson(id, user.id, database);
      json(res, 200, { deleted: true });
    },
  };

  async function handle(req, res, pathname) {
    if (pathname !== PREFIX && !pathname.startsWith(`${PREFIX}/`)) return false;
    if (await editRoutes.handle(req, res, pathname)) return true;
    const file = pathname.match(FILE);
    const lesson = pathname.match(LESSON);
    const action = pathname === PREFIX ? collection[req.method] : lesson && single[req.method];
    const isFile = file && ['GET', 'HEAD'].includes(req.method);
    if (!action && !isFile) return false;
    const user = requireUser(req, res);
    if (!user) return true;
    if (isFile) {
      if (store.hasTeacherLessonFile(file[1], file[2], user.id, database)) sendMedia(req, res, mediaPath(mediaDirectory, file[2]));
      else json(res, 404, { error: 'Файл недоступен.' });
      return true;
    }
    try {
      await action(req, res, user, lesson?.[1]);
    } catch (error) {
      if (!error.statusCode) console.error('Teacher lessons:', req.method, pathname, error);
      json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось выполнить действие с уроком.' });
    }
    return true;
  }

  return { handle };
}

module.exports = { createTeacherLessonRoutes };
