'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { openDatabase } = require('../lib/db.js');
const { createUser, findUserById, publicUser } = require('../lib/user-store.js');
const { createSession } = require('../lib/session-store.js');
const { createClassSession, updateClassSession } = require('../lib/class-store.js');
const { homeDay } = require('../lib/home-day-store.js');
const { createLessonOrder } = require('../lib/lesson-order-store.js');
const { listNotifications, notify } = require('../lib/notification-store.js');
const { takeLibraryLesson } = require('../lib/teacher-lesson-store.js');
const { addLibraryLesson } = require('./helpers/library.js');
const { startServer } = require('./helpers/server.js');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const MINUTE = 60 * 1000;
const fromNow = minutes => new Date(Date.now() + minutes * MINUTE).toISOString();

const content = {
  meta: { title: 'Heroes' },
  stages: [
    { id: 'intro', content: [{ id: 'card', type: 'markdownCard', text: 'Hi' }] },
    { id: 'homework', content: [{ id: 'comment', type: 'homeworkWriting', task: 'Write', minWords: 10, maxWords: 50 }] },
  ],
};

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'home-day-'));
  const databasePath = path.join(directory, 'app.sqlite');
  const db = openDatabase(databasePath);
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  addLibraryLesson(db, content);
  const account = (name, role = 'teacher') => {
    const { id } = createUser({ email: `${name}@example.com`, displayName: name, passwordHash: '', role }, db);
    return publicUser(findUserById(id, db));
  };
  // A session can only be planned ahead, so its time is moved afterwards.
  function plan(teacher, target, minutes) {
    const session = createClassSession({
      ...(typeof target === 'string' ? { className: target, level: 'A1', age: '9-11' } : target),
      lessonId: 'superhero', expectedRevision: 1, requestKey: crypto.randomUUID(), scheduledAt: '2099-01-01T10:00:00.000Z', timeZone: 'UTC',
    }, teacher.id, db);
    db.prepare('UPDATE class_sessions SET scheduled_at = ? WHERE id = ?').run(fromNow(minutes), session.id);
    return session;
  }
  const saveState = (session, personal) => db.prepare('INSERT INTO class_live_state VALUES (?, ?)')
    .run(session.id, JSON.stringify({ activeStageId: 'intro', selections: {}, personal }));
  return { directory, databasePath, db, account, plan, saveState };
}

