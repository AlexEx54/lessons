'use strict';

// The steps of the home path the teacher has already made, by number:
// 1 — a lesson is taken or assigned, 2 — there is an own copy to adapt, 3 — a session is planned, 4 — a session was held.
// Cancelled sessions do not count; a session counts as held once its time came, as in the class history.
function donePathSteps(ownerId, database) {
  const sessions = `SELECT 1 FROM class_sessions s JOIN classes c ON c.id = s.class_id
    WHERE c.owner_id = :ownerId AND s.status = 'upcoming'`;
  const { copied, planned, held } = database.prepare(`SELECT
    EXISTS (SELECT 1 FROM teacher_lessons WHERE owner_id = :ownerId) AS copied,
    EXISTS (${sessions}) AS planned,
    EXISTS (${sessions} AND s.scheduled_at <= :now) AS held`).get({ ownerId, now: new Date().toISOString() });
  return [[1, copied || planned], [2, copied], [3, planned], [4, held]].filter(([, done]) => done).map(([step]) => step);
}

module.exports = { donePathSteps };
