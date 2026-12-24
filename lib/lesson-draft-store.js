'use strict';

const crypto = require('crypto');
const { ageLabel } = require('./learner-profile.js');
const { publicationForDraft } = require('./library-store.js');
const { findComponentMatches } = require('../assets/components/component-tree.js');
// Составные компоненты регистрируют своих детей в ComponentTree при загрузке
// модуля. Без cardRow обходчик не увидит markdownCard внутри ряда.
require('../assets/components/card-row.js');
const { ANSWER_KEY_TYPES, applyComponentEdit, componentAnswerKey, isEditableType } = require('./draft-component-edits.js');
const { findLessonGeneration } = require('./lesson-generation-store.js');
const { findLessonImageGeneration } = require('./lesson-image-generation-store.js');
const { pendingImageSlots, resolveImageSlot, setSlotImage } = require('./lesson-image-slots.js');
const { findSystemTemplate } = require('./lesson-templates/system-templates.js');

const DRAFT_STATUSES = Object.freeze(['generating', 'review', 'published', 'failed']);
// The snapshot itself stays out of draft objects: only generation needs it.
const DRAFT_COLUMNS = `
  id, owner_admin_id, topic, inputs_json, student_age_group, student_level,
  template_id, json_extract(template_snapshot_json, '$.title') AS template_title,
  status, content_json, error_message, created_at, updated_at, published_at
`;

function draftFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    ownerAdminId: row.owner_admin_id,
    topic: row.topic,
    inputs: JSON.parse(row.inputs_json),
    ageGroup: row.student_age_group || '12-14',
    ageLabel: ageLabel(row.student_age_group || '12-14'),
    level: row.student_level || 'A2',
    template: row.template_id,
    templateTitle: row.template_title || findSystemTemplate(row.template_id)?.title || row.template_id,
    status: row.status,
    content: row.content_json ? JSON.parse(row.content_json) : null,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
  };
}

function generationSummary(generation) {
  if (!generation) return null;
  return {
    mode: generation.mode,
    model: generation.model,
    status: generation.status,
    costUsd: generation.costUsd,
    startedAt: generation.startedAt,
    completedAt: generation.completedAt,
  };
}

function attachGeneration(draft, database) {
  if (!draft) return null;
  return {
    ...draft,
    publication: publicationForDraft(draft.id, database),
    generation: generationSummary(findLessonGeneration(draft.id, database)),
    imageGeneration: findLessonImageGeneration(draft.id, database),
  };
}

