'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const LESSON_ID = '11111111-1111-4111-8111-111111111111';
const content = () => ({ meta: { title: 'Heroes' }, stages: [{ id: 'warm-up', content: [
  { type: 'thisOrThat', id: 'choice', items: [{ id: 'one', options: [{ id: 'a' }, { id: 'b' }] }] },
  { type: 'matchWords', id: 'words', items: [{ id: 'cat' }] },
  { type: 'textReading', id: 'story' },
  { type: 'oddOneOut', id: 'odd' },
  { type: 'markdownCard', id: 'odd-answer-key', title: 'Key', text: 'a' },
  { type: 'audioPlayer', id: 'audio' },
  { type: 'videoPlayer', id: 'video', title: 'Watch', questions: [] },
] }] });

// Opens the page of the editor with a stand-in for the lesson view, which keeps the options of the blocks.
async function openEditor(t, address, answer) {
  const markup = read('lesson-editor.html').replace(/<script[^>]*><\/script>|<link[^>]*>/g, '');
  const { window } = new JSDOM(markup, { url: `http://localhost${address}`, runScripts: 'outside-only' });
  t.after(() => { window.dispatchEvent(new window.Event('pagehide')); window.close(); });
  const requests = [], redrawn = [], notes = [];
  let settings;
  Object.assign(window, {
    LessonView: { create(value) {
      settings = value;
      return { render: lesson => { settings.state.lesson = lesson; }, renderStageContent() {}, formatTime: String, redrawComponent: component => redrawn.push(component.id) };
    } },
    LessonNotes: { mount: options => notes.push({ ...options }), isDirty: () => false, flush: async () => {} },
    LessonTimer: { create: () => ({ stop() {} }) },
    fetch: async (url, { method = 'GET', headers, body } = {}) => {
      requests.push([method, url, headers?.['Content-Type']]);
      const { status = 200, ...payload } = answer(method, url, body);
      return { ok: status < 400, status, json: async () => payload };
    },
  });
  ['assets/components/component-tree.js', 'assets/lesson-editor.js', 'assets/draft-editor.js', 'assets/my-lesson-editor.js'].forEach(name => window.eval(read(name)));
  await settle();
  return {
    window, requests, redrawn, notes,
    byId: id => window.document.getElementById(id),
    exit: () => window.document.querySelector('.end-lesson').getAttribute('href'),
    options: id => settings.componentOptions(settings.state.lesson.stages[0].content.find(component => component.id === id)),
    toast: () => window.document.getElementById('lesson-toast').textContent,
  };
}

const ownLesson = fields => ({ lesson: { id: LESSON_ID, title: 'Heroes', next_session_at: null, content: content(), ...fields } });
const png = { type: 'image/png' };

test('an own lesson is edited at its own address, without a video upload or a publication', async t => {
  const page = await openEditor(t, `/my-lessons/${LESSON_ID}/edit`, () => ownLesson({ next_session_at: '2099-01-03T10:00:00.000Z' }));
  const api = `/api/teacher-lessons/${LESSON_ID}`;
  assert.deepEqual(page.requests, [['GET', api, undefined]]);
  assert.deepEqual(page.notes, [{ mode: 'draft', id: LESSON_ID, url: `${api}/notes` }]);
  assert.equal(page.exit(), '/my-lessons');
  assert.equal(page.byId('preview-lesson').getAttribute('href'), `/my-lessons/${LESSON_ID}`);
  assert.equal(page.byId('publish-lesson').hidden, true);
  assert.equal(page.byId('image-generation-banner').hidden, true);
  assert.match(page.byId('planned-note').textContent, /3 января.*урок останется прежним/);
  assert.equal(page.byId('planned-note').hidden, false);

  const video = page.options('video');
  assert.equal(video.onUpload, undefined);
  assert.equal(video.onDelete, undefined);
  assert.equal((await video.onSaveQuestions([], 'video', '')).id, 'video');

  await page.options('choice').onUpload(png, 'choice', 'one', 'b');
  await page.options('words').onDelete('words', 'cat');
  await page.options('story').onUpload(png, 'story', 'left');
  await page.options('audio').onUpload({ type: 'audio/mpeg' }, 'audio');
  assert.equal((await page.options('odd').onSave({}, 'odd')).id, 'odd');
  assert.deepEqual(page.requests.slice(1), [
    ['PUT', `${api}/video-player/video/questions`, 'application/json'],
    ['PUT', `${api}/this-or-that/choice/items/one/options/b/image`, 'image/png'],
    ['DELETE', `${api}/match-words/words/items/cat/image`, undefined],
    ['PUT', `${api}/text-readings/story/pictures/left/image`, 'image/png'],
    ['PUT', `${api}/audio-player/audio/audio`, 'audio/mpeg'],
    ['PATCH', `${api}/components/oddOneOut/odd`, 'application/json'],
  ]);
  assert.deepEqual(page.redrawn, ['odd-answer-key'], 'the key card follows its exercise');
  assert.equal(page.options('odd-answer-key').onSave, undefined, 'and has no form of its own');
});

