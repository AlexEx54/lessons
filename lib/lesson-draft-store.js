'use strict';
const { normalizeGuidedCommunicationCards } = require('../assets/components/guided-communication-cards.js');
const { normalizeStoryCards } = require('../assets/components/story-cards.js');
const { editMessageThread } = require('../assets/components/message-thread.js');

const crypto = require('crypto');
const { ageLabel } = require('./learner-profile.js');
const { publicationForDraft } = require('./library-store.js');
const { findComponentMatches } = require('../assets/components/component-tree.js');
// Составные компоненты регистрируют своих детей в ComponentTree при загрузке
// модуля. Без cardRow обходчик не увидит markdownCard внутри ряда.
require('../assets/components/card-row.js');
const { normalizeAudioPlayer } = require('../assets/components/audio-player.js');
const { normalizeDescribeAndGuess } = require('../assets/components/describe-and-guess.js');
const { normalizeHowToPlay } = require('../assets/components/how-to-play.js');
const { normalizeGuidedRoleCards } = require('../assets/components/guided-role-cards.js');
const { normalizeSpeakingSupport } = require('../assets/components/speaking-support.js');
const { normalizeThreeTwoOne } = require('../assets/components/three-two-one.js');
const { normalizeSelfAssessment } = require('../assets/components/self-assessment.js');
const { normalizeEmbeddedActivity } = require('../assets/components/embedded-activity.js');
const { normalizeHomeworkWriting } = require('../assets/components/homework-writing.js');
const { normalizeItems: normalizeFillInBlanksItems } = require('../assets/components/fill-in-blanks.js');
const { normalizeDragWordsInText } = require('../assets/components/drag-words-in-text.js');
const { normalizeDropdownChoice } = require('../assets/components/dropdown-choice.js');
const { normalizeSentenceBuilder } = require('../assets/components/sentence-builder-model.js');
const { normalizeSentenceMatching } = require('../assets/components/sentence-matching.js');
const { normalizeCategorySort } = require('../assets/components/category-sort.js');
const { normalizeLineOrder } = require('../assets/components/line-order.js');
const { normalizeTaskCards } = require('../assets/components/task-cards-model.js');
const { normalizeSentenceCorrection, createSentenceCorrectionAnswerKey } = require('../assets/components/sentence-correction.js');
const { normalizeGapFill } = require('../assets/components/gap-fill.js');
const { normalizeCheckboxChoice } = require('../assets/components/checkbox-choice.js');
const { normalizeOddOneOut, createOddOneOutAnswerKey } = require('../assets/components/odd-one-out.js');
const { normalizeFactOrMyth, createFactOrMythAnswerKey } = require('../assets/components/fact-or-myth.js');
const { normalizeMultipleChoice } = require('../assets/components/multiple-choice.js');
const { normalizeMarkdownCard } = require('../assets/components/markdown-card.js');
const { normalizeTeacherNoteBlock } = require('../assets/components/teacher-note-block.js');
const { normalizePersonalizedQuestions } = require('../assets/components/personalized-questions.js');
const { normalizeMiniSituation } = require('../assets/components/mini-situation.js');
const { normalizeTextReading } = require('../assets/components/text-reading.js');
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

// A Teacher's Notes sub-block as the draft keeps it: checked by the component, no empty tip.
function storedTeacherNoteBlock(block) {
  let normalized;
  try {
    normalized = normalizeTeacherNoteBlock({ ...block, type: 'teacherNoteBlock' });
  } catch (_error) {
    const error = new Error('Подблок Teacher’s Notes содержит недопустимые изменения.');
    error.statusCode = 400;
    throw error;
  }
  const { tip, ...rest } = normalized;
  return tip ? { ...rest, tip } : rest;
}

