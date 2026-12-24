'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const model = require('../assets/components/fast-words-model.js');
const exercises = require('../assets/components/exercise-state.js');
const { renderFastWords } = require('../assets/components/fast-words.js');
const { createDocument } = require('./helpers/lesson-dom.js');

// The mute choice lives in localStorage; Node's own one needs a file, so the tests keep it in memory.
const stored = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) } });
// A browser voice that writes down what it says; the silent word that unlocks it has no volume.
const said = [];
let voices = [{ lang: 'ru-RU', default: true }, { lang: 'en-US' }, { lang: 'en-GB' }];
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
globalThis.speechSynthesis = { speaking: false, getVoices: () => voices, cancel() {},
  speak(utterance) { if (utterance.volume) said.push([utterance.text, utterance.lang]); } };

const WORDS = ['lamp', 'chair', 'kettle', 'umbrella', 'guitar', 'clock'];
const source = () => ({ type: 'fastWords', id: 'fast-words', title: 'Fast words', instruction: 'Press the picture.', questions: 10,
  items: WORDS.map((word, i) => ({ id: `word-${i + 1}`, word, imagePrompt: `a ${word}`, ...(i ? { imageSrc: `/${word}.webp` } : {}) })) });
const layout = { seed: 7 };
const find = (node, name) => node.querySelector(`.fast-words__${name}`);
const text = (node, name) => find(node, name).textContent;
const picturesOf = node => find(node, 'pictures').children;
const phaseOf = node => find(node, 'board').dataset.phase;
const pictureOf = (node, right = true) => picturesOf(node).find(picture => !picture.disabled
  && (WORDS[picture.dataset.itemId.slice(5) - 1] === text(node, 'word')) === right);
const start = (node, mode) => find(node, `start--${mode}`).click();
const steps = node => node.querySelectorAll('.fast-words__pace-step');
// A board with a clock moved by hand: `pass` lets the time go and the timer tick.
function clockedBoard(t, options = {}, data = source()) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let time = 1_000_000;
  const node = renderFastWords(data, { now: () => time, ...options }, createDocument());
  t.after(() => node.dispose());
  return { node, now: () => time, pass(ms) { time += ms; t.mock.timers.tick(100); } };
}
// A class board with a server that answers at once and shares the state with both roles.
function classBoard(t, viewerRole) {
  const author = model.normalizeFastWords(source()), sent = [];
  let state = {};
  const board = clockedBoard(t, { viewerRole, presentation: exercises.presentation(author, layout), onAction(action) {
    sent.push(action);
    state = exercises.apply(author, state, { ...action, at: board.now() }, layout);
    board.node.updateState(state);
  } }, { type: author.type, id: author.id });
  return { ...board, sent };
}

test('the draft plays a slow game to the end on its own', t => {
  const { node, pass } = clockedBoard(t);
  assert.equal(phaseOf(node), 'idle');
  assert.equal(find(node, 'menu').hidden, false);
  assert.equal(find(node, 'pace'), null);
  start(node, 'slow');
  assert.deepEqual([phaseOf(node), find(node, 'menu').hidden, find(node, 'ready').hidden, find(node, 'word').hidden], ['ready', true, false, true]);
  pass(1800);
  assert.deepEqual([phaseOf(node), text(node, 'counter'), picturesOf(node).length], ['question', '1/10', 3]);
  assert.equal(text(node, 'status'), text(node, 'word'));

  const wrong = pictureOf(node, false);
  wrong.click();
  assert.ok(wrong.classList.contains('fast-words__picture--wrong'));
  assert.equal(wrong.disabled, true);
  const right = pictureOf(node);
  right.click();
  assert.equal(phaseOf(node), 'answered');
  assert.equal(picturesOf(node).find(picture => picture === right), right, 'the answered question stays on the board');
  assert.ok(right.classList.contains('fast-words__picture--right'));
  assert.ok(wrong.classList.contains('fast-words__picture--gone'));
  assert.deepEqual([text(node, 'counter'), text(node, 'score')], ['1/10', '100']);
  for (let i = 1; i < 10; i++) {
    pass(1000);
    assert.equal(text(node, 'counter'), `${i + 1}/10`);
    pictureOf(node).click();
  }
  pass(1000);
  assert.deepEqual([phaseOf(node), text(node, 'menu-title')], ['over', 'Well done!']);
  assert.match(text(node, 'result'), /^Score \d+ · 9 of 10 right first time$/);
  assert.match(text(node, 'status'), /^Well done! Score/);
  start(node, 'fast');
  assert.deepEqual([phaseOf(node), text(node, 'score')], ['ready', '0']);
});

test('the bar of a fast game runs out by itself, with hints on the way', t => {
  const { node, pass } = clockedBoard(t);
  start(node, 'fast');
  pass(1800);
  const track = find(node, 'track');
  assert.equal(track.style['--fw-part'], '1.000');
  pass(5000);
  assert.equal(track.style['--fw-part'], '0.800');
  assert.equal(picturesOf(node).filter(picture => picture.classList.contains('fast-words__picture--gone')).length, 1);
  pass(15_000);
  assert.ok(track.classList.contains('fast-words__track--low'));
  assert.equal(phaseOf(node), 'question');
  pass(5000);
  assert.deepEqual([phaseOf(node), text(node, 'menu-title')], ['over', 'Time’s up!']);
  assert.equal(find(node, 'menu-cat').src, '/assets/fast-words/cat-tired.webp');
});

