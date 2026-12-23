'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDatabase } = require('../lib/db.js');
const { moveGapHints } = require('../scripts/move-gap-hints.js');

const OLD_INSTRUCTION = 'Type the English word or phrase next to each Russian hint.';

const oldWords = (fields = {}) => ({
  type: 'gapFill', id: 'type-words', title: 'Type the English words.', instruction: OLD_INSTRUCTION,
  text: '1. I always take an **зонт** [[extra-1]]\n2. The children flew a **воздушный змей** [[extra-2]]',
  gaps: [{ id: 'extra-1', answer: 'umbrella' }, { id: 'extra-2', answer: 'kite' }],
  ...fields,
});
const verbForms = {
  type: 'gapFill', id: 'verb-forms', title: 'Task 2', instruction: 'Type the correct form of the verbs.',
  text: '**Ann:** She [[gap-1]] home.\nHe **always** [[gap-2]]',
  gaps: [{ id: 'gap-1', answer: 'went', example: 'go' }, { id: 'gap-2', answer: 'wins', example: 'win' }],
};
const lesson = (...content) => JSON.stringify({ title: 'Урок', stages: [{ id: 'one', content }] });

function fixture(t, content) {
  const database = openDatabase(':memory:');
  t.after(() => database.close());
  database.exec(`INSERT INTO users (id, email, password_hash, display_name, created_at, updated_at) VALUES ('u', 'u@test.local', 'x', 'U', 'x', 'x');
    INSERT INTO classes (id, owner_id, name, invite_token, created_at) VALUES ('class', 'u', 'Маша', 't', 'x')`);
  database.prepare(`INSERT INTO library_lessons (id, title, age, level, category, description, skills_json, duration, cover, content_json, updated_at)
    VALUES ('lesson', 'Урок', 'adults', 'B1', 'Speaking', 'Описание', '[]', '45 мин', '', ?, 'x')`).run(content);
  database.prepare(`INSERT INTO class_sessions (id, class_id, request_key, request_json, library_revision, title, level, duration,
    cover, content_json, scheduled_at, time_zone, created_at) VALUES ('session', 'class', 'k', '{}', 1, 'Урок', 'B1', '45 мин', '', ?, 'x', 'UTC', 'x')`).run(content);
  const lines = [];
  return {
    lines,
    run: apply => moveGapHints({ database, apply, log: line => lines.push(line) }),
    read: table => database.prepare(`SELECT content_json FROM ${table}`).get().content_json,
  };
}

test('the hints move from the text to the gaps, and the other exercises stay as they are', t => {
  const { run, read } = fixture(t, lesson(verbForms, oldWords()));
  run(true);
  const expected = lesson(verbForms, oldWords({
    instruction: 'Type the English word or phrase for each Russian hint.',
    text: '**1.** I always take an [[extra-1]]\n**2.** The children flew a [[extra-2]]',
    gaps: [{ id: 'extra-1', answer: 'umbrella', hint: 'зонт' }, { id: 'extra-2', answer: 'kite', hint: 'воздушный змей' }],
  }));
  assert.equal(read('library_lessons'), expected);
  assert.equal(read('class_sessions'), expected);
  assert.deepEqual(run(true).map(total => total.exercises), [0, 0, 0]);
  assert.equal(read('class_sessions'), expected);
});

test('without --apply the script only reports', t => {
  const content = lesson(oldWords());
  const { run, read, lines } = fixture(t, content);
  assert.deepEqual(run(false).map(total => total.exercises), [1, 0, 1]);
  assert.equal(read('library_lessons'), content);
  assert.match(lines.at(-1), /ничего не изменено/);
});

test("the teacher's own instruction is kept", t => {
  const { run, read } = fixture(t, lesson(oldWords({ instruction: 'Напиши слова.' })));
  run(true);
  const [exercise] = JSON.parse(read('library_lessons')).stages[0].content;
  assert.equal(exercise.instruction, 'Напиши слова.');
  assert.equal(exercise.gaps[0].hint, 'зонт');
});

test('an exercise in another format is reported and left alone', t => {
  const content = lesson(oldWords({ text: '1. I always take an **зонт** [[extra-1]]\n2. The [[extra-2]] is **змей**' }));
  const { run, read, lines } = fixture(t, content);
  assert.deepEqual(run(true).map(total => total.unknown), [1, 0, 1]);
  assert.equal(read('library_lessons'), content);
  assert.match(lines[0], /Незнакомый формат.*library_lessons lesson «Урок», задание type-words/);
});

test('the report run leaves the database file as it is, pending migrations included', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'move-gap-hints-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'app.sqlite');
  const database = new DatabaseSync(file);
  // No schema_migrations table: every migration is pending here.
  database.exec(`CREATE TABLE library_lessons (id TEXT, title TEXT, content_json TEXT);
    CREATE TABLE lesson_drafts (id TEXT, topic TEXT, content_json TEXT);
    CREATE TABLE class_sessions (id TEXT, title TEXT, content_json TEXT)`);
  database.prepare("INSERT INTO library_lessons VALUES ('lesson', 'Урок', ?)").run(lesson(oldWords()));
  database.close();
  const before = fs.readFileSync(file);
  const output = execFileSync(process.execPath, [path.join(__dirname, '../scripts/move-gap-hints.js'), file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  assert.match(output, /Уроки библиотеки: заданий 1, записей 1 из 1/);
  assert.deepEqual(fs.readFileSync(file), before);
});
