#!/usr/bin/env node
'use strict';
// One-off update of the «Копилка» cards made before a list could be saved line by line: every line of a card becomes a
// card of its own, and a word saved several times stays once, in the lesson it first came from. Other translations of it and
// the cards students have already repeated are left as they are.
// Prints a report by default; --apply writes the cards. --keep=<id>,<id> leaves the named cards whole.
// A later run finds only the cards kept whole on purpose, so do not repeat --apply without looking at the report.
// Deploy the code with migration 052 first, take a copy of the database, then run as the user of the service:
// sudo -u teachplatform node scripts/split-stash.js /var/lib/teach_platform/app.sqlite --apply

const { DatabaseSync } = require('node:sqlite');
const { cardKey, isMultiline, splitLines, wordKey } = require('../assets/stash-rules.js');
const { immediateTransaction } = require('../lib/db.js');
const { mergeCards } = require('../lib/stash-store.js');

class DryRun extends Error {}

// «bank — банк» and «bank — берег»: joining them would lose one of the two.
const differ = (known, { note, picture }) => Boolean(known)
  && Boolean(known.note && note && wordKey(known.note) !== wordKey(note) || known.picture && picture && known.picture !== picture);

function splitStash({ database, apply = false, keep = [], log = console.log }) {
  const remove = database.prepare('DELETE FROM class_stash WHERE id = ?');
  const total = { split: 0, repeated: 0, added: 0, completed: 0 };

  function tidy(rows) {
    // The cards already in place. A word with another translation or picture is another card, so it goes to the next shelf.
    const shelves = [];
    const shelfFor = card => {
      const free = shelves.find(shelf => !differ(shelf.get(cardKey(card)), card));
      return free ?? shelves[shelves.push(new Map()) - 1];
    };
    for (const row of rows) {
      // What the students have already repeated stays with their progress.
      const untouched = keep.includes(row.id) || row.reviewed;
      const list = !untouched && isMultiline(row.text) && !row.picture;
      const shelf = shelfFor(row);
      if (!list && !shelf.has(cardKey(row))) { shelf.set(cardKey(row), row); continue; }
      if (untouched) continue;
      const { class_id, student_id, from_student, session_id, created_at } = row;
      const cards = list ? splitLines(row.text) : [row];
      remove.run(row.id);
      const counts = { added: 0, completed: 0, known: 0 };
      for (const card of cards) {
        const result = mergeCards([card], shelfFor(card), { class_id, student_id, from_student, session_id, created_at }, database);
        for (const name of Object.keys(counts)) counts[name] += result[name];
      }
      total[list ? 'split' : 'repeated']++;
      total.added += counts.added;
      total.completed += counts.completed;
      log(`${row.id} ${list ? `список из ${cards.length}` : 'повтор'}: новых ${counts.added}, дополнено ${counts.completed}, уже были ${counts.known}`);
      if (list) cards.forEach(({ text, note }) => log(`    ${text}${note ? ` → ${note}` : ''}`));
    }
  }

  try {
    immediateTransaction(database, () => {
      const rows = database.prepare(`SELECT k.*, EXISTS (SELECT 1 FROM stash_progress p WHERE p.card_id = k.id) AS reviewed
        FROM class_stash k ORDER BY created_at, seq`).all();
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
