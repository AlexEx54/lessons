'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../assets/components/spin-wheel-model.js');
const exercises = require('../assets/components/exercise-state.js');
const { renderSpinWheel } = require('../assets/components/spin-wheel.js');
const { createDocument } = require('./helpers/lesson-dom.js');

// The mute choice lives in localStorage; Node's own one needs a file, so the tests keep it in memory.
const stored = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) } });

const LABELS = ['Morning', 'On the way', 'Who is in the picture?', 'Feelings', 'The end'];
const source = (labels = LABELS) => ({ type: 'spinWheel', id: 'try-again', title: 'Try again',
  instruction: 'Spin the wheel and describe the picture.',
  items: labels.map((label, i) => ({ id: `option-${i + 1}`, label, task: `Task about ${label.toLowerCase()}.` })) });
const fire = async (node, name = 'click', event = {}) => { for (const fn of node.listeners[name] || []) await fn({ preventDefault() {}, type: name, ...event }); };
const spinButton = node => node.querySelector('.spin-wheel__spin');
const card = node => node.querySelector('.spin-wheel__card');
const classes = (node, name) => node.querySelectorAll('.spin-wheel__sector').map(sector => sector.classList.contains(`spin-wheel__sector--${name}`));
// A class board with a known order and a server that answers when `answer` is called.
function classBoard(order, options = {}) {
  const author = model.normalizeSpinWheel(source());
  const layout = { order };
  const sent = [];
  let state = {};
  const node = renderSpinWheel({ type: author.type, id: author.id }, {
    presentation: exercises.presentation(author, layout), onAction: action => sent.push(action), ...options,
  }, createDocument());
  const answer = () => { state = exercises.apply(author, state, sent.at(-1), layout); node.updateState(state); };
  return { node, sent, answer, state: () => state };
}

test('the wheel draws a sector per item with its label along the radius, long labels on two lines', () => {
  const node = renderSpinWheel(source(), {}, createDocument());
  const sectors = node.querySelectorAll('.spin-wheel__sector');
  assert.equal(sectors.length, 5);
  const labels = node.querySelectorAll('.spin-wheel__label');
  assert.deepEqual(labels.map(label => label.getAttribute('transform')), [0, 72, 144, 216, 288].map(turn => `rotate(${turn})`));
  assert.deepEqual(labels[2].children.map(span => span.textContent), ['Who is in', 'the picture?']);
  assert.deepEqual(labels[1].children.map(span => span.textContent), ['On the way']);
  assert.equal(node.querySelector('.spin-wheel__picture').getAttribute('aria-label'), `Wheel: ${LABELS.join(', ')}`);
  assert.equal(card(node).textContent, '');
  assert.equal(card(node).children[0].textContent, 'Press Spin to get a task.');
  assert.equal(spinButton(node).disabled, false);
});

test('the draft spins on its own: every sector once a round, the drawn ones fade, then a new round', async () => {
  const node = renderSpinWheel(source(), {}, createDocument());
  const seen = [];
  for (let spin = 1; spin <= 5; spin++) {
    await fire(spinButton(node));
    const label = card(node).querySelector('.spin-wheel__card-label').textContent;
    seen.push(label);
    assert.equal(card(node).querySelector('.spin-wheel__card-count').textContent, `${spin} / 5`);
    assert.equal(card(node).querySelector('.spin-wheel__card-task').textContent, `Task about ${label.toLowerCase()}.`);
    assert.equal(classes(node, 'current').filter(Boolean).length, 1);
    assert.equal(classes(node, 'used').filter(Boolean).length, spin - 1);
  }
  assert.deepEqual([...seen].sort(), [...LABELS].sort());
  assert.equal(card(node).querySelector('.spin-wheel__card-note').textContent, 'That was the last one. The next spin starts a new round.');
  await fire(spinButton(node));
  assert.equal(card(node).querySelector('.spin-wheel__card-label').textContent, seen[0], 'the next round keeps the order');
  assert.equal(classes(node, 'used').filter(Boolean).length, 0);
  assert.equal(card(node).querySelector('.spin-wheel__card-note'), null);
});

