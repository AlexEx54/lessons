'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { createDocument } = require('./helpers/lesson-dom.js');
const ClassPlan = require('../assets/class-plan.js');
const source = fs.readFileSync(require.resolve('../assets/lesson-program-view.js'), 'utf8');

function loadView() {
  const document = createDocument();
  const create = document.createElement;
  // The DOM helper doesn't parse HTML, so a row gets the container of its lessons by hand.
  document.createElement = tag => {
    const node = create(tag);
    if (tag === 'li') node.append(Object.assign(create('div'), { className: 'program-row__lessons' }));
    return node;
  };
  const window = { ClassPlan };
  vm.runInNewContext(source, { window, document });
  return { View: window.LessonProgramView, create };
}

const grammar = [
  { key: 'to-be', level: 'A1', title: 'to be' },
  { key: 'was-were', level: 'A2', title: 'was / were' },
  { key: 'going-to', level: 'A2', title: 'going to' },
];
const lesson = (id, grammarPoint, { level = 'A2', age = '12-14' } = {}) =>
  ({ id, title: id, grammar_point: grammarPoint, level, age, age_label: age, season_label: null });
const plain = value => JSON.parse(JSON.stringify(value));

test('rows follow the program, keep the gaps and end with the lessons without grammar', () => {
  const { View } = loadView();
  const lessons = [lesson('chat', null), lesson('hard to-be', 'to-be', { level: 'A2' }), lesson('past', 'was-were'), lesson('b1 chat', null, { level: 'B1' })];
  const rows = View.rows({ lessons, grammar, level: 'A2' });
  assert.deepEqual(plain(rows.map(row => [row.number, row.key, row.lessons.map(item => item.id)])), [
    [1, 'was-were', ['past']], [2, 'going-to', []], [null, null, ['chat']],
  ]);
  // A lesson belongs to the level of its grammar point, whatever its own level is.
  assert.deepEqual(plain(View.rows({ lessons, grammar, level: 'A1' })[0].lessons.map(item => item.id)), ['hard to-be']);
  assert.equal(View.levelOf(lessons[1], grammar), 'A1');
  assert.equal(View.levelOf(lessons[3], grammar), 'B1');
});

test('a row puts the lessons for the class first and dims the rest', () => {
  const { View, create } = loadView();
  const lessons = [lesson('kids', 'was-were', { age: '9-11' }), lesson('teens b', 'was-were'), lesson('teens a', 'was-were')];
  const plan = ClassPlan.rank({ lessons, grammar, profile: { level: 'A2', age: '12-14' }, history: [] });
  const pillOf = new Map();
  const createPill = item => { const pill = create('button'); pillOf.set(pill, item.id); return pill; };
  const render = options => {
    const row = View.renderRow(View.rows({ lessons, grammar, level: 'A2' })[0], { createPill, matches: () => true, ...options });
    return { row, pills: row.querySelector('.program-row__lessons').children.map(pill => [pillOf.get(pill), pill.classList.contains('lesson-pill--dimmed')]) };
  };
  const forClass = render({ plan });
  assert.ok(forClass.row.classList.contains('program-row--next'));
  assert.deepEqual(forClass.pills, [['teens a', false], ['teens b', false], ['kids', true]]);
  const withoutClass = render({ matches: item => item.id === 'teens b' });
  assert.ok(!withoutClass.row.classList.contains('program-row--next'));
  assert.deepEqual(withoutClass.pills, [['teens b', false], ['kids', true], ['teens a', true]]);
});

test('lessons beyond the first five wait behind a button', () => {
  const { View, create } = loadView();
  const lessons = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => lesson(id, 'was-were'));
  const row = View.renderRow(View.rows({ lessons, grammar, level: 'A2' })[0], { createPill: () => create('a'), matches: () => true });
  const container = row.querySelector('.program-row__lessons');
  const more = container.children.at(-1);
  assert.equal(more.textContent, 'Ещё 2');
  assert.deepEqual(container.children.slice(0, 7).map(pill => pill.hidden), [false, false, false, false, false, true, true]);
  more.click();
  assert.deepEqual(container.children.map(pill => pill.hidden), Array(7).fill(false));
});