test('a refused or a lost saving is told to the teacher and to the block', async t => {
  let answer = () => ownLesson();
  const page = await openEditor(t, `/my-lessons/${LESSON_ID}/edit`, (...request) => answer(...request));
  assert.equal(page.byId('planned-note').hidden, true);
  answer = () => ({ status: 400, error: 'Слишком большой файл.' });
  await assert.rejects(page.options('audio').onUpload({ type: 'audio/mpeg' }, 'audio'), /Слишком большой файл/);
  assert.equal(page.toast(), 'Слишком большой файл.');
  answer = () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(page.options('odd').onSave({}, 'odd'), /Не удалось сохранить изменения/);
  assert.equal(page.toast(), 'Не удалось сохранить изменения.');
});

test('a missing lesson shows the reason instead of the editor', async t => {
  const page = await openEditor(t, `/my-lessons/${LESSON_ID}/edit`, () => ({ status: 404, error: 'Урок не найден в ваших материалах.' }));
  assert.equal(page.byId('lesson-error').hidden, false);
  assert.equal(page.byId('lesson-error-message').textContent, 'Урок не найден в ваших материалах.');
  assert.equal(page.byId('lesson-error').querySelector('a').getAttribute('href'), '/my-lessons');
});

test('a preview that did not open leads back to where the person came from, not to the drafts of admins', async t => {
  const errorLink = async (address, guest) => {
    const markup = read('lesson-editor.html').replace(/<script[^>]*><\/script>|<link[^>]*>/g, '').replace('<body>', guest ? '<body data-guest>' : '<body>');
    const { window } = new JSDOM(markup, { url: `http://localhost${address}`, runScripts: 'outside-only' });
    t.after(() => window.close());
    Object.assign(window, {
      ClassPointer: { create: () => ({}) },
      LessonView: { create: () => ({}) },
      LessonTimer: { create: () => ({ stop() {} }) },
      matchMedia: () => ({ matches: false }),
      fetch: async () => ({ ok: false, json: async () => ({ error: 'Урок недоступен.' }) }),
    });
    window.eval(read('assets/lesson-preview.js'));
    await settle();
    const error = window.document.getElementById('lesson-error');
    assert.equal(error.hidden, false);
    const link = error.querySelector('a');
    return [link.textContent, link.getAttribute('href')];
  };
  assert.deepEqual(await errorLink('/library/lesson-1', true), ['На главную', '/?from=%2Flibrary%2Flesson-1']);
  assert.deepEqual(await errorLink('/library/lesson-1', false), ['В библиотеку', '/library.html']);
  assert.deepEqual(await errorLink(`/my-lessons/${LESSON_ID}`, false), ['В мои материалы', '/my-lessons']);
});

test('a draft keeps its publication and video upload, and is edited only while it is reviewed', async t => {
  let status = 'review';
  const draft = () => ({ draft: { id: LESSON_ID, status, publication: null, imageGeneration: null, content: content() } });
  const page = await openEditor(t, `/lesson-drafts/${LESSON_ID}/edit`, draft);
  assert.deepEqual(page.requests, [['GET', `/api/lesson-drafts/${LESSON_ID}`, undefined]]);
  assert.equal(page.byId('publish-lesson').hidden, false);
  assert.equal(page.byId('preview-lesson').hidden, true);
  assert.equal(page.exit(), '/lesson-drafts');
  await page.options('video').onUpload({ type: 'video/mp4' }, 'video');
  assert.deepEqual(page.requests.at(-1), ['PUT', `/api/lesson-drafts/${LESSON_ID}/video-player/video/video`, 'video/mp4']);
  status = 'generating';
  const closed = await openEditor(t, `/lesson-drafts/${LESSON_ID}/edit`, draft);
  assert.equal(closed.byId('publish-lesson').hidden, true);
  for (const id of ['choice', 'words', 'story', 'audio', 'video']) assert.equal(closed.options(id).onUpload, undefined, id);
  assert.equal(closed.options('odd').onSave, undefined);
});
