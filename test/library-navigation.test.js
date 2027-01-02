'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { createDocument } = require('./helpers/lesson-dom.js');
const ClassPlan = require('../assets/class-plan.js');
const sources = ['../assets/lesson-card.js', '../assets/take-lesson.js', '../assets/lesson-program-view.js', '../assets/library.js'].map(file => fs.readFileSync(require.resolve(file), 'utf8'));

async function openLibrary(search = '', saved = null) {
  const document = createDocument();
  const byId = document.getElementById;
  const create = document.createElement;
  const levels = ['A1', 'B1'].map(value => Object.assign(create('button'), { dataset: { value } }));
  const views = ['all', 'program'].map(view => Object.assign(create('button'), { dataset: { view } }));
  document.querySelectorAll = selector => selector.includes('data-view') ? views : levels;
  document.createDocumentFragment = () => create('div');
  let scrolled;
  // The DOM helper doesn't parse the HTML of program rows or lesson cards.
  document.createElement = tag => {
    const node = create(tag);
    if (tag === 'li') {
      node.append(Object.assign(create('div'), { className: 'program-row__lessons' }));
      node.scrollIntoView = () => { scrolled = node; };
    }
    if (tag === 'article') node.querySelector = () => create('button');
    return node;
  };
  const grammar = ['First', 'Second'].map(title => ({ key: title, title, level: 'B1' }));
  const lessons = grammar.map(point => ({ id: point.key, title: point.title, level: 'B1', age: 'adults', grammar_point: point.key, skills: [] }));
  const responses = {
    '/api/library': { lessons },
    '/api/teacher-lessons': { lessons: [] },
    '/api/classes': { classes: [{ id: 'club', name: 'Club', level: 'B1', age: 'adults' }] },
    '/api/classes/club/sessions': { sessions: [{ library_lesson_id: 'First', grammar_point: 'First', held: false, scheduled_at: '2099-01-01' }] },
  };
  let order;
  const window = {
    LessonOrder: { openWith: draft => { order = { ...draft }; } },
    ClassPlan, LessonPublication: { loadProgram: async () => ({ grammar }) },
    location: new URL('/library.html' + search, 'http://localhost'),
    history: { replaceState: (_, title, url) => { window.location = url; } },
    localStorage: { getItem: () => JSON.stringify(saved), setItem: (_, value) => { saved = JSON.parse(value); } },
  };
  const context = vm.createContext({
    window, document, URL, URLSearchParams, Option: function Option() {},
    fetch: async url => ({ ok: true, json: async () => responses[url] }),
    getComputedStyle: () => ({ gridTemplateColumns: '300px' }), requestAnimationFrame: fn => fn(),
  });
  sources.forEach(source => vm.runInContext(source, context));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(byId('library-error').hidden, true);
  return {
    byId, scrolled, order: () => order,
    find: value => byId('lesson-search').listeners.input[0]({ target: { value } }), saved: () => saved, search: () => window.location.search,
    view: () => views.find(button => button.getAttribute('aria-pressed') === 'true').dataset.view,
    level: () => levels.find(button => button.classList.contains('chip--active'))?.dataset.value,
    switchTo: view => byId('library-views').listeners.click[0]({ target: { closest: () => views.find(button => button.dataset.view === view) } }),
  };
}

test('a class link opens its level and scrolls past a planned topic without changing library preferences', async () => {
  for (const saved of [null, { view: 'all', tab: 'A1' }, { view: 'program', tab: 'A1' }]) {
    const page = await openLibrary('?class=club', saved);
    assert.equal(page.view(), 'program');
    assert.equal(page.level(), 'B1');
    assert.equal(page.byId('library-class-select').value, 'club');
    assert.equal(page.scrolled, page.byId('program').children[1]);
    assert.match(page.scrolled.innerHTML, /<h3>Second<\/h3>/);
    assert.equal(page.saved(), saved);
  }
});

test('the list is the default and an explicit switch back to it survives a reload with a class', async () => {
  const page = await openLibrary();
  assert.equal(page.view(), 'all');
  page.switchTo('program');
  assert.equal((await openLibrary('', page.saved())).view(), 'program');
  const linked = await openLibrary('?class=club', page.saved());
  linked.switchTo('all');
  assert.equal(linked.saved().view, 'all');
  const reload = await openLibrary(linked.search(), linked.saved());
  assert.equal(reload.view(), 'all');
  assert.equal(reload.byId('library-class-select').value, 'club');
  assert.equal(reload.scrolled, undefined);
});

test('an unknown class falls back to the ordinary library', async () => {
  const page = await openLibrary('?class=missing');
  assert.equal(page.view(), 'all');
  assert.equal(page.search(), '');
  assert.equal(page.byId('library-class-hint').hidden, true);
});

test('welcome links open the requested view without overwriting the saved one', async () => {
  for (const [view, other] of [['program', 'all'], ['all', 'program']]) {
    const saved = { view: other, tab: 'B1' };
    const page = await openLibrary('?view=' + view, saved);
    assert.equal(page.view(), view);
    assert.equal(page.saved(), saved);
    page.switchTo(other);
    assert.equal(page.search(), '');
    assert.equal((await openLibrary(page.search(), page.saved())).view(), other);
  }
});

test('a search offers to order the lesson: loudly without results, quietly under them', async () => {
  const page = await openLibrary();
  const shown = () => ['empty-state', 'order-hint', 'program-empty'].filter(id => !page.byId(id).hidden);
  assert.deepEqual(shown(), []);
  page.find('first');
  assert.deepEqual(shown(), ['order-hint']);
  page.find(' космос ');
  assert.deepEqual(shown(), ['empty-state']);
  page.byId('order-missing').click();
  assert.deepEqual(page.order(), { level: null, age: null, wishes: 'Ищу урок: космос. ' });
  page.switchTo('program');
  assert.equal(page.byId('empty-state').hidden, true);
  assert.equal(page.byId('order-hint').hidden, true);
  page.switchTo('all');
  page.find('');
  assert.deepEqual(shown(), []);
});

test('an order from the search takes the level and age of the chosen class', async () => {
  const page = await openLibrary('?class=club&view=all');
  page.find('second');
  page.byId('order-other').click();
  assert.deepEqual(page.order(), { level: 'B1', age: 'adults', wishes: 'Ищу урок: second. ' });
});