test('in class a spin waits for the server, which says where the wheel stops; a reset starts it again', async () => {
  const { node, sent, answer } = classBoard(['option-3', 'option-1', 'option-5', 'option-2', 'option-4']);
  await fire(spinButton(node));
  assert.deepEqual({ ...sent[0], actionId: 'id' }, { type: 'spin-wheel', spin: 1, componentId: 'try-again', actionId: 'id' });
  assert.equal(spinButton(node).disabled, true, 'the button waits for the server');
  assert.equal(node.getAttribute('aria-busy'), 'true');
  assert.equal(card(node).querySelector('.spin-wheel__card-label'), null);
  answer();
  assert.equal(spinButton(node).disabled, false);
  assert.equal(card(node).querySelector('.spin-wheel__card-label').textContent, 'Who is in the picture?');
  // The sector stops under the pointer, a little off its middle.
  const turn = Number(node.querySelector('.spin-wheel__dial').getAttribute('transform').match(/-?[\d.]+/)[0]);
  assert.ok(Math.abs(turn + 144) < 72 * .3 + .01, `turn ${turn}`);
  await fire(spinButton(node));
  assert.equal(sent[1].spin, 2);
  answer();
  assert.deepEqual(classes(node, 'current'), [true, false, false, false, false]);
  assert.deepEqual(classes(node, 'used'), [false, false, true, false, false]);
  node.updateState({});
  assert.equal(card(node).children[0].textContent, 'Press Spin to get a task.');
  assert.deepEqual(classes(node, 'used'), [false, false, false, false, false]);
  assert.equal(node.querySelector('.spin-wheel__dial').getAttribute('transform'), 'rotate(36.00)');
});

test('a reopened page shows the last stop at once; an observer cannot spin', async () => {
  const restored = classBoard(['option-2', 'option-1', 'option-3', 'option-4', 'option-5'],
    { exerciseState: { spins: 2, resultId: 'option-1', used: ['option-2', 'option-1'] } }).node;
  assert.equal(card(restored).querySelector('.spin-wheel__card-label').textContent, 'Morning');
  assert.equal(card(restored).querySelector('.spin-wheel__card-count').textContent, '2 / 5');
  assert.deepEqual(classes(restored, 'used'), [false, true, false, false, false]);
  const { node, sent } = classBoard(['option-1', 'option-2', 'option-3', 'option-4', 'option-5'], { interactive: false });
  assert.equal(spinButton(node).disabled, true);
  await fire(spinButton(node));
  assert.equal(sent.length, 0);
  node.setInteractive(true);
  assert.equal(spinButton(node).disabled, false);
});

test('a live spin turns the wheel for a while, ticking past the borders, and shows the task when it stops', async () => {
  const frames = [], notes = [];
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  globalThis.cancelAnimationFrame = () => {};
  globalThis.AudioContext = class {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    resume() { return Promise.resolve(); }
    createOscillator() { const note = { frequency: {}, connect: gain => gain, start() {}, stop() {} }; notes.push(note.frequency); return note; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: target => target }; }
  };
  try {
    const teacher = classBoard(['option-4', 'option-2', 'option-3', 'option-1', 'option-5']);
    const { node, answer } = teacher;
    await fire(node, 'pointerdown');
    await fire(spinButton(node));
    answer();
    assert.ok(node.classList.contains('spin-wheel--spinning'));
    assert.equal(spinButton(node).disabled, true, 'nobody spins again while the wheel turns');
    assert.equal(card(node).querySelector('.spin-wheel__card-label'), null, 'the task waits for the stop');
    for (let time = 0; frames.length; time += 16) frames.shift()(time);
    assert.ok(!node.classList.contains('spin-wheel--spinning'));
    assert.equal(card(node).querySelector('.spin-wheel__card-label').textContent, 'Feelings');
    const ticks = notes.filter(note => note.value === 1150).length;
    assert.ok(ticks >= 5 * 5, `${ticks} ticks for five turns`);
    assert.equal(notes.at(-1).value, 1568, 'a ding at the stop');
    node.dispose();
  } finally {
    delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; delete globalThis.AudioContext;
  }
});
