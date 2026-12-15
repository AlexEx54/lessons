'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const model = require('../assets/components/anagrams-model.js');
const exercises = require('../assets/components/exercise-state.js');
const { studentComponent, teacherComponent, applyComponentAction } = require('../assets/class-rules.js');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createClassSession } = require('../lib/class-store.js');
const { applyAction, readState, sessionPayload } = require('../lib/class-live-store.js');
const { syntheticLesson } = require('./helpers/synthetic-lessons.js');
const { addLibraryLesson } = require('./helpers/library.js');

const source = (...words) => ({ type: 'anagrams', id: 'anagrams', title: 'Unscramble the words',
  instruction: 'Put the letters in order.',
  items: words.map((word, i) => ({ id: `word-${i + 1}`, word, imagePrompt: `a ${word} in a cosy room` })) });
const task = (...words) => model.normalizeAnagrams(source(...words));
const letters = (item, order) => order.map(id => item.tiles.find(tile => tile.id === id).letter).join('');
// Moves that put the row in order: each place takes the first tile further on with the letter it needs.
function solvingMoves(word, item, order = item.tiles.map(tile => tile.id)) {
  const row = [...order], moves = [];
  for (let i = 0; i < word.length; i++) {
    const from = row.findIndex((id, index) => index >= i && item.tiles.find(tile => tile.id === id).letter === word[i]);
    if (from === i) continue;
    moves.push({ type: 'move-tile', itemId: item.id, tileId: row[from], toIndex: i });
    row.splice(i, 0, ...row.splice(from, 1));
  }
  return moves;
}

test('anagram words are English words or short phrases of 3 to 12 letters with picture prompts', () => {
  const component = model.normalizeAnagrams({ ...source('clock'), items: [{ id: 'clock', word: ' Clock ', imagePrompt: 'a wall clock' }] });
  assert.equal(component.items[0].word, 'clock');
  assert.deepEqual(task(' Frying  Pan', 'new in town', 'go up').items.map(item => item.word), ['frying pan', 'new in town', 'go up']);
  assert.equal(model.normalizeAnagrams({ ...source('sofa'), items: [{ ...source('sofa').items[0], imageSrc: '/a.webp' }] }).items[0].imageSrc, '/a.webp');
  for (const patch of [{ type: 'sentenceBuilder' }, { items: [] }, { unexpected: true }, { title: '<b>' },
    { items: [source('sofa').items[0], source('sofa').items[0]] }, { items: [{ id: 'x', word: 'sofa' }] },
    { items: Array.from({ length: model.MAX_WORDS + 1 }, (_, i) => ({ id: `w-${i}`, word: 'sofa', imagePrompt: 'a sofa' })) }]) {
    assert.throws(() => model.normalizeAnagrams({ ...source('sofa'), ...patch }));
  }
  for (const word of ['ox', 'a b', 'café', 'abcdefghijklm', 'washing machine', 'one two three four', 'new-york', "don't", 'aaa', 'aa aa']) {
    assert.throws(() => task(word), /слов|Слов/);
  }
});

test('a phrase keeps its spaces in place: the letters are shuffled across it and spelled without them', () => {
  const component = task('frying pan');
  const layout = model.createLayout(component, crypto.randomUUID, indexes => [...indexes].reverse());
  const [item] = exercises.presentation(component, layout).items;
  assert.equal(letters(item, item.tiles.map(tile => tile.id)), 'napgniyrf');
  assert.deepEqual(item.lengths, [6, 3]);
  let state = {};
  for (const action of solvingMoves('fryingpan', item)) state = exercises.apply(component, state, action, layout);
  assert.equal(state.completed, true);
  assert.deepEqual(exercises.presentation(task('clock'), exercises.createLayout(task('clock'), crypto.randomUUID)).items[0].lengths, [5]);
});

test('the dealt letters never spell the word and the presentation names no word', () => {
  const component = task('abc', 'clock', 'mirror');
  let n = 0;
  for (let round = 0; round < 50; round++) {
    const layout = exercises.createLayout(component, () => `tile-${++n}`);
    const shown = exercises.presentation(component, layout);
    shown.items.forEach((item, i) => {
      const word = component.items[i].word;
      assert.notEqual(letters(item, item.tiles.map(tile => tile.id)), word);
      assert.deepEqual([...letters(item, item.tiles.map(tile => tile.id))].sort(), [...word].sort());
    });
    const text = JSON.stringify(shown);
    assert.equal(text.includes('clock'), false);
    assert.equal(text.includes('imagePrompt'), false);
  }
});

