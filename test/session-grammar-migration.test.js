'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { applyMigrations } = require('../lib/db.js');
const { addLibraryLesson } = require('./helpers/library.js');
const { migratedBefore } = require('./helpers/migrations.js');

test('sessions made before they kept a grammar point get it from their library lesson', t => {
  const db = migratedBefore(t, '043');
  addLibraryLesson(db, { stages: [] });
  db.prepare("UPDATE library_lessons SET grammar_point = 'to-be'").run();
  db.exec('PRAGMA foreign_keys = OFF'); // The class of the sessions does not matter here.
  const insert = db.prepare(`INSERT INTO class_sessions (id, class_id, request_key, request_json, library_lesson_id, library_revision, title, level,
    duration, cover, content_json, scheduled_at, time_zone, created_at)
    VALUES (?, 'club', ?, '{}', ?, 1, 'Lesson', 'A1', '50 мин', '', '{}', '2026-11-01', 'UTC', '2026-10-01')`);
  insert.run('from the library', 'key-1', 'superhero');
  insert.run('lesson is gone', 'key-2', null);
  applyMigrations(db);
  assert.deepEqual(db.prepare('SELECT id, grammar_point FROM class_sessions ORDER BY id').all().map(row => ({ ...row })), [
    { id: 'from the library', grammar_point: 'to-be' }, { id: 'lesson is gone', grammar_point: null },
  ]);
});
