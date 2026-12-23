'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { renderClassModalKit } = require('../lib/class-modal-kit.js');

const SCRIPTS = ['choice-chips', 'class-invite', 'schedule-calendar', 'class-plan', 'class-modal']
  .map(name => fs.readFileSync(require.resolve(`../assets/${name}.js`), 'utf8'));
const LESSONS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((title, index) => ({
  id: `lesson-${index + 1}`, title, description: '', level: 'A2', age: '12-14', age_label: '12–14 лет',
  grammar_point: null, cover: '/cover.webp', revision: index + 1, is_published: true,
}));

// Opens the window on its second step, for a class that has a level and age.
async function openPicker(t, options = {}, respond = () => ({ status: 200, body: {} })) {
  const { markup } = await renderClassModalKit();
  const dom = new JSDOM(`<body>${markup}</body>`, { url: 'http://localhost/schedule', runScripts: 'outside-only', pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const { window } = dom;
  const posted = [];
  let lessons = LESSONS;
  const responses = {
    '/api/classes': () => ({ classes: [{ id: 'club', name: 'Club', level: 'A2', age: '12-14', age_label: '12–14 лет', invitePath: '/join/club' }] }),
    '/api/classes/club/sessions': () => ({ sessions: [] }),
    '/api/library': () => ({ lessons }),
    '/assets/lesson-program.json': () => ({ grammar: [{ key: 'to-be', level: 'A2' }] }),
  };
  window.fetch = async (url, init) => {
    if (init?.method !== 'POST') return { ok: true, status: 200, json: async () => responses[url]() };
    posted.push(JSON.parse(init.body));
    const { status, body } = respond();
    return { ok: status < 400, status, json: async () => body };
  };
  // jsdom has neither modal dialogs nor scrolling.
  window.HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  window.Element.prototype.scrollIntoView = () => {};
  SCRIPTS.forEach(script => window.eval(script));
  const settle = () => new Promise(resolve => setTimeout(resolve, 10));
  window.ClassModal.open({ classId: 'club', ...options });
  await settle();
  const byId = id => window.document.getElementById(id);
  return {
    window, byId, posted, settle,
    setLessons: next => { lessons = next; },
    cards: () => [...window.document.querySelectorAll('.recommendation-card')],
    titles: () => [...window.document.querySelectorAll('.recommendation-card h3')].map(title => title.textContent),
    search(text) {
      byId('class-lesson-search').value = text;
      byId('class-lesson-search').dispatchEvent(new window.Event('input'));
    },
  };
}

test('the choice survives a search that hides the chosen card, and that lesson is saved', async t => {
  const page = await openPicker(t);
  const { byId } = page;
  assert.equal(byId('chosen-lesson').hidden, false);
  assert.equal(byId('chosen-lesson-title').textContent, 'Пока не выбран');
  assert.equal(byId('chosen-lesson-link').hidden, true);
  assert.equal(byId('attach-lesson-button').disabled, true);

  page.cards()[1].click();
  assert.equal(byId('chosen-lesson-title').textContent, 'Two');
  assert.equal(byId('chosen-lesson-link').getAttribute('href'), '/library/lesson-2');
  assert.equal(byId('chosen-lesson-link').target, '_blank');

  page.search('six');
  assert.deepEqual(page.titles(), ['Six']);
  assert.equal(byId('chosen-lesson-title').textContent, 'Two');
  assert.equal(byId('attach-lesson-button').disabled, false);

  byId('attach-lesson-button').click();
  await page.settle();
  assert.equal(page.posted[0].lessonId, 'lesson-2');
  assert.equal(page.posted[0].expectedRevision, 2);
});

test('a lesson picked in the library comes first and already chosen', async t => {
  const page = await openPicker(t, { lessonId: 'lesson-6' });
  assert.deepEqual(page.titles(), ['Six', 'One', 'Two', 'Three']);
  assert.equal(page.cards()[0].getAttribute('aria-checked'), 'true');
  assert.equal(page.byId('chosen-lesson-title').textContent, 'Six');
  assert.equal(page.byId('attach-lesson-button').disabled, false);
});

test('a lesson that is no longer published cannot stay chosen', async t => {
  const page = await openPicker(t, { lessonId: 'gone' });
  assert.equal(page.byId('chosen-lesson-title').textContent, 'Пока не выбран');
  assert.equal(page.byId('attach-lesson-button').disabled, true);
});

test('a lesson changed meanwhile drops the choice and reloads the list', async t => {
  const page = await openPicker(t, {}, () => ({ status: 409, body: { error: 'Урок изменился.' } }));
  page.cards()[0].click();
  page.setLessons(LESSONS.slice(1));
  page.byId('attach-lesson-button').click();
  await page.settle();
  assert.equal(page.byId('class-error').textContent, 'Урок изменился.');
  assert.deepEqual(page.titles(), ['Two', 'Three', 'Four', 'Five']);
  assert.equal(page.byId('chosen-lesson-title').textContent, 'Пока не выбран');
  assert.equal(page.byId('attach-lesson-button').disabled, true);
});

test('arrows move from the focused card even when the chosen one is hidden', async t => {
  const page = await openPicker(t);
  page.cards()[3].click();
  page.search('t'); // Two and Three
  assert.deepEqual(page.titles(), ['Two', 'Three']);
  const [first, second] = page.cards();
  first.focus();
  first.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
  assert.equal(page.window.document.activeElement, second);
  assert.equal(page.byId('chosen-lesson-title').textContent, 'Three');
});
