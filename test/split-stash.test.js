'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { splitStash } = require('../scripts/split-stash.js');

function fixture(t, { empty = false } = {}) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const { id: owner } = createUser({ email: 'split@test.local', displayName: 'Teacher', role: 'teacher', passwordHash: 'unused' }, db);
  for (const id of ['one', 'two']) {
    db.prepare("INSERT INTO classes (id, owner_id, name, invite_token, created_at) VALUES (?, ?, 'Class', ?, '2026-12-01')").run(id, owner, id);
  }
  let day = 0;
  const add = (id, classId, text, note = '') => db.prepare(`INSERT INTO class_stash (id, class_id, text, note, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(id, classId, text, note, `2026-12-1${day++}`);
  const cards = () => db.prepare('SELECT class_id, text, note, created_at FROM class_stash ORDER BY class_id, created_at, seq').all().map(row => Object.values(row).join(' | '));
  if (empty) return { db, add, cards };
  add('first', 'one', 'crucial - ключевой\ncough');
  add('second', 'one', 'crucial - важнейший\ncough - кашель\nwrap [ræp]  - заворачивать');
  add('word', 'one', 'necessary', 'необходимый');
  add('again', 'one', 'Necessary', 'необходимый');
  add('rule', 'one', 'Правило\nliked [t]');
  add('other', 'two', 'cough');
  return { db, add, cards };
}

test('lists become words, each once and with the day it first came', t => {
  const { db, cards } = fixture(t);
  const before = cards(), log = () => {};
  const total = { split: 2, repeated: 1, added: 4, completed: 1 };
  assert.deepEqual(splitStash({ database: db, keep: ['rule'], log }), total);
  assert.deepEqual(cards(), before, 'nothing is written without --apply');
  assert.deepEqual(splitStash({ database: db, keep: ['rule'], apply: true, log }), total);
  assert.deepEqual(cards(), [
    'one | crucial | ключевой | 2026-12-10',
    'one | cough | кашель | 2026-12-10',
    'one | crucial | важнейший | 2026-12-11',
    'one | wrap [ræp] | заворачивать | 2026-12-11',
    'one | necessary | необходимый | 2026-12-12',
    'one | Правило\nliked [t] |  | 2026-12-14',
    'two | cough |  | 2026-12-15',
  ]);
  assert.equal(splitStash({ database: db, keep: ['rule'], apply: true, log }).split, 0);
});

test('another translation, a kept card and a repeated one are never lost', t => {
  const { db, add, cards } = fixture(t, { empty: true });
  add('bank', 'one', 'bank', 'банк');
  add('shore', 'one', 'Bank', 'берег');
  add('list', 'one', 'bank - берег\nbank - скамья');
  add('kept', 'one', 'bank', 'банк');
  add('learned', 'one', 'bank', 'банк');
  db.prepare("INSERT INTO stash_progress (card_id, student_id, step, mistakes, reviewed_on, due_on) VALUES ('learned', NULL, 2, 0, '2026-12-20', '2026-12-27')").run();
  splitStash({ database: db, keep: ['kept'], apply: true, log() {} });
  assert.deepEqual(cards(), [
    'one | bank | банк | 2026-12-10',
    'one | Bank | берег | 2026-12-11',
    'one | bank | скамья | 2026-12-12',
    'one | bank | банк | 2026-12-13',
    'one | bank | банк | 2026-12-14',
  ]);
  assert.equal(db.prepare('SELECT step FROM stash_progress').get().step, 2);
});
