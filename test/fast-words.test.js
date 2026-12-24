'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const model = require('../assets/components/fast-words-model.js');
const exercises = require('../assets/components/exercise-state.js');
const { studentComponent, teacherComponent, applyComponentAction } = require('../assets/class-rules.js');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createClassSession } = require('../lib/class-store.js');
const { applyAction, readState, sessionPayload } = require('../lib/class-live-store.js');
const { syntheticLesson } = require('./helpers/synthetic-lessons.js');
const { addLibraryLesson } = require('./helpers/library.js');

const WORDS = ['lamp', 'chair', 'kettle', 'umbrella', 'guitar', 'clock', 'sofa'];
const source = (count = 6, questions = 10) => ({ type: 'fastWords', id: 'fast-words', title: 'Fast words',
  instruction: 'Press the picture of the word.', questions,
  items: WORDS.slice(0, count).map((word, i) => ({ id: `word-${i + 1}`, word, imagePrompt: `a ${word}` })) });
const layout = { seed: 7 };
const conflict = error => error.statusCode === 409;
// A game of `task` whose clock the test moves by hand.
function newGame(mode, task = source()) {
  const game = { state: {}, now: 1_000_000,
    act(action) { game.state = exercises.apply(task, game.state, { game: game.state.game, index: game.state.index, at: game.now, ...action }, layout); },
    question: () => model.gameQuestions({ ...task, ...layout }, game.state.game)[game.state.index],
    phase: () => model.phase(task, game.state, game.now),
    level: () => model.barLevel(task, game.state, game.now),
    toQuestion() { game.now = Math.max(game.now, game.state.askedAt); },
    pick(correct = true) {
      const { itemId, optionIds } = game.question();
      game.act({ type: 'pick-picture', itemId: correct ? itemId : optionIds.find(id => id !== itemId && !game.state.wrong.includes(id)) });
    } };
  if (mode) { game.act({ type: 'start-game', mode, game: 1 }); game.toQuestion(); }
  return game;
}

test('fast words need 4 to 12 different words with picture prompts and 10 to 40 questions', () => {
  const component = model.normalizeFastWords({ ...source(), items: [{ id: 'word-1', word: ' alarm   clock ', imagePrompt: 'a clock', imageSrc: '/a.webp' }, ...source().items.slice(1)] });
  assert.deepEqual(component.items[0], { id: 'word-1', word: 'alarm clock', imagePrompt: 'a clock', imageSrc: '/a.webp' });
  const { items } = source();
  for (const [patch, message] of [
    [{ type: 'anagrams' }, /id/], [{ extra: 1 }, /поля/], [{ title: '<b>' }, /Заголовок/],
    [{ questions: 9 }, /от 10 до 40/], [{ questions: 41 }, /от 10 до 40/], [{ questions: '20' }, /от 10 до 40/],
    [{ items: items.slice(0, 3) }, /от 4 до 12/],
    [{ items: Array.from({ length: 13 }, (_, i) => ({ id: `w-${i}`, word: `word ${i}`, imagePrompt: 'x' })) }, /от 4 до 12/],
    [{ items: [...items.slice(1), { ...items[1], id: 'other', word: 'Chair' }] }, /«Chair» повторяется/],
    [{ items: [items[0], ...items] }, /уникальными/],
    [{ items: [{ id: 'x', word: 'x'.repeat(41), imagePrompt: 'x' }, ...items] }, /Слово 1/],
    [{ items: [{ id: 'x', word: 'x' }, ...items] }, /Картинка слова 1/],
  ]) assert.throws(() => model.normalizeFastWords({ ...source(), ...patch }), error => error.statusCode === 400 && message.test(error.message));
});

test('the words of a game come up equally often, never twice in a row, among more and more pictures', () => {
  for (const [count, questions, last] of [[4, 10, 4], [6, 20, 6], [7, 40, 6]]) {
    const task = { ...source(count, questions), items: source(count).items };
    for (let seed = 0; seed < 30; seed++) {
      const game = model.gameQuestions({ ...task, seed }, 1);
      assert.equal(game.length, questions);
      const times = task.items.map(item => game.filter(question => question.itemId === item.id).length);
      assert.ok(Math.max(...times) - Math.min(...times) <= 1, times.join());
      game.forEach(({ itemId, optionIds }, i) => {
        assert.notEqual(itemId, game[i - 1]?.itemId);
        assert.ok(optionIds.includes(itemId));
        assert.equal(new Set(optionIds).size, optionIds.length);
        assert.ok(optionIds.length >= (game[i - 1]?.optionIds.length ?? 3));
      });
      assert.deepEqual([game[0].optionIds.length, game.at(-1).optionIds.length], [3, last]);
    }
  }
  const task = { ...source(), ...layout };
  assert.deepEqual(model.gameQuestions(task, 1), model.gameQuestions(task, 1), 'every page works out the same game');
  assert.notDeepEqual(model.gameQuestions(task, 1), model.gameQuestions(task, 2), 'the next game is another one');
});

