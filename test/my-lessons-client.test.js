'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const lesson = (id, fields = {}) => ({
  id, source_lesson_id: 'superhero', title: 'Heroes', level: 'A1', age_label: '9–11 лет', grammar_title: null, topic: null, season_label: null,
  description: 'About heroes', skills: ['Speaking'], duration: '45 мин', cover: '/cover.webp', updated_at: '2020-03-01T10:00:00.000Z', next_session_at: null, ...fields,
});

// jsdom has neither dialogs nor popovers, so both are reduced to what the page relies on.
function openPage(html, scripts, answer) {
  const { window } = new JSDOM(`<body>${html}</body>`, { url: 'http://localhost/my-lessons', runScripts: 'outside-only' });
  const requests = [], toasts = [];
  Object.assign(window.HTMLDialogElement.prototype, { showModal() { this.open = true; }, close() { this.open = false; } });
  const matches = window.Element.prototype.matches;
  window.Element.prototype.matches = function (selector) { return selector === ':popover-open' ? false : matches.call(this, selector); };
  Object.assign(window.HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  window.AppShell = { showToast: message => toasts.push(message) };
  window.fetch = async (url, { method = 'GET', body } = {}) => {
    requests.push([method, url, body && JSON.parse(body)]);
    const { status = 200, ...payload } = answer(method, url, body && JSON.parse(body));
    return { ok: status < 400, status, json: async () => payload };
  };
  scripts.forEach(name => window.eval(read(name)));
  return { window, document: window.document, requests, toasts };
}

async function openMyLessons(answer) {
  const page = openPage(read('my-lessons.html'), ['assets/lesson-card.js', 'assets/my-lessons.js'], answer);
  await settle();
  const { document } = page;
  return {
    ...page,
    titles: () => [...document.querySelectorAll('.lesson-card h3')].map(node => node.textContent),
    pick(index, label) {
      document.querySelectorAll('.lesson-menu-button')[index].click();
      [...document.querySelectorAll('.lesson-menu button')].find(button => button.textContent === label).click();
    },
    byId: id => document.getElementById(`my-lessons-${id}`),
  };
}

test('an empty page offers a custom lesson and the library; a failed load can be repeated', async () => {
  let fail = true;
  const page = await openMyLessons(() => (fail ? { status: 500, error: 'Сломалось' } : { lessons: [] }));
  assert.equal(page.byId('status').textContent, 'Сломалось');
  assert.equal(page.byId('empty').hidden, true);
  fail = false;
  page.byId('retry').click();
  await settle();
  assert.equal(page.byId('status').textContent, '');
  assert.equal(page.byId('empty').hidden, false);
  assert.ok(page.byId('empty').querySelector('[data-lesson-order-open]'));
  assert.equal(page.byId('empty').querySelector('a').getAttribute('href'), '/library.html');
  assert.equal(page.byId('search-field').hidden, true);
});

test('lessons are searched, copied, renamed and deleted from their cards', async () => {
  const page = await openMyLessons((method, url, body) => {
    if (method === 'GET') return { lessons: [lesson('one', { title: '<i>Ёлка</i>', description: 'New Year', next_session_at: '2020-01-03T10:00:00.000Z' }), lesson('two')] };
    if (method === 'POST') return { lesson: lesson('three', { title: 'Heroes (копия)' }) };
    if (method === 'PATCH') return body.title === 'Плохое' ? { status: 400, error: 'Так нельзя.' } : { lesson: lesson('two', { title: body.title }) };
    return { deleted: true };
  });
  assert.deepEqual(page.titles(), ['<i>Ёлка</i>', 'Heroes']);
  assert.ok(page.document.querySelector('.my-lessons-heading [data-lesson-order-open]'));
  assert.match(page.document.querySelector('.plan-mark--planned').textContent, /^Занятие 3 января 2020/);
  const planned = [];
  page.window.ClassModal = { open: options => planned.push(options) };
  page.document.querySelectorAll('.lesson-action--primary')[1].click();
  assert.equal(planned[0].teacherLessonId, 'two');
  planned[0].onCreated();
  await settle();
  assert.deepEqual(page.requests.at(-1), ['GET', '/api/teacher-lessons', undefined], 'the card gets the date of the new session');
  const search = text => { page.byId('search').value = text; page.byId('search').dispatchEvent(new page.window.Event('input')); };
  search('елка');
  assert.deepEqual(page.titles(), ['<i>Ёлка</i>']);
  search('нет такого');
  assert.match(page.byId('status').textContent, /«нет такого» не нашлось/);

  search('hero');
  page.pick(0, 'Сделать копию');
  await settle();
  assert.deepEqual(page.requests.at(-1), ['POST', '/api/teacher-lessons', { copyOf: 'two' }]);
  assert.deepEqual(page.titles(), ['Heroes (копия)', '<i>Ёлка</i>', 'Heroes'], 'the search is cleared, so the copy is seen');

  const rename = async title => {
    page.byId('rename-input').value = title;
    page.byId('rename-dialog').querySelector('form').dispatchEvent(new page.window.Event('submit', { cancelable: true }));
    await settle();
  };
  page.pick(2, 'Переименовать');
  assert.equal(page.byId('rename-input').value, 'Heroes');
  await rename('  ');
  assert.equal(page.byId('rename-error').textContent, 'Введите название урока.');
  await rename('Плохое');
  assert.equal(page.byId('rename-error').textContent, 'Так нельзя.');
  assert.equal(page.byId('rename-dialog').open, true);
  await rename('Герои');
  assert.equal(page.byId('rename-dialog').open, false);
  assert.deepEqual(page.titles(), ['Герои', 'Heroes (копия)', '<i>Ёлка</i>']);

  page.pick(0, 'Удалить');
  assert.equal(page.byId('delete-title').textContent, 'Удалить урок «Герои»?');
  page.byId('delete-confirm').click();
  await settle();
  assert.deepEqual(page.requests.at(-1), ['DELETE', '/api/teacher-lessons/two', undefined]);
  assert.deepEqual(page.titles(), ['Heroes (копия)', '<i>Ёлка</i>']);
});

test('the library button takes a lesson once and then opens the copy', async () => {
  let fail = true;
  const page = openPage('<button id="new"></button><button id="taken"></button>', ['assets/take-lesson.js'], method => {
    if (method === 'GET') return { lessons: [lesson('copy', { source_lesson_id: 'taken' }), lesson('old', { source_lesson_id: 'taken' })] };
    return fail ? { status: 404, error: 'Урок больше недоступен в библиотеке.' } : { lesson: lesson('mine') };
  });
  const { TakeLesson } = page.window;
  const button = page.document.getElementById('new');
  await TakeLesson.load();
  TakeLesson.bind(button, 'superhero', { notify: message => page.toasts.push(message) });
  TakeLesson.bind(page.document.getElementById('taken'), 'taken', { notify() {} });
  assert.equal(page.document.getElementById('taken').textContent, 'Открыть в моих материалах');
  assert.equal(button.textContent, 'В мои материалы');
  button.click();
  await settle();
  assert.deepEqual([button.textContent, button.disabled, page.toasts.at(-1)], ['В мои материалы', false, 'Урок больше недоступен в библиотеке.']);
  fail = false;
  button.click();
  await settle();
  assert.deepEqual(page.requests.at(-1), ['POST', '/api/teacher-lessons', { libraryLessonId: 'superhero' }]);
  assert.equal(button.textContent, 'Открыть в моих материалах');
});
