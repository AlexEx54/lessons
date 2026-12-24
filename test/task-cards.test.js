'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const model = require('../assets/components/task-cards-model.js');
const exercises = require('../assets/components/exercise-state.js');
const { studentComponent, teacherComponent, applyComponentAction, addLayouts } = require('../assets/class-rules.js');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createClassSession } = require('../lib/class-store.js');
const { applyAction, sessionPayload } = require('../lib/class-live-store.js');
const { syntheticLesson } = require('./helpers/synthetic-lessons.js');
const { addLibraryLesson } = require('./helpers/library.js');

const HELP = { vocabulary: ['alarm clock', 'puddle'], phrases: ['I woke up late'], sentenceStarters: ['On my way, I saw…'] };
const source = (count = 9) => ({ type: 'taskCards', id: 'cards', instruction: 'Choose a card and do the task.',
  items: Array.from({ length: count }, (_, i) => ({ id: `card-${i + 1}`, task: `Describe part ${i + 1} of the story.` })),
  help: structuredClone(HELP) });
const open = (itemId, value = true) => ({ type: 'set-card-open', itemId, open: value });

test('there are 3 to 12 cards, each with one short task in plain text', () => {
  const component = model.normalizeTaskCards({ ...source(3), instruction: '  Choose   a card. ' });
  assert.equal(component.instruction, 'Choose a card.');
  assert.deepEqual(component.items, source(3).items);
  assert.equal(model.normalizeTaskCards(source(12)).items.length, 12);
  const first = patch => source().items.map((item, i) => (i ? item : { ...item, ...patch }));
  for (const patch of [{ type: 'spinWheel' }, { id: 'Cards' }, { unexpected: true }, { instruction: '' },
    { items: source(2).items }, { items: source(13).items }, { items: first({ id: 'card-2' }) }, { items: first({ extra: 1 }) },
    { items: first({ task: 'Line one\nline two' }) }, { items: first({ task: '<b>Speak</b>' }) },
    { items: first({ task: 'x'.repeat(model.TASK_LENGTH + 1) }) }]) {
    assert.throws(() => model.normalizeTaskCards({ ...source(), ...patch }),
      error => error.statusCode === 400 && /карточ|текст/i.test(error.message));
  }
});

test('Student Help has three filled columns or is left out as a whole', () => {
  assert.deepEqual(model.normalizeTaskCards(source()).help, HELP);
  const { help, ...alone } = source();
  assert.equal('help' in model.normalizeTaskCards(alone), false);
  for (const broken of [null, [], {}, { ...help, extra: ['x'] }, { ...help, phrases: [] }, { ...help, phrases: 'I ran' },
    { ...help, vocabulary: Array(model.MAX_HELP_LINES + 1).fill('key') }, { ...help, sentenceStarters: [''] },
    { ...help, phrases: ['x'.repeat(model.HELP_LINE_LENGTH + 1)] }]) {
    assert.throws(() => model.normalizeTaskCards({ ...source(), help: broken }), error => error.statusCode === 400);
  }
});

test('a card stays open until it is closed, and opening it twice leaves it open', () => {
  const component = model.normalizeTaskCards(source());
  const act = (state, action) => exercises.apply(component, state, action);
  let state = act({}, open('card-7'));
  state = act(act(state, open('card-2')), open('card-7'));
  assert.deepEqual(state, { opened: { 'card-7': true, 'card-2': true } });
  assert.deepEqual(act(state, open('card-7', false)), { opened: { 'card-7': false, 'card-2': true } });
  for (const action of [open('card-10'), open('card-1', 'yes'), { type: 'spin-wheel', spin: 1 }]) {
    assert.throws(() => act(state, action), error => error.statusCode === 400);
  }
});

test('class rules show the cards and the help to both roles and let both turn them', () => {
  const component = model.normalizeTaskCards(source());
  const state = {};
  assert.equal(addLayouts({ stages: [{ id: 'speaking', content: [component] }] }, state, crypto.randomUUID), false);
  const student = studentComponent(component, state);
  assert.deepEqual(student, { type: 'taskCards', id: 'cards', presentation: component });
  assert.deepEqual(teacherComponent(component, state).presentation, component);
  applyComponentAction({ role: 'student', component, state, action: open('card-1') });
  applyComponentAction({ role: 'teacher', component, state, action: open('card-5') });
  assert.deepEqual(state.exercises.cards.opened, { 'card-1': true, 'card-5': true });
  assert.throws(() => applyComponentAction({ role: 'observer', component, state, action: open('card-2') }), /доступа/);
});

test('a live class shares the open cards and a stage reset closes them', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'task-cards-session-'));
  const databasePath = path.join(directory, 'app.sqlite');
  let db = openDatabase(databasePath);
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const teacher = createUser({ email: 'cards@test.local', displayName: 'Teacher', passwordHash: 'unused' }, db);
  const content = syntheticLesson('template-2');
  const author = model.normalizeTaskCards(source());
  content.stages[7].content.splice(1, 0, author);
  addLibraryLesson(db, content);
  const lesson = createClassSession({ level: 'A2', age: '12-14', className: 'Speaking', lessonId: 'superhero', expectedRevision: 1,
    requestKey: crypto.randomUUID(), scheduledAt: '2099-01-01T10:00:00.000Z' }, teacher.id, db);
  const access = { role: 'teacher', sessionId: lesson.id, ownerId: teacher.id }, student = { ...access, role: 'student' };
  const act = (who, action) => applyAction(who, { ...action, stageId: 'wrap-up', componentId: author.id }, db);
  const projected = sessionPayload(student, db).lesson.content.stages[7].content.find(item => item.type === 'taskCards');
  assert.deepEqual(projected.presentation, author);
  act(student, open('card-3'));
  const state = act(access, open('card-8'));
  assert.deepEqual(state.exercises.cards.opened, { 'card-3': true, 'card-8': true });
  db.close(); db = openDatabase(databasePath);
  for (const who of [student, access]) {
    assert.deepEqual(sessionPayload(who, db).state.exercises.cards.opened, { 'card-3': true, 'card-8': true });
  }
  assert.equal(applyAction(access, { type: 'reset-stage', stageId: 'wrap-up' }, db).exercises.cards, undefined);
});
