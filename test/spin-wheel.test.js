'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const model = require('../assets/components/spin-wheel-model.js');
const exercises = require('../assets/components/exercise-state.js');
const { studentComponent, teacherComponent, applyComponentAction, addLayouts } = require('../assets/class-rules.js');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createClassSession } = require('../lib/class-store.js');
const { applyAction, readState, sessionPayload } = require('../lib/class-live-store.js');
const { syntheticLesson } = require('./helpers/synthetic-lessons.js');
const { addLibraryLesson } = require('./helpers/library.js');

const source = (count = 5) => ({ type: 'spinWheel', id: 'wheel', title: 'Spin the wheel',
  instruction: 'Spin and do the task.',
  items: Array.from({ length: count }, (_, i) => ({ id: `option-${i + 1}`, label: `Task ${i + 1}`,
    task: `Describe the picture with word ${i + 1}.` })) });
const wheel = count => model.normalizeSpinWheel(source(count));
const spin = (component, state, layout) => exercises.apply(component, state, { type: 'spin-wheel', spin: (state.spins || 0) + 1 }, layout);

test('a wheel has 4 to 8 sectors, each with a short label and a task in plain text', () => {
  const component = model.normalizeSpinWheel({ ...source(4), items: source(4).items.map(item => ({ ...item, label: `  ${item.label}  ` })) });
  assert.equal(component.items[0].label, 'Task 1');
  assert.deepEqual(Object.keys(component.items[0]), ['id', 'label', 'task']);
  const tooLong = (field, length) => source().items.map((item, i) => (i ? item : { ...item, [field]: 'x'.repeat(length + 1) }));
  for (const patch of [{ type: 'anagrams' }, { id: 'Wheel' }, { unexpected: true }, { title: '<b>' }, { items: source(3).items },
    { items: source(9).items }, { items: [...source(4).items, source(4).items[0]] },
    { items: source().items.map((item, i) => (i ? item : { ...item, extra: 1 })) },
    { items: source().items.map((item, i) => (i ? item : { ...item, task: 'Line one\nline two' })) },
    { items: tooLong('label', model.LABEL_LENGTH) }, { items: tooLong('task', model.TASK_LENGTH) }]) {
    assert.throws(() => model.normalizeSpinWheel({ ...source(), ...patch }), /колес|сектор|текст/);
  }
});

test('every sector comes up once a round, in the dealt order, and the next round repeats it', () => {
  const component = wheel(5);
  const layout = exercises.createLayout(component);
  assert.deepEqual([...layout.order].sort(), component.items.map(item => item.id).sort());
  let state = {};
  const stops = [];
  for (let i = 0; i < 7; i++) {
    state = spin(component, state, layout);
    stops.push(state.resultId);
    assert.equal(state.spins, i + 1);
    assert.deepEqual(state.used, layout.order.slice(0, i % 5 + 1));
  }
  assert.deepEqual(stops, [...layout.order, ...layout.order.slice(0, 2)]);
  assert.deepEqual(exercises.presentation(component, layout), component);
});

test('two clicks at once make one spin, and a page without the layout leaves the stop to the server', () => {
  const component = wheel(4);
  const layout = exercises.createLayout(component);
  const once = spin(component, {}, layout);
  assert.throws(() => exercises.apply(component, once, { type: 'spin-wheel', spin: 1 }, layout),
    error => error.statusCode === 409);
  assert.throws(() => exercises.apply(component, once, { type: 'spin' }, layout), /Неизвестное действие/);
  // The page's own prediction: the spin is pending until the server answers.
  assert.deepEqual(spin(exercises.presentation(component, layout), once), once);
});

test('class rules show the sectors to both roles, keep the order on the server and let both spin', () => {
  const component = wheel(6);
  const content = { stages: [{ id: 'wrap-up', content: [component] }] };
  const state = {};
  assert.equal(addLayouts(content, state, crypto.randomUUID), true);
  const student = studentComponent(component, state), teacher = teacherComponent(component, state);
  assert.deepEqual(Object.keys(student), ['type', 'id', 'presentation']);
  assert.deepEqual(student.presentation.items, component.items);
  assert.deepEqual(teacher.presentation, student.presentation);
  assert.equal(JSON.stringify(student).includes('order'), false);
  applyComponentAction({ role: 'student', component, state, action: { type: 'spin-wheel', spin: 1 } });
  applyComponentAction({ role: 'teacher', component, state, action: { type: 'spin-wheel', spin: 2 } });
  assert.deepEqual(state.exercises.wheel.used, state._layouts.wheel.order.slice(0, 2));
  assert.throws(() => applyComponentAction({ role: 'observer', component, state,
    action: { type: 'spin-wheel', spin: 3 } }), /доступа/);
});

test('a live class shares where the wheel stops and a stage reset starts it over', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'spin-wheel-session-'));
  const databasePath = path.join(directory, 'app.sqlite');
  let db = openDatabase(databasePath);
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const teacher = createUser({ email: 'wheel@test.local', displayName: 'Teacher', passwordHash: 'unused' }, db);
  const content = syntheticLesson('template-2');
  const author = wheel(5);
  content.stages[7].content.splice(1, 0, author);
  addLibraryLesson(db, content);
  const lesson = createClassSession({ level: 'A2', age: '12-14', className: 'Vocabulary', lessonId: 'superhero', expectedRevision: 1,
    requestKey: crypto.randomUUID(), scheduledAt: '2099-01-01T10:00:00.000Z' }, teacher.id, db);
  const access = { role: 'teacher', sessionId: lesson.id, ownerId: teacher.id }, student = { ...access, role: 'student' };
  const act = (who, spinNumber) => applyAction(who, { type: 'spin-wheel', spin: spinNumber, stageId: 'wrap-up', componentId: author.id }, db);
  const projected = role => sessionPayload(role, db).lesson.content.stages[7].content.find(item => item.type === 'spinWheel');
  assert.deepEqual(projected(student).presentation.items, author.items);
  act(student, 1);
  let state = act(access, 2);
  const { order } = readState(lesson.id, db)._layouts.wheel;
  assert.deepEqual(state.exercises.wheel, { spins: 2, resultId: order[1], used: order.slice(0, 2) });
  assert.throws(() => act(student, 2), error => error.statusCode === 409);
  db.close(); db = openDatabase(databasePath);
  assert.deepEqual(sessionPayload(student, db).state.exercises, sessionPayload(access, db).state.exercises);
  assert.equal('_layouts' in sessionPayload(student, db).state, false);
  state = applyAction(access, { type: 'reset-stage', stageId: 'wrap-up' }, db);
  assert.equal(state.exercises.wheel, undefined);
  assert.equal(act(student, 1).exercises.wheel.resultId, order[0]);
});
