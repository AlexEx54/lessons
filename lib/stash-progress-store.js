'use strict';

// How the students of a class remember the cards of its «Копилка». In an individual class the student has no id, so
// their rows keep `student_id` empty. A new word has no row: its first day depends on the student's calendar, which
// only their device knows (see StashApi).
const { STEPS } = require('../assets/stash-rules.js');

const PROGRESS = 'SELECT p.* FROM class_stash k JOIN stash_progress p ON p.card_id = k.id WHERE k.class_id = ?';
// Written the way the unique index has it.
const OF_STUDENT = "IFNULL(p.student_id, '') = IFNULL(?, '')";

const present = row => row ? { step: row.step, dueOn: row.due_on } : null;

function readCardProgress(cardId, studentId, db) {
  return present(db.prepare(`SELECT * FROM stash_progress p WHERE p.card_id = ? AND ${OF_STUDENT}`).get(cardId, studentId));
}

// `of(card)` is the progress of one student on a card.
function readStudentProgress(classId, studentId, db) {
  const rows = new Map(db.prepare(`${PROGRESS} AND ${OF_STUDENT}`).all(classId, studentId).map(row => [row.card_id, row]));
  return { of: card => present(rows.get(card.id)) };
}

function lastReview(rows) {
  if (!rows.length) return null;
  const day = rows.reduce((latest, row) => row.reviewed_on > latest ? row.reviewed_on : latest, '');
  const last = rows.filter(row => row.reviewed_on === day);
  // A forgotten word starts over, a remembered one never stays at the first step.
  return { day, words: last.length, forgotten: last.filter(row => row.step === 0).length };
}

// Everything known about the class, for the teacher: `of(card)` is the progress of the only student of an individual class,
// `mistakes(card)` counts the ones of all students, `learner(words, studentId)` sums one student up over the words
// they are asked.
function readClassProgress(classId, db) {
  const rows = db.prepare(PROGRESS).all(classId);
  const students = new Map(), mistakes = new Map();
  for (const row of rows) {
    if (!students.has(row.student_id)) students.set(row.student_id, new Map());
    students.get(row.student_id).set(row.card_id, row);
    mistakes.set(row.card_id, (mistakes.get(row.card_id) ?? 0) + row.mistakes);
  }
  function learner(words, studentId) {
    const own = students.get(studentId) ?? new Map();
    const learned = words.filter(({ id }) => own.get(id)?.step >= STEPS.length).length;
    return { learning: words.length - learned, learned, lastReview: lastReview([...own.values()]) };
  }
  return { of: card => present(students.get(null)?.get(card.id)), mistakes: card => mistakes.get(card.id) ?? 0, learner };
}

function saveAnswer(cardId, studentId, { step, dueOn }, remembered, day, db) {
  db.prepare(`INSERT INTO stash_progress (card_id, student_id, step, mistakes, reviewed_on, due_on)
    VALUES (:cardId, :studentId, :step, :mistakes, :day, :dueOn)
    ON CONFLICT (card_id, IFNULL(student_id, '')) DO UPDATE SET step = excluded.step, mistakes = mistakes + excluded.mistakes,
      reviewed_on = excluded.reviewed_on, due_on = excluded.due_on`)
    .run({ cardId, studentId, step, mistakes: remembered ? 0 : 1, day, dueOn });
}

const forgetCard = (cardId, db) => db.prepare('DELETE FROM stash_progress WHERE card_id = ?').run(cardId);

module.exports = { readCardProgress, readStudentProgress, readClassProgress, saveAnswer, forgetCard };
