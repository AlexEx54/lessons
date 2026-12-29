'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { splitStash } = require('../scripts/split-stash.js');

function fixture(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const { id: owner } = createUser({ email: 'split@test.local', displayName: 'Teacher', role: 'teacher', passwordHash: 'unused' }, db);
  for (const id of ['one', 'two']) {
    db.prepare("INSERT INTO classes (id, owner_id, name, invite_token, created_at) VALUES (?, ?, 'Class', ?, '2026-12-01')").run(id, owner, id);
  }
  let day = 0;
  const add = (id, classId, text, note = '') => db.prepare(`INSERT INTO class_stash (id, class_id, text, note, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(id, classId, text, note, `2026-12-1${day++}`);
  add('first', 'one', 'crucial - ключевой\ncough');
  add('second', 'one', 'crucial - важнейший\ncough - кашель\nwrap [ræp]  - заворачивать');
  add('word', 'one', 'necessary', 'необходимый');
  add('again', 'one', 'Necessary', 'необходимый');
  add('rule', 'one', 'Правило\nliked [t]');
  add('other', 'two', 'cough');
  const cards = () => db.prepare('SELECT class_id, text, note, created_at FROM class_stash ORDER BY class_id, created_at, seq').all().map(row => Object.values(row).join(' | '));
  return { db, cards };
}

test('lists become words, each once and with the day it first came', t => {
  const { db, cards } = fixture(t);
  const before = cards(), log = () => {};
  const total = { split: 2, repeated: 1, added: 3, completed: 1 };
  assert.deepEqual(splitStash({ database: db, keep: ['rule'], log }), total);
  assert.deepEqual(cards(), before, 'nothing is written without --apply');
  assert.deepEqual(splitStash({ database: db, keep: ['rule'], apply: true, log }), total);
  assert.deepEqual(cards(), [
    'one | crucial | ключевой | 2026-12-10',
    'one | cough | кашель | 2026-12-10',
    'one | wrap [ræp] | заворачивать | 2026-12-11',
    'one | necessary | необходимый | 2026-12-12',
    'one | Правило\nliked [t] |  | 2026-12-14',
    'two | cough |  | 2026-12-15',
  ]);
  assert.equal(splitStash({ database: db, keep: ['rule'], apply: true, log }).split, 0);
});
