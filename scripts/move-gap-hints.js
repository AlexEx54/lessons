#!/usr/bin/env node
'use strict';
// One-off update of the «Type the English words» exercises made before a gap had its own hint: the
// Russian hint moves from the text (`1. I take an **зонт** [[extra-1]]`) to the gap, which shows it
// under the field. Gap ids and answers stay, so the answers saved in class sessions stay too.
// Prints a report by default; --apply writes the lessons. A later run finds nothing left to move.
// Deploy the code that knows `hint` first, then stop the service and run as its user:
// sudo -u teachplatform node scripts/move-gap-hints.js /var/lib/teach_platform/app.sqlite --apply

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { normalizeGapFill } = require('../assets/components/gap-fill.js');
const { immediateTransaction, openDatabase } = require('../lib/db.js');

const TABLES = [
  { table: 'library_lessons', title: 'title', label: 'Уроки библиотеки' },
  { table: 'lesson_drafts', title: 'topic', label: 'Черновики' },
  { table: 'class_sessions', title: 'title', label: 'Занятия' },
];
const OLD_INSTRUCTION = 'Type the English word or phrase next to each Russian hint.';
const NEW_INSTRUCTION = 'Type the English word or phrase for each Russian hint.';
// Number, the sentence, the Russian hint in bold, the gap.
const OLD_LINE = /^(\d+)\. ([^*[\]]+) \*\*([^*[\]]*[а-яё][^*[\]]*)\*\* \[\[([a-z0-9-]+)\]\]$/i;

// The exercise with the hints moved to the gaps, or null if its text is not in the old format.
function moveHints(exercise) {
  const lines = exercise.text.split('\n').map(line => line.match(OLD_LINE));
  if (lines.some(line => !line)) return null;
  const hints = new Map(lines.map(([, , , hint, id]) => [id, hint]));
  const moved = {
    ...exercise,
    instruction: exercise.instruction === OLD_INSTRUCTION ? NEW_INSTRUCTION : exercise.instruction,
    text: lines.map(([, number, sentence, , id]) => `**${number}.** ${sentence} [[${id}]]`).join('\n'),
    gaps: exercise.gaps.map(gap => ({ ...gap, hint: hints.get(gap.id) })),
  };
  normalizeGapFill(moved);
  return moved;
}

// A copy of the lesson with every old exercise updated, wherever it is nested.
function updateContent(value, result) {
  if (Array.isArray(value)) return value.map(item => updateContent(item, result));
  if (!value || typeof value !== 'object') return value;
  if (value.type === 'gapFill') {
    const moved = moveHints(value);
    if (moved) result.moved += 1;
    else if (value.instruction === OLD_INSTRUCTION) result.unknown.push(value.id);
    return moved ?? value;
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, updateContent(item, result)]));
}

function moveGapHints({ database, apply = false, log = console.log }) {
  const work = () => TABLES.map(({ table, title, label }) => {
    const update = database.prepare(`UPDATE ${table} SET content_json = ? WHERE id = ?`);
    const total = { table, exercises: 0, lessons: 0, unknown: 0 };
    const rows = database.prepare(`SELECT id, ${title} AS title, content_json FROM ${table} WHERE content_json IS NOT NULL`).all();
    for (const row of rows) {
      const result = { moved: 0, unknown: [] };
      const content = updateContent(JSON.parse(row.content_json), result);
      for (const id of result.unknown) log(`Незнакомый формат, не меняется: ${table} ${row.id} «${row.title}», задание ${id}`);
      total.unknown += result.unknown.length;
      if (!result.moved) continue;
      total.exercises += result.moved;
      total.lessons += 1;
      if (apply) update.run(JSON.stringify(content), row.id);
    }
    log(`${label}: заданий ${total.exercises}, записей ${total.lessons} из ${rows.length}.`);
    return total;
  });
  const totals = apply ? immediateTransaction(database, work) : work();
  log(apply ? 'Подсказки перенесены.' : 'Это пробный прогон, ничего не изменено. Для переноса добавьте --apply.');
  return totals;
}

function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const [databasePath, ...rest] = args.filter(arg => arg !== '--apply');
  if (!databasePath || rest.length) throw new Error('Использование: node scripts/move-gap-hints.js <app.sqlite> [--apply]');
  if (!fs.existsSync(databasePath)) throw new Error(`Нет базы ${databasePath}.`);
  // openDatabase applies pending migrations, so the report opens the file read-only instead.
  const file = path.resolve(databasePath);
  const database = apply ? openDatabase(file) : new DatabaseSync(file, { readOnly: true });
  try { moveGapHints({ database, apply }); } finally { database.close(); }
}

if (require.main === module) {
  try { main(); } catch (error) { console.error(`Ошибка: ${error.message}`); process.exitCode = 1; }
}

module.exports = { moveGapHints };
