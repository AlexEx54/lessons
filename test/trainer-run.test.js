'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createRun } = require('../assets/trainers/trainer-run.js');

const inOrder = () => 0.999;

test('a question with a mistake comes back three questions later and again until it is right', () => {
  const run = createRun(['a', 'b', 'c', 'd', 'e', 'f'], inOrder);
  run.answer([true, false]);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push(run.question);
    if (i < 3) run.answer([true, true]);
  }
  assert.deepEqual(seen, ['b', 'c', 'd', 'a']);

  run.answer([false, true]);
  assert.equal(run.done, 3);
  while (run.question) run.answer([true, true]);
  assert.equal(run.done, 6);
  assert.equal(run.firstTry, 5);
  assert.deepEqual([...run.missed], [['a', [true, true]]]);
});

test('the last question of a run also comes back after a mistake', () => {
  const run = createRun(['a']);
  run.answer([false]);
  assert.equal(run.question, 'a');
  run.answer([true]);
  assert.equal(run.question, null);
  assert.equal(run.firstTry, 0);
});

test('every run asks all its questions in a new order', () => {
  const questions = Array.from({ length: 25 }, (_, i) => `question ${i}`);
  const run = createRun(questions, () => 0);
  const asked = [];
  while (run.question) { asked.push(run.question); run.answer([true]); }
  assert.notDeepEqual(asked, questions);
  assert.deepEqual(new Set(asked), new Set(questions));
});
