'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('lesson-drafts.html', 'utf8');
const source = fs.readFileSync('assets/lesson-drafts.js', 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

const published = { publication: { id: 'lesson-1', is_published: true } };
const unpublished = { publication: { id: 'lesson-1', is_published: false } };
const images = (status, completed) => ({ imageGeneration: { status, completed, total: 14, errorMessage: null } });

function draft(topic, fields = {}) {
  return {
    id: topic, topic, status: 'review', templateTitle: 'Шаблон 1', updatedAt: '2026-12-22T10:00:00.000Z',
    publication: null, generation: null, imageGeneration: null, ...fields,
  };
}

async function openDrafts(t, drafts) {
  const { window } = new JSDOM(html, { runScripts: 'outside-only' });
  window.EventSource = class { addEventListener() {} close() {} };
  t.after(() => {
    window.dispatchEvent(new window.Event('pagehide'));
    window.close();
  });
  window.fetch = async () => ({ ok: true, json: async () => ({ drafts }) });
  window.eval(source);
  await tick();
  const { document } = window;
  const texts = selector => [...document.querySelectorAll(selector)].map(element => element.textContent);
  return {
    texts,
    choose: filter => document.querySelector(`[data-filter="${filter}"]`).click(),
    openLog: topic => document.querySelector(`[aria-label="Открыть журнал генерации урока «${topic}»"]`).click(),
    wishes: () => (document.getElementById('generation-log-wishes').hidden ? null : document.getElementById('generation-log-wishes-text').textContent),
    emptyTitle: () => (document.getElementById('draft-empty').hidden ? null : document.getElementById('draft-empty-title').textContent),
  };
}

test('opens on the drafts that are not in the library and counts every filter', async t => {
  const page = await openDrafts(t, [
    draft('new'),
    draft('running', { status: 'generating' }),
    draft('broken', { status: 'failed' }),
    draft('hidden', unpublished),
    draft('live', published),
  ]);
  assert.deepEqual(page.texts('.draft-card h3'), ['new', 'running', 'broken', 'hidden']);
  assert.deepEqual(page.texts('.draft-status'), ['На проверке', 'Генерируется', 'Ошибка', 'Снят с публикации']);
  assert.deepEqual(page.texts('[data-count]'), ['4', '1', '5']);
  page.choose('library');
  assert.deepEqual(page.texts('.draft-card h3'), ['live']);
  page.choose('all');
  assert.equal(page.texts('.draft-card h3').length, 5);
});

test('a published lesson does not ask for a check but can still be edited', async t => {
  const page = await openDrafts(t, [draft('live', { ...published, ...images('completed', 14) })]);
  page.choose('library');
  assert.deepEqual(page.texts('.draft-status'), ['В библиотеке']);
  assert.deepEqual(page.texts('.draft-card__hint'), []);
  assert.deepEqual(page.texts('.draft-card__image-generation'), []);
  assert.deepEqual(page.texts('.draft-card__editor-link'), ['Открыть редактор']);
});

test('a published lesson still shows a picture generation that failed', async t => {
  const page = await openDrafts(t, [draft('live', { ...published, ...images('failed', 3) })]);
  page.choose('library');
  assert.match(page.texts('.draft-card__image-generation')[0], /Ошибка изображений · 3 из 14/);
});

test('an empty list explains why it is empty', async t => {
  const none = await openDrafts(t, []);
  assert.equal(none.emptyTitle(), 'Здесь пока нет черновиков');
  const allPublished = await openDrafts(t, [draft('live', published)]);
  assert.equal(allPublished.emptyTitle(), 'Всё разобрано');
  allPublished.choose('all');
  assert.equal(allPublished.emptyTitle(), null);
  const nothingPublished = await openDrafts(t, [draft('new')]);
  nothingPublished.choose('library');
  assert.equal(nothingPublished.emptyTitle(), 'В библиотеке пока нет ваших уроков');
});

test('the generation log shows what the teacher asked for, when they asked', async t => {
  const generation = { mode: 'ai', model: 'google/gemini-3.7-flash', status: 'completed', costUsd: 0.1 };
  const page = await openDrafts(t, [
    draft('asked', { generation, wishes: 'Слова: kettle\n<b>Аниме</b>' }),
    draft('plain', { generation, wishes: '' }),
  ]);
  page.openLog('asked');
  assert.equal(page.wishes(), 'Слова: kettle\n<b>Аниме</b>');
  page.openLog('plain');
  assert.equal(page.wishes(), null);
});