test('moves and swaps reorder the row; a spelled word is solved and the next one starts', () => {
  const component = task('apple', 'sofa');
  // Reversed rows (ELPPA, AFOS), so that no early move spells the word by chance.
  const layout = model.createLayout(component, crypto.randomUUID, indexes => [...indexes].reverse());
  const shown = exercises.presentation(component, layout);
  const [apple, sofa] = shown.items;
  const ids = apple.tiles.map(tile => tile.id);
  let state = exercises.apply(component, {}, { type: 'swap-tiles', itemId: apple.id, tileId: ids[0], otherTileId: ids[4], at: 1000 }, layout);
  assert.deepEqual(state.items[apple.id].order, [ids[4], ids[1], ids[2], ids[3], ids[0]]);
  assert.deepEqual(state.rounds, [{ startedAt: 1000 }]);
  state = exercises.apply(component, state, { type: 'move-tile', itemId: apple.id, tileId: ids[4], toIndex: 2, at: 2000 }, layout);
  assert.deepEqual(state.items[apple.id].order, [ids[1], ids[2], ids[4], ids[3], ids[0]]);
  assert.equal(state.items[apple.id].moves, 2);
  assert.deepEqual(state.rounds, [{ startedAt: 1000 }]);
  for (const bad of [{ type: 'move-tile', tileId: ids[1], toIndex: 0 }, { type: 'move-tile', tileId: ids[1], toIndex: 5 },
    { type: 'swap-tiles', tileId: ids[1], otherTileId: ids[1] }, { type: 'move-tile', tileId: 'missing', toIndex: 0 },
    { type: 'check-sentence' }]) {
    assert.throws(() => exercises.apply(component, state, { ...bad, itemId: apple.id }, layout), /букв|Буква|действие/);
  }
  assert.throws(() => exercises.apply(component, state, { type: 'swap-tiles', itemId: sofa.id, tileId: ids[0], otherTileId: ids[1] }, layout),
    error => error.statusCode === 409);
  // Either "p" tile may stand in either place.
  for (const action of solvingMoves('apple', apple, state.items[apple.id].order)) {
    state = exercises.apply(component, state, { ...action, at: 3000 }, layout);
  }
  assert.equal(state.items[apple.id].solved, true);
  assert.equal(state.currentItemId, sofa.id);
  assert.equal(state.completed, undefined);
  assert.throws(() => exercises.apply(component, state, { type: 'swap-tiles', itemId: apple.id, tileId: ids[0], otherTileId: ids[1] }, layout),
    error => error.statusCode === 409);
  for (const action of solvingMoves('sofa', sofa)) state = exercises.apply(component, state, { ...action, at: 9000 }, layout);
  assert.equal(state.completed, true);
  assert.deepEqual(state.rounds, [{ startedAt: 1000, finishedAt: 9000 }]);
  assert.throws(() => exercises.apply(component, state, { type: 'swap-tiles', itemId: sofa.id, tileId: sofa.tiles[0].id, otherTileId: sofa.tiles[1].id }, layout),
    error => error.statusCode === 409);
});

test('words are played in rounds, each on its own stopwatch from its first move to its last word', () => {
  assert.deepEqual(model.rounds(task('sofa', 'clock', 'apple')).map(items => items.length), [3]);
  const component = model.normalizeAnagrams({ ...source('sofa', 'clock', 'apple'), roundSize: 2 });
  assert.deepEqual(model.rounds(component).map(items => items.map(item => item.word)), [['sofa', 'clock'], ['apple']]);
  for (const roundSize of [0, model.MAX_WORDS + 1, 1.5, '2']) {
    assert.throws(() => model.normalizeAnagrams({ ...source('sofa'), roundSize }), /раунде/);
  }
  const layout = model.createLayout(component, crypto.randomUUID, indexes => [...indexes].reverse());
  const shown = exercises.presentation(component, layout);
  assert.equal(shown.roundSize, 2);
  const [sofa, clock, apple] = shown.items;
  let state = {};
  const solve = (word, item, at) => {
    for (const action of solvingMoves(word, item, state.items?.[item.id]?.order)) state = exercises.apply(component, state, { ...action, at }, layout);
  };
  solve('sofa', sofa, 1000);
  solve('clock', clock, 43_000);
  assert.deepEqual(state.rounds, [{ startedAt: 1000, finishedAt: 43_000 }]);
  assert.equal(state.currentItemId, apple.id);
  assert.equal(state.completed, undefined);
  solve('apple', apple, 50_000);
  assert.deepEqual(state.rounds, [{ startedAt: 1000, finishedAt: 43_000 }, { startedAt: 50_000, finishedAt: 50_000 }]);
  assert.equal(state.completed, true);
});

