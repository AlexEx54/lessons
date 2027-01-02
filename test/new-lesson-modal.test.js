'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { renderAppPage } = require('../lib/app-shell.js');
const { LESSON_MODEL_OPTIONS } = require('../lib/ai-lesson-generator.js');

const source = fs.readFileSync('assets/app-shell.js', 'utf8');
const TEMPLATES = [
  { id: 'template-1', title: 'Шаблон 1', inputs: { topic: { label: 'Тема урока' }, grammarTopic: { label: 'Грамматика' } } },
  { id: 'template-5', title: 'Шаблон 5', inputs: { topic: { label: 'Картинка' } } },
];

async function openModal(t) {
  const html = await renderAppPage('home', { user: { displayName: 'Админ', email: 'admin@example.com', role: 'admin' } });
  const { window } = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  t.after(() => window.close());
  const sent = [];
  window.matchMedia ||= () => ({ matches: false, addEventListener() {}, addListener() {} });
  window.fetch = async (url, options = {}) => {
    if (url === '/api/lesson-drafts') {
      sent.push(JSON.parse(options.body));
      // A refusal keeps the page open.
      return { ok: false, json: async () => ({ error: 'Проверка' }) };
    }
    return { ok: true, json: async () => ({ templates: TEMPLATES }) };
  };
  window.eval(source);
  const { document } = window;
  const settle = () => new Promise(resolve => setTimeout(resolve, 5));
  document.querySelector('[data-open-new-lesson-modal]').click();
  await settle();
  const write = (id, value) => {
    const field = document.getElementById(id);
    field.value = value;
    field.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  return {
    document,
    write,
    wishes: document.getElementById('new-lesson-wishes'),
    choose: id => document.querySelector(`#new-lesson-template-list [data-value="${id}"]`).click(),
    async create() {
      document.querySelector('[data-create-lesson-draft]').click();
      await settle();
      return sent.at(-1);
    },
  };
}

test('the wishes are asked for with any template and go with the lesson', async t => {
  const page = await openModal(t);
  page.write('new-lesson-input-topic', 'Travel');
  page.write('new-lesson-input-grammarTopic', 'Past Simple');
  assert.equal((await page.create()).wishes, '');

  page.write('new-lesson-wishes', '  Слова: kettle\nАниме ');
  page.choose('template-5');
  const body = await page.create();
  assert.deepEqual([body.template, body.inputs, body.wishes], ['template-5', { topic: 'Travel' }, 'Слова: kettle\nАниме']);
});

test('a synthetic lesson takes no wishes but keeps what was typed', async t => {
  const page = await openModal(t);
  const synthetic = page.document.getElementById('new-lesson-synthetic');
  page.write('new-lesson-input-topic', 'Travel');
  page.choose('template-5');
  page.write('new-lesson-wishes', 'Аниме');
  synthetic.click();
  assert.equal(page.wishes.disabled, true);
  assert.equal((await page.create()).wishes, '');
  synthetic.click();
  assert.equal(page.wishes.disabled, false);
  assert.equal((await page.create()).wishes, 'Аниме');
});

test('the model picker lists every supported model and sends the chosen one', async t => {
  const page = await openModal(t);
  const options = [...page.document.querySelectorAll('#new-lesson-model-list [role="option"]')]
    .map(option => [option.dataset.value, option.textContent.trim()]);
  assert.deepEqual(options, Object.entries(LESSON_MODEL_OPTIONS));

  page.write('new-lesson-input-topic', 'Travel');
  page.choose('template-5');
  page.document.querySelector('#new-lesson-model-list [data-value="google/gemini-4-hydrogen"]').click();
  assert.equal((await page.create()).model, 'google/gemini-4-hydrogen');

  page.document.querySelector('#new-lesson-model-list [data-value="google/gemini-helium"]').click();
  assert.equal((await page.create()).model, 'google/gemini-helium');
});
