'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { renderAppPage } = require('../lib/app-shell.js');
const { createClassSession, updateClassSession } = require('../lib/class-store.js');
const { openDatabase } = require('../lib/db.js');
const { donePathSteps } = require('../lib/home-path.js');
const { deleteTeacherLesson, takeLibraryLesson } = require('../lib/teacher-lesson-store.js');
const { createUser } = require('../lib/user-store.js');
const { addLibraryLesson } = require('./helpers/library.js');

const homeScript = fs.readFileSync(path.join(__dirname, '../assets/home.js'), 'utf8');

function fixture(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const user = name => createUser({ email: `${name}@test.local`, displayName: name, role: 'teacher', passwordHash: 'unused' }, db);
  const [teacher, other] = [user('teacher'), user('other')];
  addLibraryLesson(db, { meta: { title: 'My Superhero' }, stages: [{ id: 'intro', title: 'Intro', content: [] }] });
  const plan = () => createClassSession({
    className: 'Анна', level: 'A2', age: '12-14', lessonId: 'superhero', expectedRevision: 1,
    requestKey: crypto.randomUUID(), scheduledAt: '2099-01-01T10:00:00.000Z', timeZone: 'Asia/Almaty',
  }, teacher.id, db);
  return { db, teacher, other, plan, steps: () => donePathSteps(teacher.id, db) };
}

test('taking a lesson makes the first two steps, a session the third, its time the fourth', t => {
  const { db, teacher, other, plan, steps } = fixture(t);
  assert.deepEqual(steps(), []);
  takeLibraryLesson('superhero', teacher.id, db);
  assert.deepEqual(steps(), [1, 2]);
  const session = plan();
  assert.deepEqual(steps(), [1, 2, 3]);
  db.prepare("UPDATE class_sessions SET scheduled_at = '2020-01-01T10:00:00.000Z' WHERE id = ?").run(session.id);
  assert.deepEqual(steps(), [1, 2, 3, 4]);
  assert.deepEqual(donePathSteps(other.id, db), []);
});

test('a library lesson assigned at once skips the own copy, and a cancelled session does not count', t => {
  const { db, teacher, plan, steps } = fixture(t);
  const session = plan();
  assert.deepEqual(steps(), [1, 3]);
  updateClassSession(session.id, { status: 'cancelled' }, teacher.id, db);
  assert.deepEqual(steps(), []);
  const { lesson } = takeLibraryLesson('superhero', teacher.id, db);
  deleteTeacherLesson(lesson.id, teacher.id, db);
  assert.deepEqual(steps(), []);
});

test('home gives the page the steps already made', async () => {
  assert.match(await renderAppPage('home', { doneSteps: [1, 3] }), /id="home-path"[^>]* data-done-steps="1 3"/);
  const newcomer = await renderAppPage('home');
  assert.match(newcomer, /id="home-path"[^>]* data-done-steps=""/);
  assert.match(newcomer, /она приведёт к первому занятию/);
  assert.doesNotMatch(await renderAppPage('home', { doneSteps: [1, 2, 3, 4] }), /она приведёт к первому занятию/);
});

// Runs the home script over the stops and legs only and tells what it painted.
function openHome(doneSteps) {
  const element = dataset => {
    const classes = new Set();
    return {
      dataset, classes, listeners: {},
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
      addEventListener(type, listener) { this.listeners[type] = listener; },
    };
  };
  const numbers = ['1', '2', '3', '4'];
  const [stops, legs] = [numbers.map(stop => element({ stop })), numbers.map(leg => element({ leg }))];
  const elements = { 'home-path': { ...element({ doneSteps }), querySelectorAll: selector => (selector === '[data-stop]' ? stops : legs) } };
  const window = { addEventListener() {}, ClassModal: { open(options) { window.created = options.onCreated; } } };
  vm.runInNewContext(homeScript, {
    window,
    document: { getElementById: id => (elements[id] ??= element({})), querySelector: () => element({}) },
    fetch: () => new Promise(() => {}),
    ResizeObserver: class { observe() {} },
  });
  const having = (items, name) => items.flatMap((item, index) => (item.classes.has(name) ? [index + 1] : []));
  return {
    painted: () => ({ now: having(stops, 'is-now'), done: having(stops, 'is-done'), walked: having(legs, 'is-walked') }),
    createSession() {
      elements['create-class-button'].listeners.click();
      window.created();
    },
  };
}

test('the road leads to the stop the teacher is at and passes the optional one', () => {
  assert.deepEqual(openHome('').painted(), { now: [1], done: [], walked: [1] });
  assert.deepEqual(openHome('1 2').painted(), { now: [3], done: [1, 2], walked: [1, 2, 3] });
  assert.deepEqual(openHome('1 3').painted(), { now: [4], done: [1, 3], walked: [1, 2, 3, 4] });
  assert.deepEqual(openHome('1 2 3 4').painted(), { now: [], done: [1, 2, 3, 4], walked: [1, 2, 3, 4] });
});

test('a session planned right on the home page moves the teacher on', () => {
  const home = openHome('');
  home.createSession();
  assert.deepEqual(home.painted(), { now: [4], done: [1, 3], walked: [1, 2, 3, 4] });
});
