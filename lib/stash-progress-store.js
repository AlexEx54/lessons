'use strict';

// How the students of a class remember the cards of its «Копилка». In an individual class the student has no id, so
// their rows keep `student_id` empty.
const Rules = require('../assets/stash-rules.js');

const PROGRESS = `SELECT p.* FROM stash_progress p JOIN class_stash k ON k.id = p.card_id WHERE k.class_id = ?`;
const byCard = rows => new Map(rows.map(row => [row.card_id, row]));
const present = (row, createdAt) => row ? { step: row.step, dueOn: row.due_on } : Rules.firstProgress(createdAt);

// Everything known about the class: `of(card, studentId)` is one student's progress on a card, `mistakes(card)` counts
// the ones of all students, `learner(cards, studentId)` sums one student up.
function readProgress(classId, db) {
  const rows = db.prepare(PROGRESS).all(classId);
  const students = new Map([...Map.groupBy(rows, row => row.student_id)].map(([id, own]) => [id, byCard(own)]));
  const mistakes = new Map();
  for (const row of rows) mistakes.set(row.card_id, (mistakes.get(row.card_id) ?? 0) + row.mistakes);
  const find = (card, studentId) => students.get(studentId)?.get(card.id);
  const of = (card, studentId) => present(find(card, studentId), card.created_at);

  function lastReview(cards, studentId) {
    const asked = cards.map(card => find(card, studentId)).filter(Boolean);
    const day = asked.map(row => row.reviewed_on).sort().at(-1);
    if (!day) return null;
    const last = asked.filter(row => row.reviewed_on === day);
    // A forgotten word starts over, a remembered one never stays at the first step.
    return { day, words: last.length, forgotten: last.filter(row => row.step === 0).length };
  }
  function learner(cards, studentId) {
    const states = cards.map(card => Rules.stateOf({ ...card, progress: of(card, studentId) }));
    const count = state => states.filter(item => item === state).length;
    return { learning: count('learning'), learned: count('learned'), lastReview: lastReview(cards, studentId) };
  }
  return { of, learner, mistakes: card => mistakes.get(card.id) ?? 0 };
}

function saveAnswer(cardId, studentId, { step, dueOn }, remembered, day, db) {
  db.prepare(`INSERT INTO stash_progress (card_id, student_id, step, mistakes, reviewed_on, due_on)
    VALUES (:cardId, :studentId, :step, :mistakes, :day, :dueOn)
    ON CONFLICT (card_id, IFNULL(student_id, '')) DO UPDATE SET step = excluded.step, mistakes = mistakes + excluded.mistakes,
      reviewed_on = excluded.reviewed_on, due_on = excluded.due_on`)
    .run({ cardId, studentId, step, mistakes: remembered ? 0 : 1, day, dueOn });
}

module.exports = { readProgress, saveAnswer };