test('the day has the session going on and the next three, without cancelled and finished ones', t => {
  const { db, account, plan } = fixture(t);
  const anna = account('anna'), boris = account('boris');
  const names = teacher => homeDay(teacher, db).sessions.map(session => session.className);
  assert.deepEqual(homeDay(anna, db), {
    canSchedule: true, sessions: [], starts: [], homework: [], order: { ready: null, inWork: 0, latest: null },
  });
  plan(boris, 'Чужой', 5);
  // The lesson takes 45 minutes, and the page keeps it for 15 more.
  plan(anna, 'Закончилось', -61);
  plan(anna, 'Затянулось', -59);
  assert.deepEqual(names(anna), ['Затянулось']);
  plan(anna, 'Идёт', -5);
  updateClassSession(plan(anna, 'Отменено', 10).id, { status: 'cancelled' }, anna.id, db);
  for (const [index, name] of ['Второе', 'Третье', 'Четвёртое', 'Пятое'].entries()) plan(anna, name, 60 * (index + 1));
  assert.deepEqual(names(anna), ['Идёт', 'Второе', 'Третье', 'Четвёртое']);
  const day = homeDay(anna, db);
  assert.equal(day.starts.length, 5);
  const [session] = day.sessions;
  assert.equal(session.path, `/sessions/${session.id}`);
  assert.match(session.invitePath, /^\/join\//);
  assert.equal(Date.parse(session.endsAt) - Date.parse(session.scheduledAt), 60 * MINUTE);
  // A length that is not in minutes counts as an hour.
  db.prepare("UPDATE class_sessions SET duration = '1 час'").run();
  assert.equal(names(anna)[0], 'Идёт');
});

test('the homework to grade comes from every class, the latest first, and leads to the text', t => {
  const { db, account, plan, saveState } = fixture(t);
  const anna = account('anna'), boris = account('boris');
  const writing = (status, submittedAt, text = 'My text') => ({ writings: { comment: { text, status, submittedAt } } });
  const single = plan(anna, 'Артём', -5000);
  saveState(single, { student: writing('submitted', 2000, 'I like heroes') });
  const group = plan(anna, { className: 'Группа', isGroup: true, level: 'A1', age: '9-11' }, -4000);
  for (const [id, name] of [['s1', 'Соня'], ['s2', 'Лев'], ['s3', 'Ира']]) {
    db.prepare('INSERT INTO class_students (id, class_id, name, created_at) VALUES (?, ?, ?, ?)').run(id, group.class_id, name, fromNow(0));
  }
  saveState(group, { s1: writing('submitted', 3000), s2: writing('checked', 4000), s3: writing('submitted', 1000) });
  saveState(plan(boris, 'Чужой', -10), { student: writing('submitted', 5000) });
  const cancelled = plan(anna, 'Отменено', -10);
  saveState(cancelled, { student: writing('submitted', 6000) });
  updateClassSession(cancelled.id, { status: 'cancelled' }, anna.id, db);

  const { homework } = homeDay(anna, db);
  assert.deepEqual(homework.map(work => [work.student, work.className, work.submittedAt]),
    [['Соня', 'Группа', 3000], ['Артём', null, 2000], ['Ира', 'Группа', 1000]]);
  assert.equal(homework[0].path, `/sessions/${group.id}?stage=homework&student=s1`);
  assert.deepEqual([homework[1].path, homework[1].text, homework[1].title], [`/sessions/${single.id}?stage=homework`, 'I like heroes', 'My Superhero']);
});

test('an order goes from work to a ready lesson, which stays news until the lesson is opened', async t => {
  const { directory, databasePath, db, account } = fixture(t);
  const anna = account('anna');
  const order = wishes => createLessonOrder(anna, { clientId: crypto.randomUUID(), level: 'B1', age: 'adults', wishes, notifyByEmail: false }, db).id;
  const first = order('Собеседование');
  order('Путешествия');
  const state = () => homeDay(anna, db).order;
  assert.deepEqual(state(), { ready: null, inWork: 2, latest: { level: 'B1', ageLabel: 'Взрослые', wishes: 'Путешествия' } });

  const { lesson } = takeLibraryLesson('superhero', anna.id, db);
  db.prepare('UPDATE lesson_orders SET delivered_at = ?, teacher_lesson_id = ? WHERE id = ?').run(fromNow(0), lesson.id, first);
  notify(anna.id, { type: 'lesson_ready', subjectKey: `lesson-order:${first}`, payload: { lessonId: lesson.id, title: lesson.title } }, db);
  assert.equal(state().ready.path, `/my-lessons/${lesson.id}`);
  assert.equal(state().inWork, 1);

  const base = await startServer(t, path.join(directory, 'drafts'), databasePath);
  const get = (user, address) => fetch(base + address, { headers: user ? { Cookie: `teach_session=${createSession(user.id, db).token}` } : {} });
  assert.equal((await get(null, '/api/home-day')).status, 401);
  await get(account('boris'), `/my-lessons/${lesson.id}`);
  assert.equal((await (await get(anna, '/api/home-day')).json()).order.ready.title, 'My Superhero');
  await get(anna, `/my-lessons/${lesson.id}`);
  assert.equal((await (await get(anna, '/api/home-day')).json()).order.ready, null);
  assert.equal(listNotifications(anna.id, db).unreadCount, 0);
  assert.equal((await (await get(account('admin', 'admin'), '/api/home-day')).json()).order, null);
});

// Noon, so that «сегодня» does not depend on when the tests run.
const NOON = new Date(2026, 11, 26, 12, 0).getTime();
const at = minutes => new Date(NOON + minutes * MINUTE).toISOString();
const session = (id, minutes, fields = {}) => ({
  id, title: 'Heroes', level: 'A2', duration: '60 мин', cover: '/cover.webp', className: 'Маша', isGroup: false,
  scheduledAt: at(minutes), endsAt: at(minutes + 75), path: `/sessions/${id}`, invitePath: '/join/masha', ...fields,
});
const work = (student, fields = {}) => ({
  student, className: null, title: 'Heroes', text: 'I <b>like</b> heroes', submittedAt: NOON - 60 * MINUTE, path: '/sessions/a?stage=homework', ...fields,
});
const noOrder = { ready: null, inWork: 0, latest: null };
const dayOf = (sessions, fields = {}) => ({
  canSchedule: true, sessions, starts: sessions.map(item => item.scheduledAt), homework: [], order: noOrder, ...fields,
});

async function openHome(t, answer) {
  const html = `<h1><span id="welcome-greeting">Добрый день</span></h1><section class="welcome-row"><p></p></section>${read('lib/home-day.html')}`;
  const { window } = new JSDOM(`<body>${html}</body>`, { url: 'http://localhost/app', runScripts: 'outside-only', pretendToBeVisual: true });
  t.after(() => window.close());
  const page = { window, document: window.document, now: NOON, requests: 0, answer, toasts: [], copied: [], planned: [], tick: null };
  window.Date.now = () => page.now;
  const RealDate = window.Date;
  window.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [page.now])); } };
  window.setInterval = run => { page.tick = run; };
  window.AppShell = { showToast: message => page.toasts.push(message) };
  window.CopyText = { copyText: async text => { page.copied.push(text); } };
  window.ClassModal = { open: options => page.planned.push(options) };
  window.fetch = async () => {
    page.requests += 1;
    return { ok: Boolean(page.answer), status: page.answer ? 200 : 500, json: async () => page.answer };
  };
  page.text = selector => page.document.querySelector(selector)?.textContent.replace(/\s+/g, ' ').trim();
  page.settle = settle;
  window.eval(read('assets/home-day.js'));
  await settle();
  return page;
}

