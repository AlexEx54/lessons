'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { renderClassModalKit } = require('../lib/class-modal-kit.js');

const SCRIPTS = ['choice-chips', 'schedule-calendar', 'class-plan', 'lesson-program-view', 'class-modal']
  .map(name => fs.readFileSync(require.resolve(`../assets/${name}.js`), 'utf8'));
const GRAMMAR = [
  { key: 'to-be', level: 'A1', title: 'to be', hint: '' },
  { key: 'past-simple', level: 'A2', title: 'Past Simple', hint: '' },
  { key: 'going-to', level: 'A2', title: 'going to', hint: '' },
  { key: 'modals', level: 'B1', title: 'Modals', hint: '' },
];
const LESSONS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((title, index) => ({
  id: `lesson-${index + 1}`, title, description: '', level: 'A2', age: '12-14', age_label: '12–14 лет',
  grammar_point: null, cover: '/cover.webp', revision: index + 1, is_published: true,
}));
// The first point of A2 is held, so the next one is «going to».
const programLesson = (id, grammarPoint, level, age = '12-14') =>
  ({ ...LESSONS[0], id, title: id, grammar_point: grammarPoint, grammar_title: GRAMMAR.find(point => point.key === grammarPoint)?.title, level, age, age_label: age });
const PROGRAM_LESSONS = [
  programLesson('past trip', 'past-simple', 'A2'), programLesson('plans', 'going-to', 'A2'), programLesson('adult plans', 'going-to', 'A2', 'adults'),
  programLesson('hello', 'to-be', 'A1'), programLesson('trip rules', 'modals', 'B1'), programLesson('chat', null, 'A2'),
];
const HELD = [{ library_lesson_id: 'past trip', grammar_point: 'past-simple', held: true, scheduled_at: '2026-11-09T10:00:00Z' }];

const SESSION = { title: 'One', classInvitePath: '/join/club', path: '/session/1', scheduled_at: '2026-12-24T10:00:00Z' };

