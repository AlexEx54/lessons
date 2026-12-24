'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const test = require('node:test');
const { createDocument } = require('./helpers/lesson-dom.js');
const source = fs.readFileSync(path.join(__dirname, '../assets/lesson-view.js'), 'utf8');
function fixture({ narrow = false } = {}) {
  const document = createDocument(), calls = [];
  const window = { scrollTo() {}, matchMedia: () => ({ matches: narrow }), ThisOrThatComponent: { renderThisOrThat(component, options) {
    calls.push({ component, options });
    return document.createElement('section');
  } } };
  vm.runInNewContext(source, { window, document });
  const lesson = { meta: { title: 'Shared lesson', level: 'A2' }, stages: [
    { id: 'warm-up', number: 1, title: 'Warm Up', durationMinutes: 5, content: [{ type: 'thisOrThat', id: 'choice' }] },
    { id: 'lead-in', number: 2, title: 'Lead In', durationMinutes: 5, content: null },
  ] };
  return { document, window, calls, lesson };
}
test('shared view retains editor navigation, dirty guard and renderer options', () => {
  const { document, window, calls, lesson } = fixture();
  let allowed = false;
  const options = { onSave() {} };
  const view = window.LessonView.create({ componentOptions: () => options, beforeSelect: () => allowed });
  view.render(lesson);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options, options);
  assert.equal(document.getElementById('stage-title').textContent, 'Warm Up');
  const next = document.getElementById('next-stage');
  assert.equal(next.disabled, false);
  next.click();
  assert.equal(document.getElementById('stage-title').textContent, 'Warm Up');
  allowed = true;
  next.click();
  assert.equal(document.getElementById('stage-title').textContent, 'Lead In');
  assert.equal(next.disabled, true);
  document.getElementById('previous-stage').click();
  assert.equal(calls.length, 2);
  assert.ok(view.mounted.has('choice'));
});
test('student sees the same shared renderer and full stage list with no navigation', () => {
  const { document, window, calls, lesson } = fixture();
  const view = window.LessonView.create({ canSelect: () => false, componentOptions: () => ({ viewerRole: 'student' }) });
  view.render(lesson);
  assert.equal(calls[0].options.viewerRole, 'student');
  assert.equal(document.getElementById('lesson-stages').children.length, 2);
  assert.ok(document.getElementById('lesson-stages').children.every(button => button.disabled));
  assert.equal(document.getElementById('next-stage').disabled, true);
  view.selectStage(1);
  assert.equal(document.getElementById('stage-title').textContent, 'Warm Up');
});

test('narrow screen starts with the plan drawer closed and closes it after picking a stage', () => {
  const { document, window, lesson } = fixture({ narrow: true });
  const view = window.LessonView.create();
  view.render(lesson);
  const plan = document.getElementById('lesson-plan');
  assert.equal(plan.hidden, true);
  assert.equal(document.getElementById('show-plan').hidden, false);
  document.getElementById('show-plan').click();
  assert.equal(plan.hidden, false);
  document.getElementById('lesson-stages').children[1].click();
  assert.equal(document.getElementById('stage-title').textContent, 'Lead In');
  assert.equal(plan.hidden, true);
});

test('wide screen keeps the plan open after picking a stage', () => {
  const { document, window, lesson } = fixture();
  const view = window.LessonView.create();
  view.render(lesson);
  document.getElementById('lesson-stages').children[1].click();
  assert.equal(document.getElementById('lesson-plan').hidden, false);
});

test('the plan steps aside for the board, can be opened there and returns as it was', () => {
  const { document, window, lesson } = fixture();
  const view = window.LessonView.create();
  view.render(lesson);
  const plan = document.getElementById('lesson-plan');
  view.setPlanAside(true);
  assert.equal(plan.hidden, true);
  document.getElementById('show-plan').click();
  // Changing the layout of the open board keeps the plan the way the viewer left it.
  view.setPlanAside(true);
  assert.equal(plan.hidden, false);
  view.setPlanAside(false);
  assert.equal(plan.hidden, false);

  document.getElementById('hide-plan').click();
  view.setPlanAside(true);
  view.setPlanAside(false);
  assert.equal(plan.hidden, true);
});

test('shared view can restore a stage by id without changing default draft navigation', () => {
  const { document, window, lesson } = fixture();
  const view = window.LessonView.create({ initialStageId: () => 'lead-in' });
  view.render(lesson);
  assert.equal(document.getElementById('stage-title').textContent, 'Lead In');
  document.getElementById('previous-stage').click();
  assert.equal(document.getElementById('stage-title').textContent, 'Warm Up');
});

test('revealing and hiding a sibling leaves the mounted exercise in place', () => {
  const { document, window, calls, lesson } = fixture();
  const view = window.LessonView.create();
  view.render(lesson);
  const exercise = view.mounted.get('choice');
  const container = document.getElementById('stage-components');
  let removedExercise = false, disposed = false;
  const remove = container.removeChild;
  container.removeChild = function(node) { if (node === exercise) removedExercise = true; remove.call(this, node); };
  exercise.dispose = () => { disposed = true; };
  const stage = { ...lesson.stages[0], content: [{ type: 'thisOrThat', id: 'revealed' }, ...lesson.stages[0].content] };
  view.renderStageContent(stage, true);
  assert.equal(view.mounted.get('choice'), exercise);
  assert.equal(container.children[1], exercise);
  assert.equal(calls.length, 2);
  view.renderStageContent(lesson.stages[0], true);
  assert.equal(container.children[0], exercise);
  assert.equal(removedExercise, false);
  assert.equal(disposed, false);
  view.selectStage(1, true);
  assert.equal(disposed, true);
});

test('components render outside the lesson page, unknown ones as a placeholder', () => {
  const { window, calls } = fixture();
  const options = { viewerRole: 'teacher' };
  window.LessonView.renderComponent({ type: 'thisOrThat', id: 'choice' }, options);
  assert.equal(calls[0].options, options);
  const unknown = window.LessonView.renderComponent({ type: 'mystery', id: 'x' });
  assert.equal(unknown.className, 'unsupported-component');
  window.ThisOrThatComponent.renderThisOrThat = () => { throw new Error('broken'); };
  assert.equal(window.LessonView.renderComponent({ type: 'thisOrThat', id: 'choice' }).className, 'unsupported-component');
});

test('redrawing one component keeps the nodes of its neighbours', () => {
  const { document, window, calls, lesson } = fixture();
  lesson.stages[0].content.push({ type: 'thisOrThat', id: 'neighbour' });
  const view = window.LessonView.create();
  view.render(lesson);
  const before = view.mounted.get('choice'), neighbour = view.mounted.get('neighbour');
  let disposed = 0;
  before.dispose = () => { disposed += 1; };
  view.redrawComponent({ type: 'thisOrThat', id: 'choice', title: 'New' });
  assert.equal(calls.at(-1).component.title, 'New');
  assert.equal(disposed, 1);
  assert.deepEqual([...document.getElementById('stage-components').children], [view.mounted.get('choice'), neighbour]);
  assert.notEqual(view.mounted.get('choice'), before);
  view.redrawComponent({ type: 'thisOrThat', id: 'elsewhere' });
  assert.equal(calls.length, 3, 'a component of another stage is left alone');
});
