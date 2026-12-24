'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { describeControls, previewLessonTemplate } = require('../lib/lesson-template-editor.js');
const { findSystemTemplate } = require('../lib/lesson-templates/system-templates.js');

const html = fs.readFileSync('lesson-template-editor.html', 'utf8');
const scripts = [...html.matchAll(/<script src="\/([^"]+)" defer>/g)].map(([, path]) => fs.readFileSync(path, 'utf8'));
const PREVIEW_DELAY = 300;
const GAME = 'target-vocabulary-describe-and-guess';

// The editor page with a copy of Template 1 open on Target Vocabulary. The previews are
// the server's own; `settle` lets the pending one arrive.
async function openEditor(t) {
  const { window } = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/lesson-templates/copy#target-vocabulary' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => window.close());
  window.setTimeout = setTimeout;
  window.clearTimeout = clearTimeout;
  window.structuredClone = value => window.JSON.parse(JSON.stringify(value));
  window.matchMedia = () => ({ matches: false, addEventListener() {} });
  window.confirm = () => true;
  window.ResizeObserver = class { observe() {} };
  window.scrollTo = () => {};
  window.scrollBy = () => {};
  window.Element.prototype.scrollIntoView = () => {};
  const { definition } = findSystemTemplate('template-1');
  const template = { id: 'copy', title: 'Copy', description: '', system: false, systemTemplateId: 'template-1', revision: 1, definition };
  window.fetch = async (url, { body } = {}) => {
    let payload = { template };
    if (url === '/api/template-controls') payload = describeControls();
    if (url === '/api/lesson-templates/preview') payload = previewLessonTemplate(JSON.parse(body));
    return { ok: true, json: async () => window.JSON.parse(JSON.stringify(payload)) };
  };
  const flush = async () => { for (let step = 0; step < 3; step += 1) await new Promise(resolve => setImmediate(resolve)); };
  for (const script of scripts) window.eval(script);
  await flush();

  const { document } = window;
  const frame = id => document.querySelector(`.template-block[data-block-id="${id}"]`);
  const click = (root, text) => [...root.querySelectorAll('button')].find(item => item.textContent === text).click();
  return {
    window,
    document,
    frame,
    click,
    panel: document.getElementById('block-panel'),
    type(input, value) {
      input.focus();
      input['value' in input ? 'value' : 'textContent'] = value;
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    },
    async settle() {
      t.mock.timers.tick(PREVIEW_DELAY);
      await flush();
    },
  };
}

const DELETED = 'target-vocabulary-sentence-starters-card';
const editRules = page => {
  page.click(page.frame(GAME), '✎');
  const step = page.frame(GAME).querySelector('[aria-label="Правило 1"]');
  page.type(step, 'Pick a word.');
  return step;
};
const deleteBlock = (page, id) => {
  page.frame(id).click();
  page.click(page.panel, 'Удалить блок');
  assert.equal(page.frame(id), null);
};
const panelField = (page, label) => [...page.panel.querySelectorAll('label')]
  .find(item => item.textContent.startsWith(label)).querySelector('input, textarea');
const cardTitle = page => page.frame(GAME).querySelector('.describe-and-guess__title')?.textContent;

test('«Вернуть» after a deletion keeps the unsaved text of the open block editors', async t => {
  const page = await openEditor(t);
  const step = editRules(page);
  const note = page.frame('target-vocabulary-extra-explanation-card');
  page.click(note, '✎');
  const title = note.querySelector('[aria-label="Заголовок карточки"]');
  page.type(title, 'Draft title');

  deleteBlock(page, DELETED);
  page.click(page.document.getElementById('lesson-toast'), 'Вернуть');
  await page.settle();
  assert.ok(page.frame(DELETED));
  assert.ok(step.isConnected);
  assert.equal(step.value, 'Pick a word.');
  assert.ok(title.isConnected);
  assert.equal(title.textContent, 'Draft title');
  assert.equal(page.document.getElementById('template-subtitle').textContent, 'Копия · есть несохранённые изменения');
});

test('«Вернуть» from another stage asks before it closes an open block editor', async t => {
  const page = await openEditor(t);
  deleteBlock(page, DELETED);
  page.document.getElementById('template-stages').querySelectorAll('button')[0].click();
  const prompt = page.frame('warm-up-your-turn-card');
  page.click(prompt, '✎');
  const title = prompt.querySelector('[aria-label="Заголовок карточки"]');
  page.type(title, 'Draft title');

  const undo = () => page.click(page.document.getElementById('lesson-toast'), 'Вернуть');
  page.window.confirm = () => false;
  undo();
  assert.ok(title.isConnected);
  page.window.confirm = () => true;
  undo();
  assert.equal(title.isConnected, false);
  assert.ok(page.frame(DELETED));
});

test('discarding the changes of the template closes the open block editors', async t => {
  const page = await openEditor(t);
  const step = editRules(page);
  deleteBlock(page, DELETED);
  page.document.getElementById('template-discard').click();
  await page.settle();
  assert.ok(page.frame(DELETED));
  assert.equal(step.isConnected, false);
  assert.equal(page.document.getElementById('template-subtitle').textContent, 'Копия · все изменения сохранены');
});

test('a cancelled block editor shows what changed in the panel meanwhile', async t => {
  const page = await openEditor(t);
  page.frame(GAME).click();
  editRules(page);
  page.type(panelField(page, 'Заголовок'), 'Guess it!');
  await page.settle();
  page.click(page.frame(GAME), 'Отмена');
  await page.settle();
  assert.equal(cardTitle(page), 'Guess it!');
});

test('an open block editor without changes stays while the panel is edited', async t => {
  const page = await openEditor(t);
  page.frame(GAME).click();
  page.click(page.frame(GAME), '✎');
  const step = page.frame(GAME).querySelector('[aria-label="Правило 1"]');
  page.type(panelField(page, 'Заголовок'), 'Guess it!');
  await page.settle();
  assert.ok(step.isConnected);

  page.type(step, 'Pick a word.');
  page.click(page.frame(GAME), 'Сохранить');
  await page.settle();
  await page.settle();
  assert.equal(cardTitle(page), 'Guess it!');
  assert.equal(page.frame(GAME).querySelector('.describe-and-guess__steps li').textContent, 'Pick a word.');
});
