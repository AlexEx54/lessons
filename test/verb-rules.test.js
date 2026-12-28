'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { chooseVerbs, isRight, linkValue } = require('../assets/trainers/irregular-verbs/verb-rules.js');


test('any variant of a form is right, in any case and with spare spaces', () => {
  for (const answer of ['learnt', 'learned', ' Learnt ', 'learnt/learned', 'learned, learnt']) {
    assert.equal(isRight(answer, 'learnt / learned'), true, answer);
  }
  for (const answer of ['', ' ', 'learn', 'learnt learns', 'learnt learnt']) assert.equal(isRight(answer, 'learnt / learned'), false, answer);
  assert.equal(isRight('went went', 'went'), false);
});

test('a link keeps a ready set or the chosen verbs; an unknown one opens the first 25', () => {
  const verbs = Array.from({ length: 100 }, (_, i) => ({ base: `verb${i}` }));
  assert.deepEqual(['25', '50', '100'].map(value => chooseVerbs(value, verbs).verbs.length), [25, 50, 100]);
  assert.equal(linkValue(chooseVerbs('50', verbs)), '50');

  const own = chooseVerbs('verb7,verb2,unknown', verbs);
  assert.equal(own.size, null);
  assert.equal(linkValue(own), 'verb2,verb7');
  for (const value of [null, '', '30', 'unknown', '<b>']) assert.equal(chooseVerbs(value, verbs).size, 25, String(value));
});
