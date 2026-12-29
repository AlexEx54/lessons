#!/usr/bin/env node
'use strict';
// One-off update of the «Копилка» cards made before a list could be saved line by line: every line of a card becomes a
// card of its own, and a word saved several times stays once, in the lesson it first came from.
// Prints a report by default; --apply writes the cards. --keep=<id>,<id> leaves the named cards whole.
// A later run finds only the cards kept whole on purpose, so do not repeat --apply without looking at the report.
// Deploy the code with migration 052 first, take a copy of the database, then run as the user of the service:
// sudo -u teachplatform node scripts/split-stash.js /var/lib/teach_platform/app.sqlite --apply

const { DatabaseSync } = require('node:sqlite');
const { cardKey, isMultiline, splitLines } = require('../assets/stash-rules.js');
const { immediateTransaction } = require('../lib/db.js');
const { mergeCards } = require('../lib/stash-store.js');

class DryRun extends Error {}

function splitStash({ database, apply = false, keep = [], log = console.log }) {
  const remove = database.prepare('DELETE FROM class_stash WHERE id = ?');
  const total = { split: 0, repeated: 0, added: 0, completed: 0 };

  function tidy(rows) {
    const known = new Map();
    for (const row of rows) {
      const list = isMultiline(row.text) && !row.picture && !keep.includes(row.id);
      if (!list && !known.has(cardKey(row))) { known.set(cardKey(row), row); continue; }
      const { class_id, student_id, from_student, session_id, created_at } = row;
      const cards = list ? splitLines(row.text) : [row];
      remove.run(row.id);
      const { added, completed, known: repeated } = mergeCards(cards, known, { class_id, student_id, from_student, session_id, created_at }, database);
      total[list ? 'split' : 'repeated']++;
      total.added += added;
      total.completed += completed;
      log(`${row.id} ${list ? `список из ${cards.length}` : 'повтор'}: новых ${added}, дополнено ${completed}, уже были ${repeated}`);
      if (list) cards.forEach(({ text, note }) => log(`    ${text}${note ? ` → ${note}` : ''}`));
    }
  }

  try {
    immediateTransaction(database, () => {
      const rows = database.prepare('SELECT * FROM class_stash ORDER BY created_at, seq').all();
      for (const [owner, cards] of Map.groupBy(rows, row => `${row.class_id} ${row.student_id ?? ''}`)) {
        log(`Класс ${owner}`);
        tidy(cards);
      }
      if (!apply) throw new DryRun();
    });
  } catch (error) { if (!(error instanceof DryRun)) throw error; }
  log(`${apply ? 'Записано' : 'Проверка, ничего не записано'}: списков ${total.split}, повторов ${total.repeated}, новых карточек ${total.added}, дополнено ${total.completed}.`);
  return total;
}

if (require.main === module) {
  const [file, ...flags] = process.argv.slice(2);
  if (!file || file.startsWith('--')) { console.error('Usage: node scripts/split-stash.js <database> [--apply] [--keep=<id>,<id>]'); process.exit(1); }
  // openDatabase would migrate a database whose service has not been deployed yet.
  const database = new DatabaseSync(file, { timeout: 5000 });
  const keep = flags.find(flag => flag.startsWith('--keep='))?.slice('--keep='.length).split(',') ?? [];
  try { splitStash({ database, apply: flags.includes('--apply'), keep }); } finally { database.close(); }
}

module.exports = { splitStash };