test('the page shows the nearest session, copies its link and follows the clock', async t => {
  const page = await openHome(t, dayOf([session('a', 25), session('b', 24 * 60, { className: 'Группа', isGroup: true })]));
  const { document } = page;
  assert.equal(page.text('.welcome-row p'), 'Сегодня впереди 1 занятие.');
  assert.equal(page.text('#day-tag'), 'Через 25 минут');
  assert.equal(page.text('.next h2'), 'Сегодня в 12:25');
  assert.equal(page.text('.meta'), 'Маша, A2, 60 мин');
  assert.equal(document.querySelector('.next a').getAttribute('href'), '/sessions/a');
  assert.deepEqual([...document.querySelectorAll('.later time')].map(node => node.textContent), ['Завтра, 12:00']);
  document.querySelector('[data-slot="invite"]').click();
  await settle();
  assert.deepEqual(page.copied, ['http://localhost/join/masha']);
  assert.equal(page.toasts.length, 1);

  const shown = document.querySelector('.next');
  page.now += 4 * MINUTE;
  page.tick();
  assert.equal(page.text('#day-tag'), 'Через 21 минуту');
  assert.equal(document.querySelector('.next'), shown, 'only the time left changes');
  page.now += 21 * MINUTE;
  page.tick();
  assert.equal(page.text('#day-tag'), 'Идёт сейчас');
  assert.equal(page.text('.next h2'), 'Началось в 12:25');
  assert.equal(page.requests, 1);
  page.now += 75 * MINUTE;
  page.answer = dayOf([session('b', 24 * 60)]);
  page.tick();
  await settle();
  assert.equal(page.requests, 2);
  assert.equal(page.text('.next h2'), 'Завтра в 12:00');
  assert.equal(page.text('.welcome-row p'), 'Следующее занятие уже завтра.');
});

