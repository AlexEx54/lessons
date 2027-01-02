'use strict';

const crypto = require('crypto');
const { ageLabel } = require('./learner-profile.js');
const { publicationForDraft } = require('./library-store.js');
const { findLessonGeneration } = require('./lesson-generation-store.js');
const { findLessonImageGeneration } = require('./lesson-image-generation-store.js');
const { pendingImageSlots, resolveImageSlot } = require('./lesson-image-slots.js');
const { findSystemTemplate } = require('./lesson-templates/system-templates.js');

const DRAFT_STATUSES = Object.freeze(['generating', 'review', 'published', 'failed']);
// The snapshot itself stays out of draft objects: only generation needs it.
const DRAFT_COLUMNS = `
  id, owner_admin_id, topic, inputs_json, wishes, student_age_group, student_level,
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
    wishes: row.wishes,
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
  wishes = '',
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
      id, owner_admin_id, topic, inputs_json, wishes,
      student_age_group, student_level, template_id, template_snapshot_json, status,
      content_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'generating', ?, ?, ?)
  `).run(
    id, ownerAdminId, topic, JSON.stringify(inputs), wishes, ageGroup, level, template,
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

// An owned draft whose content may be edited; refuses any other.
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

// Applies one of the changes from lesson-content-edits.js and saves the draft.
// `result` is what the change returned.
function editLessonDraft(id, ownerAdminId, change, database) {
  const { content } = requireReviewDraft(id, ownerAdminId, database);
  const result = change(content);
  database.prepare(`
    UPDATE lesson_drafts SET content_json = ?, updated_at = ? WHERE id = ? AND owner_admin_id = ?
  `).run(JSON.stringify(content), new Date().toISOString(), id, ownerAdminId);
  return { draft: findLessonDraft(id, ownerAdminId, database), result };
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
  editLessonDraft,
  failLessonDraft,
  findLessonDraft,
  findLessonDraftTemplate,
  installGeneratedImage,
  listLessonDrafts,
  publishLessonDraft,
  requireReviewDraft,
  retryLessonDraft,
};
