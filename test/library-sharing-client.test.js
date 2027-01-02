'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { runInContext } = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

async function openLibrary(t, { role = 'admin', shared = false, showcased = false, status = 200 } = {}) {
  const dom = new JSDOM(`<body data-user-role="${role}">${read('library.html')}</body>`, { url: 'https://easyclass.test/library.html', runScripts: 'outside-only' });
  const { window } = dom;
  t.after(() => window.close());
  const lesson = { id: 'lesson-1', title: 'Travel', level: 'A2', age: '12-14', age_label: '12–14 лет', cover: '/c.webp', description: '', duration: '45 мин', skills: [], badge: null, is_shared: shared, is_showcased: showcased };
  const requests = [], copied = [], toasts = [];
  // jsdom has no popovers.
  window.HTMLElement.prototype.showPopover = window.HTMLElement.prototype.hidePopover = () => {};
  const matches = window.Element.prototype.matches;
  window.Element.prototype.matches = function (selector) { return selector === ':popover-open' ? false : matches.call(this, selector); };
  window.navigator.clipboard = { writeText: async text => { copied.push(text); } };
  // jsdom computes no grid tracks.
  window.getComputedStyle = () => ({ gridTemplateColumns: '300px' });
  Object.assign(window, {
    AppShell: { showToast: message => toasts.push(message) },
    LessonPublication: { loadProgram: async () => ({ grammar: [] }) },
    fetch: async (url, options = {}) => {
      if (options.method) {
        requests.push([options.method, url, JSON.parse(options.body)]);
        return Response.json(status === 200 ? { ok: true } : { error: 'Нет связи с базой.' }, { status });
      }
      return Response.json(url === '/api/classes' ? { classes: [] } : { lessons: url === '/api/library' ? [lesson] : [] });
    },
  });
  for (const file of ['copy-text', 'lesson-card', 'take-lesson', 'class-plan', 'lesson-program-view', 'library']) runInContext(read(`assets/${file}.js`), dom.getInternalVMContext());
  await tick();
  const { document } = window;
  assert.equal(document.querySelectorAll('.lesson-card').length, 1);
  return {
    requests, copied, toasts,
    menu: () => { document.querySelector('.lesson-menu-button').click(); return [...document.querySelectorAll('.lesson-menu button')].map(item => item.textContent); },
    choose: async label => { [...document.querySelectorAll('.lesson-menu button')].find(item => item.textContent === label).click(); await tick(); },
    hasMenu: () => Boolean(document.querySelector('.lesson-menu-button')),
    note: () => document.querySelector('.lesson-note')?.textContent ?? '',
  };
}

test('an admin opens a lesson by link, copies the link again and closes the access', async t => {
  const page = await openLibrary(t);
  assert.equal(page.note(), '');
  assert.ok(page.menu().includes('Открыть по ссылке'));
  await page.choose('Открыть по ссылке');
  assert.deepEqual(page.requests, [['PUT', '/api/library/lesson-1/sharing', { shared: true }]]);
  assert.deepEqual(page.copied, ['https://easyclass.test/library/lesson-1']);
  assert.equal(page.note(), 'Открыт по ссылке');
  assert.deepEqual(page.toasts, ['Урок открыт по ссылке, ссылка скопирована.']);

  assert.ok(!page.menu().includes('Открыть по ссылке'));
  await page.choose('Скопировать ссылку');
  assert.equal(page.copied.length, 2);
  assert.equal(page.requests.length, 1);
  page.menu();
  await page.choose('Закрыть доступ по ссылке');
  assert.deepEqual(page.requests[1], ['PUT', '/api/library/lesson-1/sharing', { shared: false }]);
  assert.equal(page.note(), '');
});

test('an admin puts a lesson on the landing page and takes it off', async t => {
  const page = await openLibrary(t);
  page.menu();
  await page.choose('Показать на главной');
  assert.deepEqual(page.requests, [['PUT', '/api/library/lesson-1/showcase', { showcased: true }]]);
  assert.equal(page.note(), 'На главной');
  // The lesson is open by its link now as well.
  assert.ok(page.menu().includes('Скопировать ссылку'));
  await page.choose('Убрать с главной');
  assert.deepEqual(page.requests[1], ['PUT', '/api/library/lesson-1/showcase', { showcased: false }]);
  assert.equal(page.note(), 'Открыт по ссылке');
});

test('closing the access takes the lesson off the landing page', async t => {
  const page = await openLibrary(t, { shared: true, showcased: true });
  page.menu();
  await page.choose('Закрыть доступ по ссылке');
  assert.equal(page.note(), '');
  assert.deepEqual(page.toasts, ['Доступ по ссылке закрыт, урок убран с главной.']);
  assert.ok(page.menu().includes('Показать на главной'));
});

test('a failed request leaves the lesson closed and says why', async t => {
  const page = await openLibrary(t, { status: 500 });
  page.menu();
  await page.choose('Открыть по ссылке');
  assert.equal(page.note(), '');
  assert.deepEqual(page.toasts, ['Нет связи с базой.']);
});

test('teachers see neither the menu nor the mark of a shared lesson', async t => {
  const page = await openLibrary(t, { role: 'teacher', shared: true });
  assert.equal(page.hasMenu(), false);
  assert.equal(page.note(), '');
});