function createLessonDraft({
  ownerAdminId,
  topic,
  inputs = { topic },
  ageGroup = '12-14',
  level = 'A2',
  template,
  templateSnapshot = null,
  content,
}, database) {
  const owner = database.prepare('SELECT role FROM users WHERE id = ?').get(ownerAdminId);
  if (!owner || owner.role !== 'admin') {
    const error = new Error('Черновик урока должен принадлежать администратору.');
    error.statusCode = 403;
    throw error;
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO lesson_drafts (
      id, owner_admin_id, topic, inputs_json,
      student_age_group, student_level, template_id, template_snapshot_json, status,
      content_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'generating', ?, ?, ?)
  `).run(
    id, ownerAdminId, topic, JSON.stringify(inputs), ageGroup, level, template,
    templateSnapshot === null ? null : JSON.stringify(templateSnapshot),
    content === undefined ? null : JSON.stringify(content), now, now,
  );
  return findLessonDraft(id, ownerAdminId, database);
}

function listLessonDrafts(ownerAdminId, database) {
  return database.prepare(`
    SELECT ${DRAFT_COLUMNS} FROM lesson_drafts
    WHERE owner_admin_id = ?
    ORDER BY updated_at DESC, created_at DESC
  `).all(ownerAdminId).map(draftFromRow).map(draft => attachGeneration(draft, database));
}

function findLessonDraft(id, ownerAdminId, database) {
  const draft = draftFromRow(database.prepare(`
    SELECT ${DRAFT_COLUMNS} FROM lesson_drafts WHERE id = ? AND owner_admin_id = ?
  `).get(id, ownerAdminId));
  return attachGeneration(draft, database);
}

// The template the draft is generated from: its snapshot or, for drafts created before
// snapshots, the system template.
function findLessonDraftTemplate(id, ownerAdminId, database) {
  const row = database.prepare(`
    SELECT template_id, template_snapshot_json FROM lesson_drafts WHERE id = ? AND owner_admin_id = ?
  `).get(id, ownerAdminId);
  if (!row) return null;
  if (row.template_snapshot_json) return JSON.parse(row.template_snapshot_json);
  return findSystemTemplate(row.template_id)?.definition || null;
}

function deleteLessonDraft(id, ownerAdminId, database) {
  const result = database.prepare(`
    DELETE FROM lesson_drafts WHERE id = ? AND owner_admin_id = ?
  `).run(id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик урока не найден.');
    error.statusCode = 404;
    throw error;
  }
}

function transitionLessonDraft({ id, ownerAdminId, from, to, content, errorMessage }, database) {
  const now = new Date().toISOString();
  const contentJson = content === undefined ? null : JSON.stringify(content);
  const publishedAt = to === 'published' ? now : null;
  const result = database.prepare(`
    UPDATE lesson_drafts
    SET status = ?, content_json = COALESCE(?, content_json), error_message = ?,
        updated_at = ?, published_at = COALESCE(?, published_at)
    WHERE id = ? AND owner_admin_id = ? AND status = ?
  `).run(to, contentJson, errorMessage || null, now, publishedAt, id, ownerAdminId, from);

  if (result.changes === 0) {
    const error = new Error(`Черновик нельзя перевести из статуса ${from} в ${to}.`);
    error.statusCode = 409;
    throw error;
  }
  return findLessonDraft(id, ownerAdminId, database);
}

function completeLessonDraft(id, ownerAdminId, content, database) {
  return transitionLessonDraft({
    id, ownerAdminId, from: 'generating', to: 'review', content, errorMessage: null,
  }, database);
}

function failLessonDraft(id, ownerAdminId, errorMessage, database) {
  return transitionLessonDraft({
    id, ownerAdminId, from: 'generating', to: 'failed', errorMessage,
  }, database);
}

function retryLessonDraft(id, ownerAdminId, database) {
  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts
    SET status = 'generating', error_message = NULL,
        updated_at = ?, published_at = NULL
    WHERE id = ? AND owner_admin_id = ? AND status = 'failed'
  `).run(now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Повторный запуск доступен только для черновика с ошибкой.');
    error.statusCode = 409;
    throw error;
  }
  return findLessonDraft(id, ownerAdminId, database);
}

// Rebuilds the key card of an exercise from its new answers.
function updateAnswerKey(draft, component) {
  const key = componentAnswerKey(component);
  if (!key) return;
  const cards = findComponentMatches(draft.content.stages, 'markdownCard', key.id);
  if (cards.length !== 1) {
    const error = new Error('Связанный ключ ответов отсутствует или дублируется.');
    error.statusCode = 409;
    throw error;
  }
  Object.assign(cards[0], key);
}

// The key card of an exercise changes only with the exercise.
function isLinkedAnswerKey(draft, type, componentId) {
  if (type !== 'markdownCard' || !componentId.endsWith('-answer-key')) return false;
  const exerciseId = componentId.slice(0, -'-answer-key'.length);
  return ANSWER_KEY_TYPES.some(exercise => findComponentMatches(draft.content.stages, exercise, exerciseId).length > 0);
}

