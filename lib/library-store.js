'use strict';

const crypto = require('node:crypto');
const { immediateTransaction } = require('./db.js');
const { prepareRelease, programFields, requireOwnedDraft } = require('./draft-release.js');
const { STAGE_IDS_COLUMN, presentCard } = require('./lesson-card.js');

const CATEGORIES = ['General English', 'Speaking', 'Grammar', 'ОГЭ / ЕГЭ'];
const BADGES = ['new', 'popular'];
// What the carousel of the landing holds comfortably, also on a phone with one lesson per page.
const SHOWCASE_LIMIT = 12;
const CARD_COLUMNS = `id, title, age, level, category, grammar_point, topic, season, description, skills_json, duration, cover, badge,
  is_published, shared_at, showcased_at, revision, published_at, updated_at, ${STAGE_IDS_COLUMN}`;

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

function card(row) {
  if (!row) return null;
  const { shared_at, showcased_at, ...lesson } = row;
  return {
    ...presentCard(lesson), is_published: Boolean(lesson.is_published), is_shared: Boolean(shared_at), is_showcased: Boolean(showcased_at),
  };
}

function listLibraryLessons(database, adminId = null) {
  return database.prepare(`SELECT ${CARD_COLUMNS}, (published_by = ?) AS can_unpublish FROM library_lessons WHERE is_published = 1 ORDER BY sort_order, published_at DESC, id`).all(adminId).map(row => ({ ...card(row), can_unpublish: Boolean(row.can_unpublish) }));
}

function listNewLibraryLessons(database) {
  return database.prepare(`SELECT ${CARD_COLUMNS} FROM library_lessons
    WHERE badge = 'new' AND is_published = 1
    ORDER BY published_at DESC, id LIMIT 12`).all().map(card);
}

// The lessons on the landing page; the one added last comes first.
function listShowcaseLessons(database) {
  return database.prepare(`SELECT ${CARD_COLUMNS} FROM library_lessons
    WHERE showcased_at IS NOT NULL AND is_published = 1
    ORDER BY showcased_at DESC, id`).all().map(card);
}

function findLibraryLesson(id, database) {
  const row = database.prepare(`SELECT ${CARD_COLUMNS}, content_json FROM library_lessons WHERE id = ? AND is_published = 1`).get(id);
  if (!row) return null;
  const { content_json, ...metadata } = row;
  return { ...card(metadata), content: JSON.parse(content_json) };
}

function publicationForDraft(draftId, database) {
  return card(database.prepare(`SELECT ${CARD_COLUMNS} FROM library_lessons WHERE source_draft_id = ?`).get(draftId));
}

function checkRevision(draftId, input, database) {
  const previous = publicationForDraft(draftId, database);
  if (input.expectedRevision !== (previous?.revision || 0)) fail('Публикация изменилась. Закройте окно и откройте его снова.', 409);
  return previous;
}

async function publishLesson(draftId, adminId, input, database, draftAssetsDirectory, mediaDirectory) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Некорректные данные публикации.');
  requireOwnedDraft(draftId, adminId, database);
  const previous = checkRevision(draftId, input, database);
  if (!CATEGORIES.includes(input.category)) fail('Выберите категорию.');
  const release = await prepareRelease(draftId, adminId, input, previous?.cover, { database, draftAssetsDirectory, mediaDirectory });

  return immediateTransaction(database, () => {
    checkRevision(draftId, input, database);
    const id = previous?.id || crypto.randomUUID();
    const lesson = release(name => `/api/library/${id}/assets/${name}`);
    const now = new Date().toISOString();
    database.prepare(`INSERT INTO library_lessons
      (id, source_draft_id, published_by, title, age, level, category, grammar_point, topic, season, description, skills_json, duration, cover, is_published, content_json, revision, published_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)
      ON CONFLICT(source_draft_id) DO UPDATE SET
      title = excluded.title, category = excluded.category, grammar_point = excluded.grammar_point,
      topic = excluded.topic, season = excluded.season, description = excluded.description,
      skills_json = excluded.skills_json, duration = excluded.duration, cover = excluded.cover,
      age = excluded.age, level = excluded.level, content_json = excluded.content_json,
      is_published = 1, revision = library_lessons.revision + 1, updated_at = excluded.updated_at
    `).run(id, draftId, adminId, lesson.title, lesson.age, lesson.level, input.category, lesson.grammarPoint, lesson.topic, lesson.season,
      lesson.description, JSON.stringify(lesson.skills), lesson.duration, lesson.cover, JSON.stringify(lesson.content), now, now);
    // Files the new version no longer uses are dropped; class sessions keep their own references.
    database.prepare('DELETE FROM library_assets WHERE lesson_id = ?').run(id);
    const insertAsset = database.prepare('INSERT INTO library_assets (lesson_id, file_name) VALUES (?, ?)');
    for (const name of lesson.files) insertAsset.run(id, name);
    return publicationForDraft(draftId, database);
  });
}

function unpublishLesson(draftId, adminId, expectedRevision, database) {
  requireOwnedDraft(draftId, adminId, database);
  const result = database.prepare(`UPDATE library_lessons SET is_published = 0, revision = revision + 1, updated_at = ?
    WHERE source_draft_id = ? AND revision = ? AND is_published = 1`).run(new Date().toISOString(), draftId, expectedRevision);
  if (!result.changes) fail('Публикация изменилась или уже скрыта. Обновите страницу.', 409);
  return publicationForDraft(draftId, database);
}