// `blocks` changes existing sub-blocks (a `tip` of null takes the tip away), `addedBlocks`
// go after the retained ones.
function updateTeacherNote({ id, ownerAdminId, noteId, text, retainedBlockIds, blocks, addedBlocks }, database) {
  const hasTextChange = text !== undefined;
  const normalizedText = typeof text === 'string' ? text.trim() : '';
  if (retainedBlockIds !== undefined && !Array.isArray(retainedBlockIds)) {
    const error = new Error('Список подблоков Teacher’s Notes должен быть массивом.');
    error.statusCode = 400;
    throw error;
  }
  if (Array.isArray(retainedBlockIds)
    && (retainedBlockIds.some(value => typeof value !== 'string' || !value.trim())
      || new Set(retainedBlockIds).size !== retainedBlockIds.length)) {
    const error = new Error('Список подблоков Teacher’s Notes содержит некорректные или повторяющиеся id.');
    error.statusCode = 400;
    throw error;
  }
  if ((blocks !== undefined && !Array.isArray(blocks)) || (addedBlocks !== undefined && !Array.isArray(addedBlocks))) {
    const error = new Error('Изменения подблоков Teacher’s Notes должны быть массивом.');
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

  const matches = findComponentMatches(draft.content.stages, 'teacherNote', noteId);

  if (matches.length === 0) {
    const error = new Error('Teacher’s Notes не найдена.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Teacher’s Notes с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  const note = matches[0];
  if (note.blocks != null && !Array.isArray(note.blocks)) {
    const error = new Error('Структура Teacher’s Notes повреждена.');
    error.statusCode = 409;
    throw error;
  }
  const existingBlocks = note.blocks || [];
  const existingIds = new Set();
  for (const block of existingBlocks) {
    if (!block || typeof block.id !== 'string' || existingIds.has(block.id)) {
      const error = new Error('Структура Teacher’s Notes повреждена.');
      error.statusCode = 409;
      throw error;
    }
    existingIds.add(block.id);
  }
  const updatesById = new Map();
  for (const update of blocks || []) {
    if (!update || typeof update !== 'object' || typeof update.id !== 'string'
      || typeof update.title !== 'string' || typeof update.text !== 'string'
      || updatesById.has(update.id)) {
      const error = new Error('Изменение подблока Teacher’s Notes имеет некорректный формат.');
      error.statusCode = 400;
      throw error;
    }
    updatesById.set(update.id, update);
  }
  const updatedBlocks = new Map();
  for (const [blockId, update] of updatesById) {
    const existing = existingBlocks.find(block => block.id === blockId);
    if (!existing) {
      const error = new Error('Подблок Teacher’s Notes содержит недопустимые изменения.');
      error.statusCode = 400;
      throw error;
    }
    const { icon, titleColor, tip } = update;
    updatedBlocks.set(blockId, storedTeacherNoteBlock({
      ...existing,
      title: update.title,
      text: update.text,
      ...(icon !== undefined && { icon }),
      ...(titleColor !== undefined && { titleColor }),
      ...(tip !== undefined && { tip }),
    }));
  }
  const newBlocks = (addedBlocks || []).map(storedTeacherNoteBlock);
  const newIds = newBlocks.map(block => block.id);
  if (newIds.some(blockId => existingIds.has(blockId)) || new Set(newIds).size !== newIds.length) {
    const error = new Error('Новый подблок Teacher’s Notes повторяет id другого подблока.');
    error.statusCode = 400;
    throw error;
  }
  const retainedIds = retainedBlockIds === undefined ? [...existingIds] : retainedBlockIds;
  if (retainedIds.some(blockId => !existingIds.has(blockId))) {
    const error = new Error('Teacher’s Notes содержит неизвестный подблок.');
    error.statusCode = 400;
    throw error;
  }
  const retainedSet = new Set(retainedIds);
  const nextBlocks = [
    ...existingBlocks.filter(block => retainedSet.has(block.id)).map(block => updatedBlocks.get(block.id) || block),
    ...newBlocks,
  ];
  const nextText = hasTextChange ? normalizedText : (typeof note.text === 'string' ? note.text.trim() : '');
  if (!nextText && nextBlocks.length === 0) {
    const message = existingBlocks.length === 0
      ? 'Содержимое Teacher’s Notes не может быть пустым.'
      : 'Teacher’s Notes должна содержать текст или хотя бы один подблок.';
    const error = new Error(message);
    error.statusCode = 400;
    throw error;
  }

  if (hasTextChange) {
    if (normalizedText) note.text = normalizedText;
    else delete note.text;
  }
  if (nextBlocks.length > 0) note.blocks = nextBlocks;
  else delete note.blocks;
  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts
    SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик изменился и больше недоступен для редактирования.');
    error.statusCode = 409;
    throw error;
  }
  return findLessonDraft(id, ownerAdminId, database);
}

function updateMarkdownCard({ id, ownerAdminId, componentId, title, text, sections, icon, accentColor, studentVisibility }, database) {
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

  const matches = findComponentMatches(draft.content.stages, 'markdownCard', componentId);

  if (matches.length === 0) {
    const error = new Error('Карточка не найдена.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько карточек с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  if (componentId.endsWith('-answer-key')
    && ['oddOneOut', 'factOrMyth', 'sentenceCorrection'].some(type => findComponentMatches(draft.content.stages, type, componentId.slice(0, -'-answer-key'.length)).length)) {
    const error = new Error('Измените ответы и пояснения в связанном задании: ключ обновляется автоматически.');
    error.statusCode = 409;
    throw error;
  }
  const component = matches[0];
  const sectioned = Array.isArray(component.sections);
  if ((sectioned && (!Array.isArray(sections) || text != null))
    || (!sectioned && (sections != null || typeof text !== 'string'))) {
    const error = new Error('Формат содержимого карточки нельзя изменить через редактор.');
    error.statusCode = 400;
    throw error;
  }

  // The look is optional: a field left out keeps the card's own.
  const look = Object.fromEntries(Object.entries({ icon, accentColor, studentVisibility }).filter(([, value]) => value !== undefined));
  let normalized;
  try {
    normalized = normalizeMarkdownCard(sectioned
      ? { ...component, ...look, title, sections }
      : { ...component, ...look, title, text });
  } catch (validationError) {
    const error = new Error(`Заголовок и содержимое карточки не могут быть пустыми или некорректными: ${validationError.message}`);
    error.statusCode = 400;
    throw error;
  }
  component.title = normalized.title;
  component.icon = normalized.icon;
  component.accentColor = normalized.accentColor;
  component.studentVisibility = normalized.studentVisibility;
  if (sectioned) component.sections = normalized.sections;
  else component.text = normalized.text;
  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts
    SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик изменился и больше недоступен для редактирования.');
    error.statusCode = 409;
    throw error;
  }
  return findLessonDraft(id, ownerAdminId, database);
}

function updateFillInBlanks({ id, ownerAdminId, componentId, items }, database) {
  let normalizedItems;
  try {
    normalizedItems = normalizeFillInBlanksItems(items);
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректные предложения Fill in the Blanks.');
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

  const matches = findComponentMatches(draft.content.stages, 'fillInBlanks', componentId);
  if (matches.length === 0) {
    const error = new Error('Fill in the Blanks не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Fill in the Blanks с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].items = normalizedItems;
  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts
    SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик изменился и больше недоступен для редактирования.');
    error.statusCode = 409;
    throw error;
  }
  return findLessonDraft(id, ownerAdminId, database);
}

function updateDragWordsInText({ id, ownerAdminId, componentId, title, instruction, words, text }, database) {
  let normalized;
  try {
    normalized = normalizeDragWordsInText({
      type: 'dragWordsInText',
      id: componentId,
      title,
      instruction,
      words,
      text,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Drag Words in Text.');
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

  const matches = findComponentMatches(draft.content.stages, 'dragWordsInText', componentId);
  if (matches.length === 0) {
    const error = new Error('Drag Words in Text не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Drag Words in Text с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].title = normalized.title;
  matches[0].instruction = normalized.instruction;
  matches[0].words = normalized.words;
  matches[0].text = normalized.text;
  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts
    SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик изменился и больше недоступен для редактирования.');
    error.statusCode = 409;
    throw error;
  }
  return findLessonDraft(id, ownerAdminId, database);
}

function updateDropdownChoice({ id, ownerAdminId, componentId, title, instruction, text, choices }, database) {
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
  const matches = findComponentMatches(draft.content.stages, 'dropdownChoice', componentId);
  if (matches.length === 0) {
    const error = new Error('Dropdown Choice не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Dropdown Choice с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  const component = matches[0];
  let normalized;
  try {
    normalized = normalizeDropdownChoice({
      ...component, title, instruction, text, choices,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Dropdown Choice.');
    error.statusCode = 400;
    throw error;
  }
  Object.assign(component, normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateGapFill({ id, ownerAdminId, componentId, title, instruction, text, gaps }, database) {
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
  const matches = findComponentMatches(draft.content.stages, 'gapFill', componentId);
  if (matches.length === 0) {
    const error = new Error('Gap Fill не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Gap Fill с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  const component = matches[0];
  let normalized;
  try {
    normalized = normalizeGapFill({
      ...component, title, instruction, text, gaps,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Gap Fill.');
    error.statusCode = 400;
    throw error;
  }
  Object.assign(component, normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateSentenceCorrection({ id, ownerAdminId, componentId, title, instruction, items }, database) {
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
  const matches = findComponentMatches(draft.content.stages, 'sentenceCorrection', componentId);
  if (matches.length === 0) {
    const error = new Error('Sentence Correction не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Sentence Correction с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  const component = matches[0];
  let normalized;
  try {
    normalized = normalizeSentenceCorrection({
      ...component, title, instruction, items,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Sentence Correction.');
    error.statusCode = 400;
    throw error;
  }
  if (normalized.items.length !== component.items.length
    || normalized.items.some((item, index) => item.id !== component.items[index].id)) {
    throw Object.assign(new Error('Нельзя изменить id или порядок предложений.'), { statusCode: 400 });
  }
  const key = createSentenceCorrectionAnswerKey(normalized);
  const keys = findComponentMatches(draft.content.stages, 'markdownCard', key.id);
  if (keys.length !== 1) throw Object.assign(new Error('Связанный ключ отсутствует или дублируется.'), { statusCode: 409 });
  Object.assign(keys[0], key);
  Object.assign(component, normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}


function updateSentenceMatching({ id, ownerAdminId, componentId, title, instruction, items }, database) {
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
  const matches = findComponentMatches(draft.content.stages, 'sentenceMatching', componentId);
  if (matches.length === 0) {
    const error = new Error('Sentence Matching не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Sentence Matching с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  const component = matches[0];
  let normalized;
  try {
    normalized = normalizeSentenceMatching({
      ...component, title, instruction, items,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Sentence Matching.');
    error.statusCode = 400;
    throw error;
  }
  if (normalized.items.length !== component.items.length
    || normalized.items.some((item, index) => item.id !== component.items[index].id)) {
    throw Object.assign(new Error('Нельзя изменить id или порядок предложений.'), { statusCode: 400 });
  }
  Object.assign(component, normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}


function updateCategorySort({ id, ownerAdminId, componentId, title, instruction, categories, items }, database) {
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
  const matches = findComponentMatches(draft.content.stages, 'categorySort', componentId);
  if (matches.length === 0) {
    const error = new Error('Задание «Разложи по группам» не найдено.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько заданий «Разложи по группам» с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  const component = matches[0];
  let normalized;
  try {
    normalized = normalizeCategorySort({
      ...component, title, instruction, categories, items,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректное задание «Разложи по группам».');
    error.statusCode = 400;
    throw error;
  }
  Object.assign(component, normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}


function updateLineOrder({ id, ownerAdminId, componentId, title, instruction, speakers, lines }, database) {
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
  const matches = findComponentMatches(draft.content.stages, 'lineOrder', componentId);
  if (matches.length === 0) {
    const error = new Error('Задание «Расставь по порядку» не найдено.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько заданий «Расставь по порядку» с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  const component = matches[0];
  let normalized;
  try {
    // The look stays as generated; a story has no speakers to send.
    normalized = normalizeLineOrder({
      ...component, title, instruction, ...(speakers === undefined ? {} : { speakers }), lines,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректное задание «Расставь по порядку».');
    error.statusCode = 400;
    throw error;
  }
  Object.assign(component, normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}


function updateTaskCards({ id, ownerAdminId, componentId, instruction, items, help }, database) {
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
  const matches = findComponentMatches(draft.content.stages, 'taskCards', componentId);
  if (matches.length === 0) {
    const error = new Error('Карточки с заданиями не найдены.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько блоков карточек с заданиями с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  const component = matches[0];
  const normalized = normalizeTaskCards({ ...component, instruction, items, help });
  // Without `help` the cards are saved without Student Help, so the old one must not stay.
  delete component.help;
  Object.assign(component, normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}


function updateSentenceBuilder({ id, ownerAdminId, componentId, title, instruction, items, hintsEnabled, completionText }, database) {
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
  const matches = findComponentMatches(draft.content.stages, 'sentenceBuilder', componentId);
  if (matches.length === 0) {
    const error = new Error('Sentence Builder не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Sentence Builder с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  const component = matches[0];
  let normalized;
  try {
    normalized = normalizeSentenceBuilder({
      ...component, title, instruction, items, hintsEnabled, completionText,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Sentence Builder.');
    error.statusCode = 400;
    throw error;
  }
  Object.assign(component, normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}


function updatePersonalizedQuestions({ id, ownerAdminId, componentId, title, instruction, items }, database) {
  let normalized;
  try {
    normalized = normalizePersonalizedQuestions({
      type: 'personalizedQuestions',
      id: componentId,
      title,
      instruction,
      items,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Personalised Questions.');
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

  const matches = findComponentMatches(draft.content.stages, 'personalizedQuestions', componentId);
  if (matches.length === 0) {
    const error = new Error('Personalised Questions не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Personalised Questions с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].title = normalized.title;
  matches[0].instruction = normalized.instruction;
  matches[0].items = normalized.items;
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

function updateMultipleChoice({ id, ownerAdminId, componentId, title, instruction, items }, database) {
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

  const matches = findComponentMatches(draft.content.stages, 'multipleChoice', componentId);
  if (matches.length === 0) {
    const error = new Error('Multiple Choice не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Multiple Choice с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  let normalized;
  try {
    normalized = normalizeMultipleChoice({
      type: 'multipleChoice',
      ...(matches[0].mode ? { mode: matches[0].mode } : {}),
      id: componentId,
      title,
      instruction,
      items,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Multiple Choice.');
    error.statusCode = 400;
    throw error;
  }

  matches[0].title = normalized.title;
  matches[0].instruction = normalized.instruction;
  matches[0].items = normalized.items;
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

function updateOddOneOut({ id, ownerAdminId, componentId, title, instruction, items }, database) {
  let normalized;
  try {
    normalized = normalizeOddOneOut({
      type: 'oddOneOut',
      id: componentId,
      title,
      instruction,
      items,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Odd One Out.');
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

  const matches = findComponentMatches(draft.content.stages, 'oddOneOut', componentId);
  if (matches.length === 0) {
    const error = new Error('Odd One Out не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Odd One Out с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  const key = createOddOneOutAnswerKey(normalized);
  const keys = findComponentMatches(draft.content.stages, 'markdownCard', key.id);
  if (keys.length !== 1) {
    const error = new Error('Связанный ключ ответов отсутствует или дублируется.');
    error.statusCode = 409;
    throw error;
  }
  Object.assign(keys[0], key);
  matches[0].title = normalized.title;
  matches[0].instruction = normalized.instruction;
  matches[0].items = normalized.items;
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

function updateFactOrMyth({ id, ownerAdminId, componentId, title, instruction, items }, database) {
  let normalized;
  try {
    normalized = normalizeFactOrMyth({
      type: 'factOrMyth',
      id: componentId,
      title,
      instruction,
      items,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Fact or Myth.');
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

  const matches = findComponentMatches(draft.content.stages, 'factOrMyth', componentId);
  if (matches.length === 0) {
    const error = new Error('Fact or Myth не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Fact or Myth с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  const key = createFactOrMythAnswerKey(normalized);
  const keys = findComponentMatches(draft.content.stages, 'markdownCard', key.id);
  if (keys.length !== 1) {
    const error = new Error('Связанный ключ ответов отсутствует или дублируется.');
    error.statusCode = 409;
    throw error;
  }
  Object.assign(keys[0], key);
  matches[0].title = normalized.title;
  matches[0].instruction = normalized.instruction;
  matches[0].items = normalized.items;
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

function updateCheckboxChoice({ id, ownerAdminId, componentId, title, instruction, items }, database) {
  let normalized;
  try {
    normalized = normalizeCheckboxChoice({
      type: 'checkboxChoice',
      id: componentId,
      title,
      instruction,
      items,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Checkbox Choice.');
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

  const matches = findComponentMatches(draft.content.stages, 'checkboxChoice', componentId);
  if (matches.length === 0) {
    const error = new Error('Checkbox Choice не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Checkbox Choice с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].title = normalized.title;
  matches[0].instruction = normalized.instruction;
  matches[0].items = normalized.items;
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

function updateDescribeAndGuess({ id, ownerAdminId, componentId, title, instruction, items, howToPlay }, database) {
  let normalized;
  try {
    normalized = normalizeDescribeAndGuess({
      type: 'describeAndGuess',
      id: componentId,
      title,
      instruction,
      items,
      howToPlay,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Describe and Guess.');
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

  const matches = findComponentMatches(draft.content.stages, 'describeAndGuess', componentId);
  if (matches.length === 0) {
    const error = new Error('Describe and Guess не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Describe and Guess с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].title = normalized.title;
  matches[0].instruction = normalized.instruction;
  matches[0].items = normalized.items;
  matches[0].howToPlay = normalized.howToPlay;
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

function updateHowToPlay({ id, ownerAdminId, componentId, title, steps, tip }, database) {
  let normalized;
  try {
    normalized = normalizeHowToPlay({
      type: 'howToPlay',
      id: componentId,
      title,
      steps,
      tip: tip || undefined,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный How to Play.');
    error.statusCode = 400;
    throw error;
  }

  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = findComponentMatches(draft.content.stages, 'howToPlay', componentId);
  if (matches.length === 0) {
    const error = new Error('How to Play не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько How to Play с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].title = normalized.title;
  matches[0].steps = normalized.steps;
  if (normalized.tip) matches[0].tip = normalized.tip;
  else delete matches[0].tip;
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateGuidedRoleCards({ id, ownerAdminId, componentId, roles }, database) {
  let normalized;
  try {
    normalized = normalizeGuidedRoleCards({
      type: 'guidedRoleCards',
      id: componentId,
      roles,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректные role cards.');
    error.statusCode = 400;
    throw error;
  }

  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = findComponentMatches(draft.content.stages, 'guidedRoleCards', componentId);
  if (matches.length === 0) {
    const error = new Error('Role cards не найдены.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько role cards с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].roles = normalized.roles;
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateSpeakingSupport({ id, ownerAdminId, componentId, title, sections }, database) {
  let normalized;
  try {
    normalized = normalizeSpeakingSupport({
      type: 'speakingSupport',
      id: componentId,
      title,
      sections,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Speaking Support.');
    error.statusCode = 400;
    throw error;
  }

  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = findComponentMatches(draft.content.stages, 'speakingSupport', componentId);
  if (matches.length === 0) {
    const error = new Error('Speaking Support не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Speaking Support с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].title = normalized.title;
  matches[0].sections = normalized.sections;
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateThreeTwoOne({ id, ownerAdminId, componentId, steps }, database) {
  let normalized;
  try {
    normalized = normalizeThreeTwoOne({
      type: 'threeTwoOne',
      id: componentId,
      steps,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный 3–2–1.');
    error.statusCode = 400;
    throw error;
  }

  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = findComponentMatches(draft.content.stages, 'threeTwoOne', componentId);
  if (matches.length === 0) {
    const error = new Error('3–2–1 не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько 3–2–1 с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].steps = normalized.steps;
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateHomeworkWriting({ id, ownerAdminId, componentId, title, instruction, task, minWords, maxWords }, database) {
  let normalized;
  try {
    normalized = normalizeHomeworkWriting({
      type: 'homeworkWriting', id: componentId, title, instruction, task, minWords, maxWords,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректное домашнее задание.');
    error.statusCode = 400;
    throw error;
  }

  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = findComponentMatches(draft.content.stages, 'homeworkWriting', componentId);
  if (matches.length !== 1) {
    const error = new Error(matches.length ? 'В черновике несколько домашних заданий с одинаковым id.' : 'Домашнее задание не найдено.');
    error.statusCode = matches.length ? 409 : 404;
    throw error;
  }

  Object.assign(matches[0], normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateSelfAssessment({ id, ownerAdminId, componentId, title }, database) {
  let normalized;
  try {
    normalized = normalizeSelfAssessment({
      type: 'selfAssessment',
      id: componentId,
      title,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Self-assessment.');
    error.statusCode = 400;
    throw error;
  }

  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = findComponentMatches(draft.content.stages, 'selfAssessment', componentId);
  if (matches.length === 0) {
    const error = new Error('Self-assessment не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Self-assessment с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].title = normalized.title;
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

// The editor sends every field of the block: an optional one it sends as null is cleared.
function updateEmbeddedActivity({ id, ownerAdminId, componentId, title, instruction, src, aspectRatio }, database) {
  let normalized;
  try {
    normalized = normalizeEmbeddedActivity({ type: 'embeddedActivity', id: componentId, title, instruction, src, aspectRatio });
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }

  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = findComponentMatches(draft.content.stages, 'embeddedActivity', componentId);
  if (matches.length !== 1) {
    const error = new Error(matches.length
      ? 'В черновике несколько упражнений с сайта с одинаковым id.' : 'Упражнение с сайта не найдено.');
    error.statusCode = matches.length ? 409 : 404;
    throw error;
  }

  const [component] = matches;
  for (const key of ['instruction', 'src', 'aspectRatio']) delete component[key];
  Object.assign(component, normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateMessageThread({ id, ownerAdminId, componentId, title, people, messages }, database) {
  const draft = requireReviewDraft(id, ownerAdminId, database);
  const matches = findComponentMatches(draft.content.stages, 'messageThread', componentId);
  if (matches.length !== 1) {
    const error = new Error(matches.length
      ? 'В черновике несколько переписок с одинаковым id.' : 'Переписка не найдена.');
    error.statusCode = matches.length ? 409 : 404;
    throw error;
  }

  const [component] = matches;
  let normalized;
  try {
    normalized = editMessageThread(component, { title, people, messages });
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
  Object.assign(component, normalized);
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
}

function updateTaskPrompt({ id, ownerAdminId, promptId, title, text, support }, database) {
  const normalizeTitle = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  const normalizedTitle = normalizeTitle(title);
  const normalizedText = typeof text === 'string' ? text.trim() : '';
  if (!normalizedTitle || !normalizedText) {
    const error = new Error('Заголовок и текст блока задания не могут быть пустыми.');
    error.statusCode = 400;
    throw error;
  }

  let normalizedSupport = null;
  if (support != null) {
    const supportTitle = typeof support === 'object' ? normalizeTitle(support.title) : '';
    const supportText = typeof support === 'object' && typeof support.text === 'string'
      ? support.text.trim() : '';
    if (!supportTitle || !supportText) {
      const error = new Error('Заголовок и текст дополнительной секции не могут быть пустыми.');
      error.statusCode = 400;
      throw error;
    }
    normalizedSupport = { title: supportTitle, text: supportText };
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

  const matches = findComponentMatches(draft.content.stages, 'taskPrompt', promptId);
  if (matches.length === 0) {
    const error = new Error('Блок задания не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько блоков задания с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  if (matches[0].variant !== 'followUp') {
    const error = new Error('Вариант блока задания не поддерживается.');
    error.statusCode = 409;
    throw error;
  }

  matches[0].title = normalizedTitle;
  matches[0].text = normalizedText;
  if (normalizedSupport) matches[0].support = normalizedSupport;
  else delete matches[0].support;

  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE lesson_drafts
    SET content_json = ?, updated_at = ?
    WHERE id = ? AND owner_admin_id = ? AND status = 'review'
  `).run(JSON.stringify(draft.content), now, id, ownerAdminId);
  if (result.changes === 0) {
    const error = new Error('Черновик изменился и больше недоступен для редактирования.');
    error.statusCode = 409;
    throw error;
  }
  return findLessonDraft(id, ownerAdminId, database);
}

function updatePanelByType({
  id, ownerAdminId, panelId, text, backgroundColor, accentColor, showBorder, sceneLabel,
}, database, componentType, label) {
  const normalizedText = typeof text === 'string' ? text.trim() : '';
  const normalizedColor = typeof backgroundColor === 'string' ? backgroundColor.trim().toUpperCase() : '';
  const normalizedAccent = typeof accentColor === 'string' ? accentColor.trim().toUpperCase() : '';
  if (!normalizedText) {
    const error = new Error('Текст панели не может быть пустым.');
    error.statusCode = 400;
    throw error;
  }
  if (!/^#[0-9A-F]{6}$/.test(normalizedColor)) {
    const error = new Error('Цвет фона панели должен быть в формате #RRGGBB.');
    error.statusCode = 400;
    throw error;
  }
  if (componentType === 'textPanel' && accentColor != null && !/^#[0-9A-F]{6}$/.test(normalizedAccent)) {
    const error = new Error('Цвет акцента панели должен быть в формате #RRGGBB.');
    error.statusCode = 400;
    throw error;
  }
  if (componentType === 'textPanel' && showBorder != null && typeof showBorder !== 'boolean') {
    const error = new Error('Настройка рамки панели должна быть boolean.');
    error.statusCode = 400;
    throw error;
  }
  if (sceneLabel != null && typeof sceneLabel !== 'string') {
    const error = new Error('Метка панели должна быть строкой.');
    error.statusCode = 400;
    throw error;
  }
  const normalizedLabel = typeof sceneLabel === 'string' ? sceneLabel.trim() : '';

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

  const matches = findComponentMatches(draft.content.stages, componentType, panelId);
  if (matches.length === 0) {
    const error = new Error(`${label} не найдена.`);
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error(`В черновике найдено несколько компонентов «${label}» с одинаковым id.`);
    error.statusCode = 409;
    throw error;
  }

  matches[0].text = normalizedText;
  matches[0].backgroundColor = normalizedColor;
  if (componentType === 'textPanel') {
    if (accentColor != null) matches[0].accentColor = normalizedAccent;
    if (showBorder != null) matches[0].showBorder = showBorder;
  }
  // A scene or poster panel sends its label every time: an empty one removes it.
  if (sceneLabel !== undefined) {
    if (normalizedLabel && !['scene', 'poster'].includes(matches[0].layout)) {
      const error = new Error('Метка бывает только у панели с раскладкой «scene» или «poster».');
      error.statusCode = 400;
      throw error;
    }
    if (normalizedLabel) matches[0].label = normalizedLabel;
    else delete matches[0].label;
  }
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

function updateTextPanel(args, database) {
  return updatePanelByType(args, database, 'textPanel', 'Текстовая панель');
}

function updateIllustratedTextPanel({ label, ...args }, database) {
  return updatePanelByType({ ...args, sceneLabel: label }, database, 'illustratedTextPanel', 'Иллюстрированная текстовая панель');
}

function updateGuidedCommunicationCards({ id, ownerAdminId, componentId, items }, database) {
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

  const matches = findComponentMatches(draft.content.stages, 'guidedCommunicationCards', componentId);
  if (matches.length === 0) {
    const error = new Error('Карточки общения не найдены.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько заданий Guided Communication с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  const component = matches[0];
  const next = { ...component, items };
  let normalized;
  try {
    normalized = normalizeGuidedCommunicationCards(next);
    if (normalized.items.length !== component.items.length) throw new Error(`Количество карточек менять нельзя: их должно быть ${component.items.length}.`);
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
  component.items = normalized.items;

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

function updateStoryCards({ id, ownerAdminId, componentId, title, items }, database) {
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

  const matches = findComponentMatches(draft.content.stages, 'storyCards', componentId);
  if (matches.length === 0) {
    const error = new Error('Карточки историй не найдены.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько заданий с историями с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }

  const component = matches[0];
  const next = { ...component, title, items };
  let normalized;
  try {
    normalized = normalizeStoryCards(next);
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
  component.title = normalized.title;
  component.items = normalized.items;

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

function updateTextReading({ id, ownerAdminId, componentId, title, subtitle, text }, database) {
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

  const component = matches[0];
  const next = { ...component, title, text };
  if (subtitle !== undefined) next.subtitle = subtitle;
  let normalized;
  try {
    normalized = normalizeTextReading(next);
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
  component.title = normalized.title;
  component.text = normalized.text;
  if (normalized.subtitle) component.subtitle = normalized.subtitle;
  else delete component.subtitle;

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

function findMiniSituationMatches(draft, componentId) {
  if (!draft.content || !Array.isArray(draft.content.stages)) {
    const error = new Error('Структура черновика повреждена.');
    error.statusCode = 409;
    throw error;
  }
  const matches = findComponentMatches(draft.content.stages, 'miniSituation', componentId);
  if (matches.length === 0) {
    const error = new Error('Mini Situation не найден.');
    error.statusCode = 404;
    throw error;
  }
  if (matches.length > 1) {
    const error = new Error('В черновике найдено несколько Mini Situation с одинаковым id.');
    error.statusCode = 409;
    throw error;
  }
  return matches[0];
}

function updateMiniSituation({ id, ownerAdminId, componentId, title, instruction, sentenceCount }, database) {
  const draft = requireReviewDraft(id, ownerAdminId, database);
  const component = findMiniSituationMatches(draft, componentId);
  let normalized;
  try {
    normalized = normalizeMiniSituation({
      ...component,
      title,
      instruction,
      sentenceCount,
    });
  } catch (cause) {
    const error = new Error(cause.message || 'Некорректный Mini Situation.');
    error.statusCode = 400;
    throw error;
  }
  component.title = normalized.title;
  component.instruction = normalized.instruction;
  component.sentenceCount = normalized.sentenceCount;
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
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

function updateAudioPlayer({ id, ownerAdminId, componentId, title, script }, database) {
  const draft = requireReviewDraft(id, ownerAdminId, database);
  const component = findAudioPlayerMatches(draft, componentId);
  let normalized;
  try {
    normalized = normalizeAudioPlayer({
      ...component,
      title: title === undefined ? component.title : title,
      script: script === undefined ? component.script : script,
    });
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
  component.title = normalized.title;
  component.script = normalized.script;
  return saveReviewDraftContent(id, ownerAdminId, draft, database);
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
  updateTaskPrompt,
  updateTeacherNote,
  updateAudioPlayer,
  updateAudioPlayerAudio,
  updateVideoPlayerVideo,
  updateVideoPlayerQuestions,
  updateMarkdownCard,
  updateFillInBlanks,
  updateDragWordsInText,
  updateDropdownChoice,
  updateGapFill,
  updateSentenceCorrection,
  updateSentenceMatching,
  updateCategorySort,
  updateLineOrder,
  updateTaskCards,
  updateSentenceBuilder,
  updateDescribeAndGuess,
  updateHowToPlay,
  updateGuidedRoleCards,
  updateSpeakingSupport,
  updateThreeTwoOne,
  updateSelfAssessment,
  updateEmbeddedActivity,
  updateHomeworkWriting,
  updateCheckboxChoice,
  updateMultipleChoice,
  updateOddOneOut,
  updateFactOrMyth,
  updatePersonalizedQuestions,
  updateItemImage,
  updateMiniSituation,
  updateIllustratedTextPanel,
  updateIllustratedTextPanelImage,
  updateMessageThread,
  updateStoryCards,
  updateGuidedCommunicationCards,
  updateTextReading,
  updateTextReadingImage,
  updateTextPanel,
  updateThisOrThatImage,
};