// Opens the window on its second step, for a class that has a level and age.
async function openPicker(t, options = {}, respond = () => ({ status: 201, body: { session: SESSION } }), { lessons = LESSONS, own = [], sessions = [], profile = { level: 'A2', age: '12-14', age_label: '12–14 лет' }, view = null, listScrolls = true } = {}) {
  const { markup } = await renderClassModalKit();
  const dom = new JSDOM(`<body>${markup}</body>`, { url: 'http://localhost/schedule', runScripts: 'outside-only', pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const { window } = dom;
  const posted = [];
  let failing = null;
  if (view) window.localStorage.setItem('easyclass.classLessonView', view);
  const responses = {
    '/api/classes': () => ({ classes: [{ id: 'club', name: 'Club', ...profile, invitePath: '/join/club' }] }),
    '/api/classes/club/sessions': () => ({ sessions }),
    '/api/library': () => ({ lessons }),
    '/api/teacher-lessons': () => ({ lessons: [...own] }),
    '/assets/lesson-program.json': () => ({ grammar: GRAMMAR }),
  };
  window.fetch = async (url, init) => {
    if (url === failing) return { ok: false, status: 500 };
    if (init?.method !== 'POST') return { ok: true, status: 200, json: async () => responses[url]() };
    posted.push(JSON.parse(init.body));
    const { status, body } = respond();
    return { ok: status < 400, status, json: async () => body };
  };
  // jsdom has neither modal dialogs nor scrolling.
  window.HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  const revealed = [];
  window.Element.prototype.scrollIntoView = function scrollIntoView() { revealed.push(this); };
  SCRIPTS.forEach(script => window.eval(script));
  // The stylesheet is not loaded: it makes the list scroll on its own only in a big enough window.
  if (listScrolls) window.document.getElementById('lesson-picker-list').style.overflowY = 'auto';
  const settle = () => new Promise(resolve => setTimeout(resolve, 10));
  window.ClassModal.open({ classId: 'club', ...options });
  await settle();
  const byId = id => window.document.getElementById(id);
  return {
    window, byId, posted, settle, revealed,
    fail: url => { failing = url; },
    setLessons: next => { lessons = next; },
    cards: () => [...window.document.querySelectorAll('.recommendation-card')],
    titles: () => [...window.document.querySelectorAll('.recommendation-card h3')].map(title => title.textContent),
    pills: () => [...byId('lesson-program').querySelectorAll('[data-lesson-id]')],
    pillTitles: () => [...byId('lesson-program').querySelectorAll('.lesson-pill__title')].map(title => title.textContent),
    pill: id => byId('lesson-program').querySelector(`[data-lesson-id="${id}"]`),
    setView: view => byId('lesson-view').querySelector(`[data-view="${view}"]`).click(),
    setLevel: level => byId('lesson-program-level').querySelector(`[data-value="${level}"]`).click(),
    level: () => byId('lesson-program-level').querySelector('[aria-checked="true"]')?.dataset.value,
    press(element, key) { element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); },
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

const openProgram = (t, options, setup) => openPicker(t, options, undefined, { lessons: PROGRAM_LESSONS, sessions: HELD, view: 'program', ...setup });

test('the program opens on the class level at the next point and is remembered', async t => {
  const page = await openPicker(t, {}, undefined, { lessons: PROGRAM_LESSONS, sessions: HELD });
  const { byId } = page;
  assert.equal(byId('recommendation-track').hidden, false);
  assert.equal(byId('lesson-program-level').hidden, true);

  page.setView('program');
  assert.equal(byId('recommendation-track').hidden, true);
  assert.equal(page.cards().length, 0);
  assert.equal(byId('class-all-lessons').hidden, true);
  assert.equal(page.level(), 'A2');
  assert.deepEqual(page.pillTitles(), ['past trip', 'plans', 'adult plans', 'chat']);
  assert.ok(page.revealed.at(-1).matches('.program-row--next'));
  assert.equal(page.revealed.at(-1).querySelector('h3').textContent, 'going to');
  assert.ok(byId('lesson-program').querySelector('.program-row--held'));
  assert.ok(page.pill('adult plans').classList.contains('lesson-pill--dimmed'));
  assert.equal(page.window.localStorage.getItem('easyclass.classLessonView'), 'program');

  page.setView('picks');
  assert.equal(page.pills().length, 0);
  assert.equal(page.cards().length, 4);
  assert.equal(page.window.localStorage.getItem('easyclass.classLessonView'), 'picks');
});

test('a lesson of the program is chosen in place and survives other levels, a search and the picks', async t => {
  const page = await openProgram(t);
  const { byId } = page;
  page.pill('plans').click();
  assert.equal(page.pill('plans').getAttribute('aria-checked'), 'true');
  assert.equal(byId('chosen-lesson-title').textContent, 'plans');

  page.setLevel('B1');
  assert.deepEqual(page.pillTitles(), ['trip rules']);
  page.search('hello');
  page.search('');
  assert.equal(page.level(), 'B1');
  page.setView('picks');
  assert.equal(byId('chosen-lesson-title').textContent, 'plans');

  // Back in the program the level of the chosen lesson is open.
  page.setView('program');
  assert.equal(page.level(), 'A2');
  assert.equal(page.revealed.at(-1), page.pill('plans'));
  const dialog = page.window.document.querySelector('.class-dialog');
  dialog.scrollTop = 400;
  byId('attach-lesson-button').click();
  await page.settle();
  assert.equal(page.posted[0].lessonId, 'plans');
  assert.equal(dialog.scrollTop, 0);
});

test('a search in the program covers every level and keeps only the matching lessons', async t => {
  const page = await openProgram(t);
  const { byId } = page;
  page.search('trip');
  assert.deepEqual(page.pillTitles(), ['past trip', 'trip rules']);
  assert.deepEqual([...byId('lesson-program').querySelectorAll('.lesson-picker__level')].map(node => node.textContent), ['A2', 'B1']);
  assert.equal(byId('lesson-program-level').hidden, true);

  page.search('nothing like it');
  assert.equal(byId('recommendation-status').textContent, 'По вашему запросу уроков не найдено.');
  page.search('');
  assert.equal(byId('recommendation-status').textContent, '');
  assert.equal(byId('lesson-program-level').hidden, false);
  page.setLevel('C1');
  assert.equal(byId('recommendation-status').textContent, 'На уровне C1 пока нет уроков.');
});

test('the program opens on the lesson picked in the library', async t => {
  const page = await openProgram(t, { lessonId: 'trip rules' });
  assert.equal(page.level(), 'B1');
  assert.equal(page.pill('trip rules').getAttribute('aria-checked'), 'true');
  assert.equal(page.byId('chosen-lesson-title').textContent, 'trip rules');
});

test('the window opens at the next point only where the list scrolls on its own', async t => {
  const wide = await openProgram(t);
  assert.ok(wide.revealed.at(-1).matches('.program-row--next'));

  const phone = await openProgram(t, {}, { listScrolls: false });
  assert.equal(phone.revealed.length, 0);
  phone.setView('picks');
  phone.setView('program');
  assert.ok(phone.revealed.at(-1).matches('.program-row--next'));
});

test('a class without a level gets the first level with lessons and the hint to fill it in', async t => {
  const page = await openProgram(t, {}, { profile: { level: null, age: null } });
  assert.equal(page.level(), 'A1');
  assert.match(page.byId('lesson-picker-hint').textContent, /не указаны уровень и возраст/);
});

test('arrows walk the program and skip the lessons behind «Ещё N»', async t => {
  const many = Array.from({ length: 7 }, (_, index) => programLesson(`plan ${index + 1}`, 'going-to', 'A2'));
  const page = await openProgram(t, {}, { lessons: [...many, programLesson('chat', null, 'A2')], sessions: [] });
  page.pill('plan 5').focus();
  page.press(page.pill('plan 5'), 'ArrowDown');
  assert.equal(page.window.document.activeElement, page.pill('chat'));
  assert.equal(page.byId('chosen-lesson-title').textContent, 'chat');
  page.press(page.pill('chat'), 'ArrowRight');
  assert.equal(page.window.document.activeElement, page.pill('plan 1'));

  // The key does not take over the «Ещё N» button, and a lesson chosen behind it stays in view.
  const more = page.byId('lesson-program').querySelector('.lesson-pill--more');
  page.press(more, 'ArrowDown');
  assert.equal(page.byId('chosen-lesson-title').textContent, 'plan 1');
  more.click();
  page.pill('plan 7').click();
  page.setView('picks');
  page.setView('program');
  assert.equal(page.pill('plan 7').hidden, false);
  assert.equal(page.pill('plan 6').hidden, true);
});

test('a failed load keeps its message and the retry button in both views', async t => {
  const page = await openPicker(t);
  page.fail('/api/library');
  page.byId('class-next-button').click();
  await page.settle();
  for (const view of ['program', 'picks']) {
    page.setView(view);
    page.search('two');
    assert.equal(page.byId('recommendation-status').textContent, 'Не удалось загрузить уроки. Попробуйте ещё раз.');
    assert.equal(page.byId('class-retry-lessons').hidden, false);
    assert.equal(page.byId('attach-lesson-button').disabled, true);
  }
  page.fail(null);
  page.byId('class-retry-lessons').click();
  await page.settle();
  assert.deepEqual(page.titles(), ['Two']);
});

const OWN = ['Mine', 'Yours'].map(title => ({ ...LESSONS[0], id: `own-${title}`, title, level: 'B1', revision: undefined, is_published: undefined }));

test('an own lesson is chosen in «Мои материалы» and planned as such', async t => {
  const page = await openPicker(t, {}, undefined, {
    own: OWN, sessions: [{ library_lesson_id: 'lesson-1', teacher_lesson_id: 'own-Mine', grammar_point: null, held: true, scheduled_at: '2026-11-09T10:00:00Z' }],
  });
  const { byId } = page;
  assert.equal(page.titles().includes('Mine'), false, 'the picks hold library lessons only');
  page.setView('own');
  assert.deepEqual(page.titles(), ['Mine', 'Yours']);
  assert.deepEqual(page.cards().map(card => card.querySelector('.plan-mark')?.textContent), ['Проводили 9 ноября', undefined]);
  assert.match(byId('lesson-picker-hint').textContent, /^Ваши уроки/);
  assert.equal(byId('class-all-lessons').hidden, true);
  assert.equal(byId('lesson-program-level').hidden, true);

  page.cards()[1].click();
  assert.equal(byId('chosen-lesson-link').getAttribute('href'), '/my-lessons/own-Yours');
  page.search('mine');
  assert.deepEqual(page.titles(), ['Mine']);
  page.search('nothing');
  assert.equal(byId('recommendation-status').textContent, 'По вашему запросу уроков не найдено.');
  page.setView('picks');
  assert.match(byId('lesson-picker-hint').textContent, /^Подобрали по программе/);
  assert.equal(byId('chosen-lesson-title').textContent, 'Yours', 'the choice survives another view');

  byId('attach-lesson-button').click();
  await page.settle();
  assert.equal(page.posted[0].teacherLessonId, 'own-Yours');
  assert.equal('lessonId' in page.posted[0] || 'expectedRevision' in page.posted[0], false);
});

test('the window opens in the view of the lesson it was called with', async t => {
  const own = await openPicker(t, { teacherLessonId: 'own-Yours' }, undefined, { own: OWN, view: 'program' });
  assert.deepEqual(own.titles(), ['Yours', 'Mine']);
  assert.equal(own.cards()[0].getAttribute('aria-checked'), 'true');
  assert.equal(own.window.localStorage.getItem('easyclass.classLessonView'), 'program', 'the usual view is not replaced');
  const library = await openPicker(t, { lessonId: 'lesson-6' }, undefined, { own: OWN, view: 'own' });
  assert.equal(library.titles()[0], 'Six');
  const remembered = await openPicker(t, {}, undefined, { own: OWN, view: 'own' });
  assert.deepEqual(remembered.titles(), ['Mine', 'Yours']);
});

test('a teacher without own lessons is told how to get them', async t => {
  const page = await openPicker(t, {}, undefined, { view: 'own' });
  assert.match(page.byId('recommendation-status').textContent, /нажмите «В мои материалы»/);
  page.setView('picks');
  assert.equal(page.byId('recommendation-status').textContent, '');
});

test('without the own lessons the library ones are still planned, and the own ones can be asked for again', async t => {
  const page = await openPicker(t, {}, undefined, { own: OWN });
  page.fail('/api/teacher-lessons');
  page.window.ClassModal.open({ classId: 'club' });
  await page.settle();
  const retry = page.byId('class-retry-lessons');
  assert.deepEqual(page.titles(), ['One', 'Two', 'Three', 'Four']);
  assert.equal(retry.hidden, true);
  page.cards()[0].click();
  assert.equal(page.byId('attach-lesson-button').disabled, false);

  page.setView('own');
  assert.match(page.byId('recommendation-status').textContent, /Не удалось загрузить ваши уроки/);
  assert.equal(retry.hidden, false);
  page.setView('picks');
  assert.equal(retry.hidden, true);
  page.setView('own');
  page.fail(null);
  retry.click();
  await page.settle();
  assert.deepEqual(page.titles(), ['Mine', 'Yours']);
  assert.equal(retry.hidden, true);
  assert.equal(page.byId('chosen-lesson-title').textContent, 'One');
});