function unpublishLibraryLesson(id, adminId, expectedRevision, database) {
  if (database.prepare('SELECT role FROM users WHERE id = ?').get(adminId)?.role !== 'admin') fail('Доступно только администратору.', 403);
  const owned = database.prepare('SELECT id FROM library_lessons WHERE id = ? AND published_by = ?').get(id, adminId);
  if (!owned) fail('Публикация не найдена.', 404);
  const result = database.prepare(`UPDATE library_lessons SET is_published = 0, revision = revision + 1, updated_at = ?
    WHERE id = ? AND revision = ? AND is_published = 1`).run(new Date().toISOString(), id, expectedRevision);
  if (!result.changes) fail('Публикация изменилась или уже скрыта. Обновите страницу.', 409);
}

function setLibraryLessonBadge(id, adminId, badge, database) {
  if (database.prepare('SELECT role FROM users WHERE id = ?').get(adminId)?.role !== 'admin') fail('Доступно только администратору.', 403);
  if (badge !== null && !BADGES.includes(badge)) fail('Некорректная отметка урока.');
  const result = database.prepare('UPDATE library_lessons SET badge = ?, updated_at = ? WHERE id = ? AND is_published = 1')
    .run(badge, new Date().toISOString(), id);
  if (!result.changes) fail('Урок не найден.', 404);
}

// A shared lesson opens by its link without signing in, as long as it stays published.
// Closing the access takes the lesson off the landing page: a card there must open.
function setLibraryLessonSharing(id, adminId, shared, database) {
  if (database.prepare('SELECT role FROM users WHERE id = ?').get(adminId)?.role !== 'admin') fail('Доступно только администратору.', 403);
  if (typeof shared !== 'boolean') fail('Некорректный доступ к уроку.');
  const result = database.prepare(`UPDATE library_lessons SET shared_at = ?1, showcased_at = iif(?1 IS NULL, NULL, showcased_at)
    WHERE id = ?2 AND is_published = 1`).run(shared ? new Date().toISOString() : null, id);
  if (!result.changes) fail('Урок не найден.', 404);
}

// A lesson on the landing page is open to everyone. Taken off the page, it stays open by its link.
function setLibraryLessonShowcase(id, adminId, showcased, database) {
  if (database.prepare('SELECT role FROM users WHERE id = ?').get(adminId)?.role !== 'admin') fail('Доступно только администратору.', 403);
  if (typeof showcased !== 'boolean') fail('Некорректная отметка урока.');
  if (showcased && listShowcaseLessons(database).filter(lesson => lesson.id !== id).length >= SHOWCASE_LIMIT) {
    fail(`На главной уже ${SHOWCASE_LIMIT} уроков. Сначала уберите один из них.`, 409);
  }
  const result = database.prepare(`UPDATE library_lessons SET showcased_at = ?1, shared_at = coalesce(shared_at, ?1)
    WHERE id = ?2 AND is_published = 1`).run(showcased ? new Date().toISOString() : null, id);
  if (!result.changes) fail('Урок не найден.', 404);
}

function isLibraryLessonShared(id, database) {
  return Boolean(database.prepare('SELECT 1 FROM library_lessons WHERE id = ? AND is_published = 1 AND shared_at IS NOT NULL').get(id));
}

// Program fields describe the lesson and do not change its content, so the revision that classes rely on stays.
function setLibraryLessonProgram(id, adminId, input, database) {
  if (database.prepare('SELECT role FROM users WHERE id = ?').get(adminId)?.role !== 'admin') fail('Доступно только администратору.', 403);
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Некорректные данные урока.');
  const { grammarPoint, topic, season } = programFields(input);
  const result = database.prepare('UPDATE library_lessons SET grammar_point = ?, topic = ?, season = ?, updated_at = ? WHERE id = ? AND is_published = 1')
    .run(grammarPoint, topic, season, new Date().toISOString(), id);
  if (!result.changes) fail('Урок не найден.', 404);
  return card(database.prepare(`SELECT ${CARD_COLUMNS} FROM library_lessons WHERE id = ?`).get(id));
}

function hasLibraryAsset(id, fileName, database, ownerId = null) {
  return Boolean(database.prepare(`SELECT 1 FROM library_assets a JOIN library_lessons l ON l.id = a.lesson_id
    WHERE a.lesson_id = ? AND a.file_name = ? AND (l.is_published = 1 OR l.published_by = ?)`).get(id, fileName, ownerId));
}

// Where the files of a lesson are and which ones it has, for a copy of the lesson.
function libraryLessonFiles(id, database) {
  const find = database.prepare('SELECT 1 FROM library_assets WHERE lesson_id = ? AND file_name = ?');
  return { prefix: `/api/library/${id}/assets/`, has: name => Boolean(find.get(id, name)) };
}

module.exports = { listLibraryLessons, listNewLibraryLessons, listShowcaseLessons, findLibraryLesson, publicationForDraft, publishLesson, unpublishLesson, unpublishLibraryLesson, setLibraryLessonBadge, setLibraryLessonSharing, setLibraryLessonShowcase, isLibraryLessonShared, setLibraryLessonProgram, hasLibraryAsset, libraryLessonFiles };