test('a picture that is not drawn yet is replaced by its word', t => {
  const { node, pass } = clockedBoard(t);
  start(node, 'slow');
  for (let i = 0; i < 10; i++) {
    pass(1800);
    for (const picture of picturesOf(node)) {
      const lamp = picture.dataset.itemId === 'word-1';
      assert.equal(picture.children[0].tagName, lamp ? 'SPAN' : 'IMG');
      if (lamp) assert.equal(picture.textContent || picture.children[0].textContent, 'lamp');
    }
    pictureOf(node).click();
  }
});

test('the draft puts new pictures into the running game; class and library pages get no list', async t => {
  const calls = [], saved = { ...source(), items: source().items.map(item => ({ ...item, imageSrc: '/new.webp' })) };
  const { node, pass } = clockedBoard(t, { viewerRole: 'teacher',
    onUpload: async (file, componentId, itemId) => { calls.push([file.name, componentId, itemId]); return saved; } });
  start(node, 'slow');
  pass(1800);
  const word = text(node, 'word'), ids = picturesOf(node).map(picture => picture.dataset.itemId);
  const row = node.querySelector('.item-pictures__row'), input = row.querySelector('input');
  assert.equal(row.querySelector('.item-pictures__word').textContent, 'lamp');
  input.files = [{ name: 'lamp.png' }];
  input.listeners.change.forEach(listener => listener());
  await new Promise(setImmediate);
  assert.deepEqual(calls, [['lamp.png', 'fast-words', 'word-1']]);
  assert.deepEqual([phaseOf(node), text(node, 'word'), picturesOf(node).map(picture => picture.dataset.itemId)], ['question', word, ids]);
  assert.ok(picturesOf(node).every(picture => picture.children[0].src === '/new.webp'));

  const plain = renderFastWords(source(), {}, createDocument());
  assert.equal(plain.querySelector('.item-pictures'), null);
  plain.dispose();
  t.mock.timers.reset();
  assert.equal(classBoard(t, 'teacher').node.querySelector('.item-pictures'), null);
});

test('leaving a game brings back the choice, and a page that cannot act does nothing', t => {
  const { node, pass, sent } = classBoard(t, 'student');
  start(node, 'fast');
  pass(1800);
  node.setInteractive(false);
  assert.ok(picturesOf(node).every(picture => picture.disabled));
  find(node, 'leave').click();
  pass(60_000);
  assert.deepEqual([phaseOf(node), sent.length], ['question', 1], 'the end of the time waits for the connection too');
  node.setInteractive(true);
  find(node, 'leave').click();
  assert.equal(phaseOf(node), 'idle');
  assert.deepEqual(sent.map(action => action.type), ['start-game', 'leave-game']);
});

test('the teacher alone has the pace, in steps of 20 percent within its limits', t => {
  const student = classBoard(t, 'student');
  assert.equal(find(student.node, 'pace'), null);
  t.mock.timers.reset();
  const { node, sent, pass } = classBoard(t, 'teacher');
  const [slower, faster] = steps(node);
  faster.click();
  assert.equal(text(node, 'pace-value'), '120%');
  start(node, 'fast');
  pass(1800);
  slower.click(); slower.click();
  assert.deepEqual(sent.map(action => action.pace), [120, undefined, 100, 80]);
  slower.click(); slower.click();
  assert.deepEqual([text(node, 'pace-value'), slower.disabled, faster.disabled], ['40%', true, false]);
  find(node, 'leave').click();
  start(node, 'slow');
  assert.equal(find(node, 'pace').hidden, true, 'a game without time has no pace');
});

test('in a class the student hears every word, and the teacher only on request', t => {
  said.length = 0;
  const student = classBoard(t, 'student');
  start(student.node, 'slow');
  student.pass(1800);
  const first = text(student.node, 'word');
  student.pass(100);
  assert.deepEqual(said, [[first, 'en-GB']], 'once, and in English on a Russian system');
  find(student.node, 'word').click();
  assert.equal(said.length, 2);
  find(student.node, 'sound').listeners.click.forEach(listener => listener());
  pictureOf(student.node).click();
  student.pass(1000);
  assert.equal(said.length, 2, 'muted');
  find(student.node, 'sound').listeners.click.forEach(listener => listener());
  t.mock.timers.reset();

  said.length = 0;
  const teacher = classBoard(t, 'teacher');
  start(teacher.node, 'slow');
  teacher.pass(1800);
  assert.deepEqual(said, []);
  find(teacher.node, 'word').click();
  assert.equal(said.length, 1);
  voices = [{ lang: 'ru-RU', default: true }];
  find(teacher.node, 'word').click();
  assert.equal(said.length, 1, 'no English voice, no word');
});

test('a live class gives the game its clock and forgets a queued press that came too late', () => {
  const window = { ExerciseState: exercises };
  vm.runInNewContext(fs.readFileSync(require.resolve('../assets/class-component-adapters.js'), 'utf8'), { window });
  const component = { type: 'fastWords', id: 'fast-words', presentation: exercises.presentation(model.normalizeFastWords(source()), layout) };
  const now = () => 42;
  const options = window.ClassComponentAdapters.options(component, { state: {}, now, send() {}, role: 'teacher', connected: true });
  assert.deepEqual([options.now, options.viewerRole], [now, 'teacher']);
  const state = {}, preview = action => window.ClassComponentAdapters.preview(component, state, { componentId: 'fast-words', at: 1000, ...action });
  preview({ type: 'start-game', mode: 'fast', game: 1 });
  assert.equal(state.exercises['fast-words'].mode, 'fast');
  const before = state.exercises['fast-words'];
  preview({ type: 'pick-picture', game: 1, index: 5, itemId: 'word-1' });
  assert.equal(state.exercises['fast-words'], before);
  // Only a late action is expected: any other error of a model must not be hidden.
  assert.throws(() => preview({ type: 'jump', game: 1 }), /Неизвестное действие/);
  assert.equal(state.exercises['fast-words'], before);
});
