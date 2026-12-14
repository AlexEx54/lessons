'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const model = require('../assets/components/anagrams-model.js');
const exercises = require('../assets/components/exercise-state.js');
const { renderAnagrams } = require('../assets/components/anagrams.js');
const { createDocument } = require('./helpers/lesson-dom.js');

// The mute choice lives in localStorage; Node's own one needs a file, so the tests keep it in memory.
const stored = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) } });

const source = (...words) => ({ type: 'anagrams', id: 'anagrams', title: 'Unscramble the words',
  instruction: 'Put the letters in order.',
  items: words.map((word, i) => ({ id: `word-${i + 1}`, word, imagePrompt: `a ${word} in a cosy room` })) });
const fire = async (node, name = 'click', event = {}) => { for (const fn of node.listeners[name] || []) await fn({ preventDefault() {}, type: name, ...event }); };
const tilesOf = node => node.querySelector('.anagrams__word').children.filter(child => !child.classList.contains('anagrams__tile--dragging'));
const lettersOf = node => tilesOf(node).map(tile => tile.textContent).join('');
// A class board with a known deal (`orders[i]` lists letter indexes of word i) and a server that answers at once.
function classBoard(words, orders, { clock = () => 0, answer = true, ...options } = {}) {
  const author = model.normalizeAnagrams(source(...words));
  const layout = { items: Object.fromEntries(author.items.map((item, i) => [item.id,
    { tileIds: [...item.word].map((_, k) => `${item.id}-tile-${k}`), order: orders[i] }])) };
  const sent = [], doc = createDocument();
  let state = {};
  const node = renderAnagrams({ type: author.type, id: author.id }, {
    presentation: exercises.presentation(author, layout), now: clock,
    onAction: action => {
      sent.push(action);
      if (!answer) return;
      state = exercises.apply(author, state, { ...action, at: clock() }, layout);
      node.updateState(state);
    },
    ...options,
  }, doc);
  return { node, doc, sent, author, layout, state: () => state };
}
async function swap(node, from, to) { await fire(tilesOf(node)[from]); await fire(tilesOf(node)[to]); }
const visible = (node, selector) => !node.querySelector(selector).hidden;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('the draft deals the letters and shows the answer; a student board carries no words', () => {
  const component = source('clock', 'sofa');
  component.items[0].imageSrc = '/media/clock.webp';
  const draft = renderAnagrams(component, {}, createDocument());
  assert.equal(tilesOf(draft).length, 5);
  assert.notEqual(lettersOf(draft), 'clock');
  assert.equal([...lettersOf(draft)].sort().join(''), 'ccklo');
  assert.equal(draft.querySelector('.anagrams__word').style['--an-count'], 5);
  assert.equal(draft.querySelector('.anagrams__answer').textContent, 'clock');
  const [clock, sofa] = draft.querySelector('.anagrams__pictures').children;
  assert.equal(clock.children[0].src, '/media/clock.webp');
  assert.equal(clock.children[0].alt, 'Picture 1');
  assert.ok(clock.classList.contains('anagrams__picture--current'));
  assert.ok(sofa.classList.contains('anagrams__picture--empty'));
  assert.equal(sofa.textContent, '2');
  assert.equal(draft.querySelector('.anagrams__timer').textContent, '0');
  assert.equal(draft.querySelector('.anagrams__score').textContent, '0');
  assert.equal(draft.querySelectorAll('.anagrams__cat').filter(cat => !cat.hidden)[0].src, '/assets/anagrams/cat-idle.webp');
  draft.dispose();

  const { node, author, layout } = classBoard(['clock'], [[4, 3, 2, 1, 0]]);
  assert.equal(node.querySelector('.anagrams__answer'), null);
  assert.equal(lettersOf(node), 'kcolc');
  const teacher = renderAnagrams({ ...author, presentation: exercises.presentation(author, layout) },
    { presentation: exercises.presentation(author, layout), onAction() {} }, createDocument());
  assert.equal(teacher.querySelector('.anagrams__answer').textContent, 'clock');
  assert.equal(lettersOf(teacher), 'kcolc');
  node.dispose(); teacher.dispose();
});