// Saves the form of any block listed in draft-component-edits.js.
function updateDraftComponent({ id, ownerAdminId, type, componentId, changes }, database) {
  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = isEditableType(type) ? findComponentMatches(draft.content.stages, type, componentId) : [];
  if (matches.length !== 1) {
    const error = new Error(matches.length ? 'В черновике несколько блоков с одинаковым id.' : 'Блок не найден в черновике.');
    error.statusCode = matches.length ? 409 : 404;
    throw error;
  }
  if (isLinkedAnswerKey(draft, type, componentId)) {
    const error = new Error('Измените ответы и пояснения в связанном задании: ключ обновляется автоматически.');
    error.statusCode = 409;
    throw error;
  }
  applyComponentEdit(matches[0], changes);
  updateAnswerKey(draft, matches[0]);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateTextReadingImage({ id, ownerAdminId, componentId, side, imageSrc }, database) {
  if (!['header', 'text'].includes(side)) {
    const error = new Error('Неизвестная область изображения текста для чтения.');
    error.statusCode = 400;
    throw error;
  }
  const draft = findLessonDraft(id, ownerAdminId, database);
  if (!draft) {
    const error = new Error('Черновик урока не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (draft.status !== 'review') {
    const error = new Error('Редактировать можно только черновик на проверке.');
    error.statusCode = 409;
    throw error;
  }
  if (!draft.content || !Array.isArray(draft.content.stages)) {
    const error = new Error('Структура черновика повреждена.');
    error.statusCode = 409;
    throw error;
  }

  const pictureField = side === 'header' ? 'headerImage' : 'textImage';
  const matches = findComponentMatches(draft.content.stages, 'textReading', componentId);
  if (matches.length === 0) {
    const error = new Error('Текст для чтения не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько текстов для чтения с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  const picture = matches[0][pictureField];
  if (!picture || typeof picture !== 'object'
    || typeof picture.imagePrompt !== 'string' || !picture.imagePrompt.trim()) {
    const error = new Error('Слот изображения текста для чтения не найден.');
    error.statusCode = 404;
    throw error;
  }

  const unusedImageSrcs = setSlotImage(draft.content, picture, imageSrc);

  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик изменился и больше недоступен для редактирования.');
    error.statusCode = 409;
    throw error;
  }
  return { draft: findLessonDraft(id, ownerAdminId, database), unusedImageSrcs };
}

function updateIllustratedTextPanelImage({ id, ownerAdminId, panelId, side, imageSrc }, database) {
  if (!['leading', 'trailing'].includes(side)) {
    const error = new Error('Неизвестная сторона изображения панели.');
    error.statusCode = 400;
    throw error;
  }
  const draft = findLessonDraft(id, ownerAdminId, database);
  if (!draft) {
    const error = new Error('Черновик урока не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (draft.status !== 'review') {
    const error = new Error('Редактировать можно только черновик на проверке.');
    error.statusCode = 409;
    throw error;
  }
  if (!draft.content || !Array.isArray(draft.content.stages)) {
    const error = new Error('Структура черновика повреждена.');
    error.statusCode = 409;
    throw error;
  }

  const pictureField = side === 'leading' ? 'leadingPicture' : 'trailingPicture';
  const matches = findComponentMatches(draft.content.stages, 'illustratedTextPanel', panelId);
  if (matches.length === 0) {
    const error = new Error('Иллюстрированная текстовая панель не найдена.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько иллюстрированных текстовых панелей с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  const picture = matches[0][pictureField];
  if (!picture || typeof picture !== 'object' || typeof picture.imagePrompt !== 'string' || !picture.imagePrompt.trim()) {
    const error = new Error('Слот изображения панели не найден.');
    error.statusCode = 404;
    throw error;
  }
  const unusedImageSrcs = setSlotImage(draft.content, picture, imageSrc);

  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик изменился и больше недоступен для редактирования.');
    error.statusCode = 409;
    throw error;
  }
  return { draft: findLessonDraft(id, ownerAdminId, database), unusedImageSrcs };
}

function updateThisOrThatImage({ id, ownerAdminId, componentId, itemId, optionId, imageSrc }, database) {
  const draft = findLessonDraft(id, ownerAdminId, database);
  if (!draft) {
    const error = new Error('Черновик урока не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (draft.status !== 'review') {
    const error = new Error('Редактировать можно только черновик на проверке.');
    error.statusCode = 409;
    throw error;
  }
  if (!draft.content || !Array.isArray(draft.content.stages)) {
    const error = new Error('Структура черновика повреждена.');
    error.statusCode = 409;
    throw error;
  }

  const matches = [];
  for (const component of findComponentMatches(draft.content.stages, 'thisOrThat', componentId)) {
    if (!Array.isArray(component.items)) {
      const error = new Error('Структура This or That повреждена.');
      error.statusCode = 409;
      throw error;
    }
    for (const item of component.items) {
      if (item?.id !== itemId || !Array.isArray(item.options)) continue;
      for (const option of item.options) {
        if (option?.id === optionId) matches.push(option);
      }
    }
  }
  if (matches.length === 0) {
    const error = new Error('Вариант This or That не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько одинаковых вариантов This or That.');
    error.statusCode = 409;
    throw error;
  }
  const unusedImageSrcs = setSlotImage(draft.content, matches[0], imageSrc);

  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик изменился и больше недоступен для редактирования.');
    error.statusCode = 409;
    throw error;
  }
  return { draft: findLessonDraft(id, ownerAdminId, database), unusedImageSrcs };
}

// Components whose list items carry one picture each: { id, imagePrompt, imageSrc? }.
const ITEM_IMAGE_COMPONENT_NAMES = {
  matchWords: 'Match the Words',
  anagrams: 'Анаграммы',
  fastWords: 'Быстрые слова',
};

function updateItemImage({ id, ownerAdminId, componentType, componentId, itemId, imageSrc }, database) {
  const name = ITEM_IMAGE_COMPONENT_NAMES[componentType];
  if (!name) throw new Error(`У компонента ${componentType} нет картинок у элементов.`);
  const draft = findLessonDraft(id, ownerAdminId, database);
  if (!draft) {
    const error = new Error('Черновик урока не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (draft.status !== 'review') {
    const error = new Error('Редактировать можно только черновик на проверке.');
    error.statusCode = 409;
    throw error;
  }
  if (!draft.content || !Array.isArray(draft.content.stages)) {
    const error = new Error('Структура черновика повреждена.');
    error.statusCode = 409;
    throw error;
  }

  const matches = [];
  for (const component of findComponentMatches(draft.content.stages, componentType, componentId)) {
    if (!Array.isArray(component.items)) {
      const error = new Error(`Структура «${name}» повреждена.`);
      error.statusCode = 409;
      throw error;
    }
    for (const item of component.items) {
      if (item?.id === itemId) matches.push(item);
    }
  }
  if (matches.length === 0) {
    const error = new Error(`Элемент «${name}» не найден.`);
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error(`В черновике найдено несколько одинаковых элементов «${name}».`);
    error.statusCode = 409;
    throw error;
  }
  if (typeof matches[0].imagePrompt !== 'string' || !matches[0].imagePrompt.trim()) {
    const error = new Error(`Слот изображения «${name}» повреждён.`);
    error.statusCode = 409;
    throw error;
  }

  const unusedImageSrcs = setSlotImage(draft.content, matches[0], imageSrc);

  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик изменился и больше недоступен для редактирования.');
    error.statusCode = 409;
    throw error;
  }
  return { draft: findLessonDraft(id, ownerAdminId, database), unusedImageSrcs };
}

function findAudioPlayerMatches(draft, componentId) {
  if (!draft.content || !Array.isArray(draft.content.stages)) {
    const error = new Error('Структура черновика повреждена.');
    error.statusCode = 409;
    throw error;
  }
  const matches = findComponentMatches(draft.content.stages, 'audioPlayer', componentId);
  if (matches.length === 0) {
    const error = new Error('Аудиоплеер не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько аудиоплееров с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  return matches[0];
}

function requireReviewDraft(id, ownerAdminId, database) {
  const draft = findLessonDraft(id, ownerAdminId, database);
  if (!draft) {
    const error = new Error('Черновик урока не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (draft.status !== 'review') {
    const error = new Error('Редактировать можно только черновик на проверке.');
    error.statusCode = 409;
    throw error;
  }
  if (!draft.content || !Array.isArray(draft.content.stages)) {
    const error = new Error('Структура черновика повреждена.');
    error.statusCode = 409;
    throw error;
  }
  return draft;
}

function saveReviewDraftContent(id, ownerAdminId, draft, database) {
  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик изменился и больше недоступен для редактирования.');
    error.statusCode = 409;
    throw error;
  }
  return findLessonDraft(id, ownerAdminId, database);
}

function updateAudioPlayerAudio({ id, ownerAdminId, componentId, audioSrc }, database) {
  const draft = requireReviewDraft(id, ownerAdminId, database);
  const component = findAudioPlayerMatches(draft, componentId);
  if (typeof component.script !== 'string' || !component.script.trim()) {
    const error = new Error('Слот аудиоплеера повреждён.');
    error.statusCode = 409;
    throw error;
  }
  const previousAudioSrc = typeof component.audioSrc === 'string' ? component.audioSrc : null;
  if (audioSrc == null) delete component.audioSrc;
  else component.audioSrc = String(audioSrc);
  return { draft: saveReviewDraftContent(id, ownerAdminId, draft, database), previousAudioSrc };
}

function updateVideoPlayerQuestions({ id, ownerAdminId, componentId, questions, expectedVideoSrc }, database) {
  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = findComponentMatches(draft.content.stages, 'videoPlayer', componentId);
  if (matches.length !== 1) throw Object.assign(new Error('Видеоплеер не найден.'), { statusCode: 404 });
  const component = matches[0];
  if (!component.videoSrc || component.videoSrc !== expectedVideoSrc) throw Object.assign(new Error('Видео изменилось. Откройте редактор заново.'), { statusCode: 409 });
  try {
    if (!Array.isArray(questions)) throw new Error('Ожидался список вопросов.');
    component.questions = require('../assets/components/video-player.js').normalizeVideoQuestions(questions, component.durationMs);
  } catch (error) { error.statusCode = 400; throw error; }
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateVideoPlayerVideo({ id, ownerAdminId, componentId, videoSrc, durationMs }, database) {
  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = findComponentMatches(draft.content.stages, 'videoPlayer', componentId);
  if (matches.length !== 1) throw Object.assign(new Error('Видеоплеер не найден.'), { statusCode: 404 });
  const component = matches[0];
  const previousVideoSrc = component.videoSrc;
  if (videoSrc !== undefined) {
    component.questions = [];
    if (durationMs !== undefined) component.durationMs = durationMs;
    else delete component.durationMs;
    if (videoSrc === null) delete component.videoSrc;
    else component.videoSrc = videoSrc;
    return { draft: saveReviewDraftContent(id, ownerAdminId, draft, database), previousVideoSrc };
  }
  return { draft, previousVideoSrc };
}

function publishLessonDraft(id, ownerAdminId, database) {
  return transitionLessonDraft({
    id, ownerAdminId, from: 'review', to: 'published', errorMessage: null,
  }, database);
}

// One picture per prompt: the image goes into every slot still waiting for this prompt.
function installGeneratedImage({ id, ownerAdminId, prompt, imageSrc }, database) {
  const draft = findLessonDraft(id, ownerAdminId, database);
  if (!draft) {
    const error = new Error('Черновик урока не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (draft.status !== 'review' || !draft.content) {
    return { installed: false, reason: 'draft-unavailable', draft };
  }
  const waiting = pendingImageSlots(draft.content).filter(slot => slot.prompt === prompt);
  if (waiting.length === 0) return { installed: false, reason: 'slot-changed', draft };
  for (const slot of waiting) resolveImageSlot(draft.content, slot.path).imageSrc = String(imageSrc);
  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts
    SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) return { installed: false, reason: 'draft-changed', draft };
  return { installed: true, reason: null, draft: findLessonDraft(id, ownerAdminId, database) };
}

module.exports = {
  DRAFT_STATUSES,
  completeLessonDraft,
  createLessonDraft,
  deleteLessonDraft,
  failLessonDraft,
  findLessonDraft,
  findLessonDraftTemplate,
  installGeneratedImage,
  listLessonDrafts,
  publishLessonDraft,
  retryLessonDraft,
  updateAudioPlayerAudio,
  updateVideoPlayerVideo,
  updateVideoPlayerQuestions,
  updateDraftComponent,
  updateItemImage,
  updateIllustratedTextPanelImage,
  updateTextReadingImage,
  updateThisOrThatImage,
};
