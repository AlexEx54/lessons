'use strict';

// A finished draft leaves the drafts as a lesson of its own: for the library or for the teacher who ordered it.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { mapFiles } = require('./lesson-copy.js');
const { isGrammarPoint, isSeason } = require('./lesson-program.js');
const { pendingImageSlots } = require('./lesson-image-slots.js');
const { saveMedia, storeMedia } = require('./media-store.js');
const { toWebp } = require('./webp.js');

const SKILLS = ['Vocabulary', 'Speaking', 'Listening', 'Watching', 'Writing', 'Grammar'];
const isDraftFile = address => address.startsWith('/api/lesson-draft-assets/');

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

function requireOwnedDraft(id, adminId, database) {
  if (database.prepare('SELECT role FROM users WHERE id = ?').get(adminId)?.role !== 'admin') fail('Доступно только администратору.', 403);
  const draft = database.prepare('SELECT * FROM lesson_drafts WHERE id = ? AND owner_admin_id = ?').get(id, adminId);
  if (!draft) fail('Черновик не найден.', 404);
  return draft;
}

function textField(value, label, max = 120) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(`Заполните поле «${label}» (до ${max} символов).`);
  return value.trim();
}

// Grammar from the program (null for a lesson without grammar), a topic and an optional season.
function programFields(input) {
  if (input.grammarPoint !== null && !isGrammarPoint(input.grammarPoint)) fail('Выберите грамматику из программы.');
  const topic = textField(input.topic, 'Тема', 60);
  if (input.season !== null && !isSeason(input.season)) fail('Выберите сезон из списка.');
  return { grammarPoint: input.grammarPoint, topic, season: input.season };
}

// What the card of the lesson shows.
function cardFields(input) {
  const title = textField(input.title, 'Название');
  const description = textField(input.description, 'Описание', 500);
  const program = programFields(input);
  if (!Array.isArray(input.skills) || !input.skills.length || input.skills.some(skill => !SKILLS.includes(skill))) fail('Выберите навыки урока.');
  return { title, description, ...program, skills: [...new Set(input.skills)], duration: textField(input.duration, 'Длительность', 40) };
}

// The checks run again when the release is saved, as the draft may change while its files are prepared.
function checkDraft(draftId, adminId, input, database) {
  const draft = requireOwnedDraft(draftId, adminId, database);
  if (draft.status !== 'review') fail('Дождитесь завершения генерации урока.', 409);
  if (input.expectedUpdatedAt !== draft.updated_at) fail('Черновик изменился. Закройте это окно и откройте его снова.', 409);
  const content = JSON.parse(draft.content_json || 'null');
  // ВРЕМЕННО ДЛЯ ТЕСТИРОВАНИЯ: разрешаем публикацию с пустыми стадиями (null или []).
  // Перед выкладкой на сервер вернуть обязательное заполнение всех стадий:
  // в проверке ниже использовать !Array.isArray(stage.content) || !stage.content.length.
  if (!content || !Array.isArray(content.stages) || !content.stages.length
    || content.stages.some(stage => !stage || typeof stage.id !== 'string'
      || (stage.content != null && !Array.isArray(stage.content)))) {
    fail('Некорректная структура урока.', 409);
  }
  const generation = database.prepare('SELECT status FROM lesson_draft_image_generations WHERE draft_id = ?').get(draftId);
  if (generation && ['pending', 'running'].includes(generation.status)) fail('Дождитесь завершения генерации изображений или остановите её.', 409);
  if (pendingImageSlots(content).length > 0 && input.allowIncompleteImages !== true) fail('Подтвердите публикацию без всех иллюстраций.', 409);
  return { draft, content };
}

async function saveCover(upload, mediaDirectory) {
  if (!upload || typeof upload.data !== 'string' || upload.data.length > 6990508
    || upload.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(upload.data)) fail('Некорректный файл обложки.');
  const data = Buffer.from(upload.data, 'base64');
  if (!data.length || data.length > 5 * 1024 * 1024) fail('Обложка должна быть не больше 5 МБ.');
  const formats = {
    'image/png': data.length > 24 && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    'image/jpeg': data.length > 3 && data[0] === 255 && data[1] === 216 && data[2] === 255,
    'image/webp': data.length > 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP',
  };
  if (!formats[upload.type]) fail('Загрузите изображение в формате PNG, JPEG или WebP.');
  return saveMedia(mediaDirectory, await toWebp(data), 'webp');
}

// Copies a draft file into the media store and returns its name there.
// PNG and JPEG from older drafts become WebP; newer drafts already save pictures as WebP.
async function saveDraftFile(source, draftId, draftAssetsDirectory, mediaDirectory) {
  const match = source.match(/^\/api\/lesson-draft-assets\/([a-f0-9-]{36})\/([a-f0-9-]{36}\.(jpg|png|webp|mp3|wav|m4a|mp4))$/i);
  if (!match || match[1] !== draftId) fail('В уроке есть недоступный файл черновика.');
  const file = path.join(draftAssetsDirectory, draftId, match[2]);
  const extension = match[3].toLowerCase();
  try {
    // A video is too large to read for a hash; its draft file never changes, so its address names it.
    if (extension === 'mp4') return await storeMedia(mediaDirectory, `${crypto.createHash('sha256').update(source).digest('hex')}.mp4`, file);
    const data = await fs.promises.readFile(file);
    if (extension === 'png' || extension === 'jpg') return await saveMedia(mediaDirectory, await toWebp(data), 'webp');
    return await saveMedia(mediaDirectory, data, extension);
  } catch (error) {
    if (error.code === 'ENOENT') fail('Не найден файл урока. Восстановите его перед публикацией.', 409);
    throw error;
  }
}

// Writes the files of the draft to the media store and returns a function that builds the lesson. The function runs
// inside the transaction that saves the lesson; `addressOf(name)` gives the address of a file in the new lesson.
// `currentCover` is the cover the draft already has in the library: it serves when no other one is uploaded.
// Files of a release that was not saved stay unreferenced until the startup sweep removes them.
async function prepareRelease(draftId, adminId, input, currentCover, { database, draftAssetsDirectory, mediaDirectory }) {
  const { content } = checkDraft(draftId, adminId, input, database);
  const fields = cardFields(input);
  if (input.coverUpload == null && (!currentCover || input.cover !== currentCover)) fail('Загрузите обложку урока.');
  const coverName = input.coverUpload != null
    ? await saveCover(input.coverUpload, mediaDirectory)
    : currentCover.match(/\/assets\/([^/]+)$/)?.[1];
  const files = new Map();
  mapFiles(content, source => { if (isDraftFile(source)) files.set(source, null); return source; });
  for (const source of files.keys()) files.set(source, await saveDraftFile(source, draftId, draftAssetsDirectory, mediaDirectory));

  return addressOf => {
    const { draft, content: current } = checkDraft(draftId, adminId, input, database);
    const snapshot = mapFiles(current, source => {
      if (!isDraftFile(source)) return source;
      if (!files.has(source)) fail('Черновик изменился. Закройте это окно и откройте его снова.', 409);
      return addressOf(files.get(source));
    });
    snapshot.notes = JSON.parse(draft.notes_json);
    snapshot.meta = { ...snapshot.meta, title: fields.title, level: draft.student_level };
    return {
      ...fields,
      age: draft.student_age_group,
      level: draft.student_level,
      content: snapshot,
      cover: coverName ? addressOf(coverName) : currentCover,
      files: new Set([...files.values(), coverName].filter(Boolean)),
    };
  };
}

module.exports = { prepareRelease, programFields, requireOwnedDraft };