test('a slow game has no bar, takes away a wrong picture and ends after the last word', () => {
  const game = newGame();
  assert.equal(game.phase(), 'idle');
  game.act({ type: 'start-game', mode: 'slow', game: 1 });
  assert.equal(game.phase(), 'ready');
  game.toQuestion();
  assert.equal(game.phase(), 'question');
  assert.equal(game.level(), null);
  game.now += 3_600_000;
  assert.deepEqual(model.goneOptions(game.question(), game.state, game.now), [], 'the learner has all the time in the world');
  game.pick(false);
  assert.deepEqual(model.goneOptions(game.question(), game.state, game.now), game.state.wrong);
  assert.throws(() => game.act({ type: 'pick-picture', itemId: game.state.wrong[0] }), conflict);
  assert.throws(() => game.act({ type: 'end-time' }), conflict);
  for (let i = 0; i < 10; i++) {
    game.toQuestion();
    game.pick();
    assert.equal(game.phase(), 'answered');
  }
  assert.throws(() => game.act({ type: 'start-game', mode: 'slow', game: 2 }), conflict, 'the last answer is still on show');
  game.toQuestion();
  assert.equal(game.phase(), 'over');
  // The first answer came after a mistake; from the fifth clean one in a row an answer is worth more.
  assert.deepEqual([game.state.clean, game.state.score], [9, 100 + 4 * 100 + 5 * 150]);
  game.act({ type: 'start-game', mode: 'fast', game: 2 });
  assert.deepEqual([game.phase(), game.state.score, game.level()], ['ready', 0, 1]);
});

test('the bar drains faster towards the end, stands still between questions and is refilled by an answer', () => {
  const game = newGame('fast');
  assert.equal(game.level(), 1);
  game.now += 5000;
  assert.ok(Math.abs(game.level() - .8) < 1e-9);
  game.pick();
  assert.equal(game.level(), 1, 'an answer gives back a fifth');
  game.now = game.state.askedAt;
  assert.equal(game.level(), 1, 'the bar waits for the next word');
  game.now += 12500;
  game.pick(false);
  const before = game.level();
  game.pick();
  assert.ok(Math.abs(game.level() - before - .1) < 1e-9, 'after a mistake only a tenth comes back');
  while (game.state.index < 9) { game.toQuestion(); game.pick(); }
  game.toQuestion();
  const level = game.level();
  game.now += 1200;
  assert.ok(Math.abs(level - game.level() - .1) < 1e-9, 'the last bar lasts 12 seconds');
});

test('an empty bar ends the game only by the server clock and only once', () => {
  const game = newGame('fast');
  game.now += 24_999;
  assert.throws(() => game.act({ type: 'end-time' }), conflict);
  game.now += 1;
  game.act({ type: 'end-time' });
  assert.equal(game.phase(), 'over');
  assert.throws(() => game.act({ type: 'end-time' }), conflict);
  assert.throws(() => game.pick(), conflict);
});

test('hints take the wrong pictures away one by one and never the right one', () => {
  const game = newGame('fast');
  const { itemId, optionIds } = game.question();
  const gone = wait => model.goneOptions(game.question(), game.state, game.state.askedAt + wait);
  assert.deepEqual([gone(0).length, gone(3999).length, gone(4000).length, gone(6000).length, gone(20_000).length], [0, 0, 1, 2, 2]);
  assert.deepEqual([itemId, ...gone(20_000)].sort(), [...optionIds].sort());
});

test('the pace changes how fast the rest of the bar drains and stays for the next game', () => {
  const game = newGame('fast');
  game.now += 5000;
  game.act({ type: 'set-pace', pace: 200 });
  assert.ok(Math.abs(game.level() - .8) < 1e-9, 'the time already gone keeps its old price');
  game.now += 2500;
  assert.ok(Math.abs(game.level() - .6) < 1e-9);
  game.act({ type: 'set-pace', pace: 40 });
  game.now += 12_500;
  assert.ok(Math.abs(game.level() - .4) < 1e-9);
  for (const pace of [20, 220, 90, 100.5, '100', undefined]) assert.throws(() => game.act({ type: 'set-pace', pace }), /темп/);
  game.pick();
  game.act({ type: 'set-pace', pace: 80 });
  assert.equal(game.state.bar.at, game.state.askedAt, 'a change between questions does not start the bar early');
  game.act({ type: 'leave-game' });
  assert.deepEqual([game.phase(), game.state], ['idle', { game: 1, pace: 80 }]);
  game.act({ type: 'start-game', mode: 'fast', game: 2 });
  assert.equal(game.state.pace, 80);
});