test('a new session and a new order refresh the page', async t => {
  const page = await openHome(t, dayOf([]));
  const { document, window } = page;
  assert.equal(page.text('.free h2'), 'Занятий пока не назначено');
  assert.equal(page.text('.order h2'), 'Урок на заказ Обычно за 24 часа');
  assert.ok(document.getElementById('day-pair').classList.contains('pair--one'));
  document.querySelector('[data-plan]').click();
  page.answer = dayOf([session('a', 60 * 24 * 3)], { order: { ready: null, inWork: 2, latest: { level: 'B1', ageLabel: 'Взрослые', wishes: '<i>IT</i>' } } });
  page.planned[0].onCreated();
  await settle();
  assert.equal(page.text('.next h2'), '29 декабря в 12:00');
  assert.equal(page.text('#day-tag'), 'Вторник');
  assert.equal(page.text('.order h2'), 'Готовим 2 урока');
  assert.equal(page.text('.wish'), 'B1, взрослые<i>IT</i>');
  page.answer = dayOf([], { order: { ready: { title: 'Interview', level: 'B1', ageLabel: 'Взрослые', cover: '/c.webp', path: '/my-lessons/x' }, inWork: 1, latest: null } });
  document.dispatchEvent(new window.CustomEvent('lesson-order:placed'));
  await settle();
  assert.equal(page.text('.order h2'), 'Ваш урок готов! Новый');
  assert.equal(page.text('.ready small'), 'B1, взрослые. Уже в «Моих материалах». Готовим ещё 1 урок.');
  assert.equal(document.querySelector('.order a').getAttribute('href'), '/my-lessons/x');
});

test('homework shows the beginning of a single text and folds a long list', async t => {
  const page = await openHome(t, dayOf([session('a', 60)], { order: null, homework: [work('Артём')] }));
  const { document } = page;
  const rows = () => [...document.querySelectorAll('.works li')].filter(row => !row.hidden).length;
  assert.equal(page.text('.works small'), 'Heroes, сегодня в 11:00');
  assert.equal(page.text('.quote'), 'I <b>like</b> heroes');
  assert.equal(document.querySelector('.works a').getAttribute('href'), '/sessions/a?stage=homework');
  assert.equal(document.querySelector('.order'), null, 'an admin orders no lessons');

  page.answer = dayOf([], { homework: ['Соня', 'Лев', 'Ира', 'Аня', 'Яна'].map(name => work(name, { className: 'Группа' })) });
  document.dispatchEvent(new page.window.Event('visibilitychange'));
  await settle();
  assert.equal(page.text('.count'), '5');
  assert.equal(page.text('.works strong'), 'Соня, Группа');
  assert.equal(document.querySelector('.quote').hidden, true);
  assert.equal(rows(), 3);
  document.querySelector('.works__more').click();
  assert.equal(rows(), 5);
  assert.equal(document.querySelector('.works__more'), null);
});

test('without a subscription nothing invites to plan or order; a failed load can be repeated', async t => {
  const page = await openHome(t, null);
  const { document } = page;
  assert.equal(page.text('#day-status p'), 'Не удалось загрузить занятия.');
  page.answer = dayOf([session('a', 60), session('b', 120)], { canSchedule: false });
  document.getElementById('day-retry').click();
  await settle();
  assert.equal(page.text('.welcome-row p'), 'Сегодня впереди 2 занятия.');
  assert.equal(document.querySelectorAll('.later li').length, 1);
  assert.equal(document.querySelector('[data-plan], .order'), null);
  assert.equal(document.getElementById('day-pair').hidden, true);

  // A failed refresh leaves the page as it was.
  page.answer = null;
  document.dispatchEvent(new page.window.Event('visibilitychange'));
  await settle();
  assert.equal(page.text('.next h3'), 'Heroes');
});