test('a page predicts moves from the presentation but leaves the check and the clock to the server', () => {
  const component = task('sofa');
  const layout = exercises.createLayout(component, crypto.randomUUID);
  const shown = exercises.presentation(component, layout);
  let state = {};
  for (const action of solvingMoves('sofa', shown.items[0])) state = exercises.apply(shown, state, action);
  assert.equal(letters(shown.items[0], state.items[shown.items[0].id].order), 'sofa');
  assert.equal(state.items[shown.items[0].id].solved, false);
  assert.equal(state.completed, undefined);
  assert.equal(state.rounds, undefined);
});

test('class rules give the teacher the words and the student only the tiles', () => {
  const component = task('clock');
  const state = { _layouts: { anagrams: exercises.createLayout(component, crypto.randomUUID) } };
  const student = studentComponent(component, state), teacher = teacherComponent(component, state);
  assert.deepEqual(Object.keys(student), ['type', 'id', 'presentation']);
  assert.equal(JSON.stringify(student).includes('clock'), false);
  assert.equal(teacher.items[0].word, 'clock');
  assert.deepEqual(teacher.presentation, student.presentation);
  const tiles = student.presentation.items[0].tiles;
  applyComponentAction({ role: 'student', component, state,
    action: { type: 'swap-tiles', itemId: 'word-1', tileId: tiles[0].id, otherTileId: tiles[1].id } });
  assert.equal(state.exercises.anagrams.items['word-1'].moves, 1);
  assert.throws(() => applyComponentAction({ role: 'observer', component, state,
    action: { type: 'swap-tiles', itemId: 'word-1', tileId: tiles[0].id, otherTileId: tiles[1].id } }), /доступа/);
});

test('a live class shares the anagrams and times them on the server clock', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anagrams-session-'));
  const databasePath = path.join(directory, 'app.sqlite');
  let db = openDatabase(databasePath);
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const teacher = createUser({ email: 'anagrams@test.local', displayName: 'Teacher', passwordHash: 'unused' }, db);
  const content = syntheticLesson('template-2');
  const author = task('clock', 'sofa');
  content.stages[7].content.splice(1, 0, author);
  addLibraryLesson(db, content);
  const lesson = createClassSession({ level: 'A2', age: '12-14', className: 'Vocabulary', lessonId: 'superhero', expectedRevision: 1,
    requestKey: crypto.randomUUID(), scheduledAt: '2099-01-01T10:00:00.000Z' }, teacher.id, db);
  const access = { role: 'teacher', sessionId: lesson.id, ownerId: teacher.id }, student = { ...access, role: 'student' };
  const projected = role => sessionPayload(role, db).lesson.content.stages[7].content.find(item => item.type === 'anagrams').presentation;
  const shown = projected(student);
  assert.equal(JSON.stringify(shown).includes('clock'), false);
  const before = Date.now();
  const payload = sessionPayload(student, db);
  assert.ok(payload.serverTime >= before && payload.serverTime <= Date.now());
  const act = action => applyAction(student, { ...action, stageId: 'wrap-up', componentId: author.id }, db);
  const [clock, sofa] = shown.items;
  // A page cannot set the clock: the server stamps every action itself.
  let state = act({ ...solvingMoves('clock', clock)[0], at: 1 });
  const { startedAt } = state.exercises.anagrams.rounds[0];
  assert.ok(startedAt >= before);
  db.close(); db = openDatabase(databasePath);
  assert.deepEqual(projected(student), shown);
  for (const action of solvingMoves('clock', clock, state.exercises.anagrams.items[clock.id].order)) state = act(action);
  assert.equal(state.exercises.anagrams.currentItemId, sofa.id);
  for (const action of solvingMoves('sofa', sofa)) state = applyAction(access, { ...action, stageId: 'wrap-up', componentId: author.id }, db);
  assert.equal(state.exercises.anagrams.completed, true);
  assert.equal(state.exercises.anagrams.rounds[0].startedAt, startedAt);
  assert.ok(state.exercises.anagrams.rounds[0].finishedAt >= startedAt);
  assert.deepEqual(sessionPayload(student, db).state.exercises, sessionPayload(access, db).state.exercises);
  state = applyAction(access, { type: 'reset-stage', stageId: 'wrap-up' }, db);
  assert.equal(state.exercises.anagrams, undefined);
  assert.deepEqual(projected(student), shown);
  assert.deepEqual(readState(lesson.id, db).exercises.anagrams, undefined);
});