test('actions of a stale page and unknown ones are refused', () => {
  const game = newGame('fast');
  const { itemId } = game.question();
  assert.throws(() => game.act({ type: 'start-game', mode: 'slow', game: 2 }), conflict, 'the game is still on');
  assert.throws(() => game.act({ type: 'pick-picture', itemId, index: 1 }), conflict);
  assert.throws(() => game.act({ type: 'pick-picture', itemId, game: 2 }), conflict);
  assert.throws(() => game.act({ type: 'pick-picture', itemId: 'word-99' }), /не найдена/);
  assert.throws(() => game.act({ type: 'spin-wheel' }), /Неизвестное действие/);
  assert.throws(() => game.act({ type: 'pick-picture', itemId, at: undefined }), /времени/);
  assert.throws(() => newGame().act({ type: 'start-game', mode: 'turbo', game: 1 }), /режим/);
  assert.throws(() => newGame().act({ type: 'leave-game' }), conflict);
  game.pick();
  assert.throws(() => game.act({ type: 'pick-picture', itemId, index: 0 }), conflict, 'a second click on the same picture');
});

test('a page plays by the same rules from the presentation, which has no picture prompts', () => {
  const component = model.normalizeFastWords(source());
  component.items[0].imageSrc = '/lamp.webp';
  const shown = exercises.presentation(component, layout);
  assert.deepEqual(shown.items.slice(0, 2), [{ id: 'word-1', word: 'lamp', imageSrc: '/lamp.webp' }, { id: 'word-2', word: 'chair' }]);
  assert.equal(JSON.stringify(shown).includes('imagePrompt'), false);
  const start = { type: 'start-game', mode: 'fast', game: 1, at: 1000 };
  assert.deepEqual(exercises.apply(shown, {}, start), exercises.apply(component, {}, start, layout));
  assert.ok(Number.isInteger(exercises.createLayout(component).seed));
});

test('both roles play, and only the teacher sets the pace', () => {
  const component = model.normalizeFastWords(source());
  const state = { _layouts: { 'fast-words': layout } };
  assert.deepEqual(teacherComponent(component, state).presentation, studentComponent(component, state).presentation);
  const act = (role, action) => applyComponentAction({ role, component, state, action: { at: 1000, ...action } });
  act('student', { type: 'start-game', mode: 'fast', game: 1 });
  assert.throws(() => act('student', { type: 'set-pace', pace: 80 }), error => error.statusCode === 403);
  act('teacher', { type: 'set-pace', pace: 80 });
  assert.equal(state.exercises['fast-words'].pace, 80);
  assert.throws(() => act('observer', { type: 'leave-game', game: 1 }), /доступа/);
});

test('a live class shares the game and runs it on the server clock', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fast-words-session-'));
  const db = openDatabase(path.join(directory, 'app.sqlite'));
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const teacher = createUser({ email: 'fast-words@test.local', displayName: 'Teacher', passwordHash: 'unused' }, db);
  const content = syntheticLesson('template-2');
  content.stages[7].content.splice(1, 0, source());
  addLibraryLesson(db, content);
  const lesson = createClassSession({ level: 'A2', age: '12-14', className: 'Vocabulary', lessonId: 'superhero', expectedRevision: 1,
    requestKey: crypto.randomUUID(), scheduledAt: '2099-01-01T10:00:00.000Z' }, teacher.id, db);
  const access = { role: 'teacher', sessionId: lesson.id, ownerId: teacher.id }, student = { ...access, role: 'student' };
  const projected = role => sessionPayload(role, db).lesson.content.stages[7].content.find(item => item.type === 'fastWords').presentation;
  assert.deepEqual(projected(student), projected(access));
  const act = (role, action) => applyAction(role, { ...action, game: 1, stageId: 'wrap-up', componentId: 'fast-words' }, db).exercises['fast-words'];
  const before = Date.now();
  const started = act(student, { type: 'start-game', mode: 'fast', at: 1 });
  assert.ok(started.askedAt > before, 'a page cannot set the clock');
  assert.throws(() => act(access, { type: 'start-game', mode: 'fast' }), conflict);
  assert.throws(() => act(student, { type: 'end-time', index: 0, at: before + 3_600_000 }), conflict);
  assert.equal(act(access, { type: 'set-pace', pace: 120 }).pace, 120);
  assert.deepEqual(sessionPayload(student, db).state.exercises, sessionPayload(access, db).state.exercises);
  const { seed } = projected(student);
  applyAction(access, { type: 'reset-stage', stageId: 'wrap-up' }, db);
  assert.equal(readState(lesson.id, db).exercises['fast-words'], undefined);
  assert.equal(projected(student).seed, seed);
});
