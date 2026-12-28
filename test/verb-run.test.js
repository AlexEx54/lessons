'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { chooseVerbs, createRun, isRight, linkValue } = require('../assets/trainers/irregular-verbs/verb-run.js');

const list = count => Array.from({ length: count }, (_, i) => ({ base: `verb${i}`, past: `past${i}`, participle: `part${i}` }));
const inOrder = () => 0.999;
const answerRight = run => run.answer(run.verb.past, run.verb.participle);

test('any variant of a form is right, in any case and with spare spaces', () => {
  for (const answer of ['learnt', 'learned', ' Learnt ', 'learnt/learned', 'learned, learnt']) {
    assert.equal(isRight(answer, 'learnt / learned'), true, answer);
  }
  for (const answer of ['', ' ', 'learn', 'learnt learns', 'learnt learnt']) assert.equal(isRight(answer, 'learnt / learned'), false, answer);
  assert.equal(isRight('went went', 'went'), false);
});

test('a verb with a mistake comes back three verbs later and again until it is right', () => {
  const run = createRun(list(6), inOrder);
  assert.deepEqual(run.answer('past0', 'wrong'), { past: true, participle: false });
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push(run.verb.base);
    if (i < 3) answerRight(run);
  }
  assert.deepEqual(seen, ['verb1', 'verb2', 'verb3', 'verb0']);

  run.answer('wrong', 'part0');
  assert.equal(run.done, 3);
  while (run.verb) answerRight(run);
  assert.equal(run.done, 6);
  assert.equal(run.firstTry, 5);
  assert.deepEqual([...run.missed].map(([verb, wrong]) => [verb.base, wrong]), [['verb0', { past: true, participle: true }]]);
});

test('the last verb of a run also comes back after a mistake', () => {
  const run = createRun(list(1));
  run.answer('', '');
  assert.equal(run.verb.base, 'verb0');
  answerRight(run);
  assert.equal(run.verb, null);
  assert.equal(run.firstTry, 0);
});

test('every run asks all its verbs in a new order', () => {
  const verbs = list(25);
  const run = createRun(verbs, () => 0);
  const asked = [];
  while (run.verb) { asked.push(run.verb); answerRight(run); }
  assert.notDeepEqual(asked, verbs);
  assert.deepEqual(new Set(asked), new Set(verbs));
});

test('a link keeps a ready set or the chosen verbs; an unknown one opens the first 25', () => {
  const verbs = list(100);
  assert.deepEqual(['25', '50', '100'].map(value => chooseVerbs(value, verbs).verbs.length), [25, 50, 100]);
  assert.equal(linkValue(chooseVerbs('50', verbs)), '50');

  const own = chooseVerbs('verb7,verb2,unknown', verbs);
  assert.equal(own.size, null);
  assert.equal(linkValue(own), 'verb2,verb7');
  for (const value of [null, '', '30', 'unknown', '<b>']) assert.equal(chooseVerbs(value, verbs).size, 25, String(value));
});