test('two taps swap letters, Alt + arrows move one, and the stopwatch runs on the given clock', async () => {
  let now = 1000;
  const { node, sent, state } = classBoard(['clock'], [[4, 3, 2, 1, 0]], { clock: () => now });
  const first = tilesOf(node)[0];
  await fire(first);
  assert.ok(first.classList.contains('anagrams__tile--selected'));
  assert.equal(first.getAttribute('aria-pressed'), 'true');
  await fire(first);
  assert.equal(first.classList.contains('anagrams__tile--selected'), false);
  await fire(first);
  await fire(node.querySelector('.anagrams__board'), 'click', { target: node.querySelector('.anagrams__board') });
  assert.equal(first.classList.contains('anagrams__tile--selected'), false, 'a press beside the tiles drops the selection');
  await swap(node, 0, 4);
  assert.equal(lettersOf(node), 'ccolk');
  assert.deepEqual({ ...sent[0], actionId: 'id' }, { type: 'swap-tiles', tileId: 'word-1-tile-4', otherTileId: 'word-1-tile-0',
    componentId: 'anagrams', itemId: 'word-1', actionId: 'id' });
  assert.equal(state().startedAt, 1000);
  await fire(tilesOf(node)[4], 'keydown', { altKey: true, key: 'ArrowLeft' });
  assert.equal(lettersOf(node), 'ccokl');
  now = 48_500;
  await fire(tilesOf(node)[0], 'keydown', { altKey: true, key: 'ArrowRight' });
  assert.equal(node.querySelector('.anagrams__timer').textContent, '47');
  now = 125_000;
  node.setInteractive(true);
  assert.equal(node.querySelector('.anagrams__timer').textContent, '2:04');
  await fire(tilesOf(node)[0], 'keydown', { altKey: true, key: 'ArrowLeft' });
  assert.equal(sent.length, 3, 'the first tile has nowhere to go left');
  node.setInteractive(false);
  assert.ok(tilesOf(node).every(tile => tile.disabled));
  node.dispose();
});

test('the last word ends the game: green row, happy cat, finish message and a stopped clock', async () => {
  let now = 1000;
  const { node, sent } = classBoard(['clock'], [[4, 3, 2, 1, 0]], { clock: () => now });
  await swap(node, 0, 4); // ccolk
  now = 31_000;
  await swap(node, 1, 3); // clock
  assert.equal(lettersOf(node), 'clock');
  assert.ok(node.querySelector('.anagrams__word').classList.contains('anagrams__word--solved'));
  assert.ok(visible(node, '.anagrams__done'));
  assert.equal(node.querySelector('.anagrams__status').textContent, 'Well done! All words solved.');
  assert.equal(node.querySelectorAll('.anagrams__cat').filter(cat => !cat.hidden)[0].src, '/assets/sentence-builder/happy-cat.png');
  assert.ok(node.querySelector('.anagrams__pictures').children[0].classList.contains('anagrams__picture--solved'));
  assert.equal(node.querySelector('.anagrams__score').textContent, '1');
  now = 90_000;
  node.setInteractive(true);
  assert.equal(node.querySelector('.anagrams__timer').textContent, '30');
  await swap(node, 0, 1);
  assert.equal(sent.length, 2);
  node.dispose();
});

test('a solved word stays on the board for a moment, a restored page skips it, a reset starts over', async () => {
  const { node, sent, state, author } = classBoard(['sofa', 'clock'], [[1, 0, 2, 3], [4, 3, 2, 1, 0]]);
  assert.equal(lettersOf(node), 'osfa');
  await swap(node, 0, 1);
  assert.equal(lettersOf(node), 'sofa');
  assert.equal(state().currentItemId, 'word-2');
  assert.equal(node.querySelector('.anagrams__status').textContent, 'Solved!');
  assert.ok(node.classList.contains('anagrams--celebrating'), 'the hop plays while the word is celebrated');
  await swap(node, 0, 1);
  assert.equal(sent.length, 1, 'the solved word takes no moves');
  await wait(1300);
  assert.equal(lettersOf(node), 'kcolc');
  assert.ok(!node.classList.contains('anagrams--celebrating'));
  assert.ok(node.querySelector('.anagrams__pictures').children[1].classList.contains('anagrams__picture--current'));
  assert.equal(node.querySelectorAll('.anagrams__cat').filter(cat => !cat.hidden)[0].src, '/assets/anagrams/cat-idle.webp');
  node.updateState({}, { feedback: false });
  assert.equal(lettersOf(node), 'osfa');
  assert.equal(node.querySelector('.anagrams__score').textContent, '0');
  node.dispose();

  const restored = renderAnagrams({ type: author.type, id: author.id }, {
    presentation: exercises.presentation(author, { items: {
      'word-1': { tileIds: ['a', 'b', 'c', 'd'], order: [1, 0, 2, 3] }, 'word-2': { tileIds: ['e', 'f', 'g', 'h', 'i'], order: [4, 3, 2, 1, 0] } } }),
    exerciseState: { currentItemId: 'word-2', items: { 'word-1': { order: ['a', 'b', 'c', 'd'], moves: 1, solved: true } } },
    onAction() {},
  }, createDocument());
  assert.equal(lettersOf(restored), 'kcolc');
  assert.equal(restored.querySelector('.anagrams__status').textContent, '');
  assert.ok(!restored.classList.contains('anagrams--celebrating'), 'a restored page does not replay the hop');
  restored.dispose();
});

test('a class move waits for the server before the next one', async () => {
  const { node, sent, author, layout } = classBoard(['clock'], [[4, 3, 2, 1, 0]], { answer: false });
  await swap(node, 0, 4);
  assert.equal(lettersOf(node), 'ccolk', 'the move shows at once');
  assert.equal(node.getAttribute('aria-busy'), 'true');
  await swap(node, 1, 2);
  assert.equal(sent.length, 1);
  node.updateState(exercises.apply(author, {}, { ...sent[0], at: 5 }, layout), { pending: false });
  await swap(node, 1, 2);
  assert.equal(sent.length, 2);
  node.dispose();

  const window = { ExerciseState: exercises };
  vm.runInNewContext(fs.readFileSync(require.resolve('../assets/class-component-adapters.js'), 'utf8'), { window });
  const now = () => 42;
  const options = window.ClassComponentAdapters.options({ type: 'anagrams', id: 'anagrams', presentation: {} },
    { state: {}, now, send() {}, role: 'student', connected: true });
  assert.equal(options.now, now);
});

test('dragging a letter opens a gap where it will land and sends one move on release', async () => {
  const { node, doc, sent } = classBoard(['clock'], [[4, 3, 2, 1, 0]]);
  // Tiles stand 100 px apart, in the order the row has now.
  const measure = () => tilesOf(node).forEach((tile, i) => { tile.getBoundingClientRect = () => ({ left: i * 100, top: 0, width: 90, height: 90 }); });
  measure();
  const k = tilesOf(node)[0];
  await fire(k, 'pointerdown', { pointerId: 1, button: 0, clientX: 45, clientY: 45 });
  await fire(doc, 'pointermove', { pointerId: 1, clientX: 48, clientY: 46 });
  assert.equal(node.querySelector('.anagrams__tile--dragging'), null, 'a small slip is still a tap');
  await fire(doc, 'pointermove', { pointerId: 1, clientX: 245, clientY: 30 });
  const ghost = node.querySelector('.anagrams__tile--dragging');
  assert.equal(ghost.textContent, 'k');
  assert.equal(ghost.style.left, '200px');
  assert.ok(k.classList.contains('anagrams__tile--placeholder'));
  assert.equal(lettersOf(node), 'cokl' + 'c');
  await fire(doc, 'pointerup', { pointerId: 1, clientX: 245, clientY: 30 });
  assert.equal(node.querySelector('.anagrams__tile--dragging'), null);
  assert.equal(k.classList.contains('anagrams__tile--placeholder'), false);
  assert.deepEqual([sent[0].type, sent[0].tileId, sent[0].toIndex], ['move-tile', 'word-1-tile-4', 2]);
  await fire(k);
  assert.equal(k.classList.contains('anagrams__tile--selected'), false, 'the click that ends a drag is not a tap');

  measure();
  await fire(k, 'pointerdown', { pointerId: 2, button: 0, clientX: 245, clientY: 45 });
  await fire(doc, 'pointermove', { pointerId: 2, clientX: 445, clientY: 45 });
  assert.equal(lettersOf(node), 'colck');
  await fire(doc, 'pointercancel', { pointerId: 2 });
  assert.equal(lettersOf(node), 'cokl' + 'c');
  assert.equal(sent.length, 1);
  node.dispose();
  assert.equal(doc.listeners.pointermove.length, 0);
});

test('sounds are synthesized after the first press and the mute choice is remembered', async () => {
  const notes = [];
  globalThis.AudioContext = class {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    resume() { return Promise.resolve(); }
    createOscillator() { const note = { frequency: {}, connect: gain => gain, start() {}, stop() {} }; notes.push(note); return note; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: target => target }; }
  };
  try {
    const { node } = classBoard(['clock'], [[4, 3, 2, 1, 0]]);
    await swap(node, 0, 4);
    assert.equal(notes.length, 0, 'no sound before the page is pressed');
    await fire(node, 'pointerdown');
    await swap(node, 1, 3);
    assert.equal(notes.length, 1 + 6, 'a tick for the move and the finishing melody');
    const sound = node.querySelector('.anagrams__sound');
    assert.equal(sound.getAttribute('aria-pressed'), 'true');
    await fire(sound);
    assert.equal(sound.getAttribute('aria-pressed'), 'false');
    assert.equal(stored.get('easyclass.anagrams.sound'), 'off');
    node.dispose();
    const muted = classBoard(['clock'], [[4, 3, 2, 1, 0]]).node;
    assert.equal(muted.querySelector('.anagrams__sound').getAttribute('aria-pressed'), 'false');
    await swap(muted, 0, 4);
    assert.equal(notes.length, 7);
    await fire(muted.querySelector('.anagrams__sound'));
    assert.equal(notes.length, 8, 'turning the sound on ticks once');
    assert.equal(stored.has('easyclass.anagrams.sound'), false);
    muted.dispose();
  } finally {
    stored.clear(); delete globalThis.AudioContext;
  }
});
