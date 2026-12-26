'use strict';

// What the home page shows a teacher who already has classes: the nearest sessions, the homework
// waiting for a grade and the state of the ordered lesson.
const { canScheduleLessons } = require('../assets/tariff.js');
const { ageLabel } = require('./learner-profile.js');
const { orderKey } = require('./lesson-order-store.js');
const { markNotificationRead } = require('./notification-store.js');

// The nearest session and the three after it.
const MAX_SESSIONS = 4;
// A session stays on the page for its whole length and a little longer, in case it runs over.
const OVERRUN_MS = 15 * 60 * 1000;
const DEFAULT_MINUTES = 60;

function endsAt({ duration, scheduled_at: scheduledAt }) {
  const minutes = Number(duration.match(/(\d+)\s*мин/)?.[1] ?? DEFAULT_MINUTES);
  return Date.parse(scheduledAt) + minutes * 60 * 1000 + OVERRUN_MS;
}

// Of the sessions that have started, only the latest one is still going on.
function currentSessions(ownerId, database, now = Date.now()) {
  const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const rows = database.prepare(`
    SELECT s.id, s.title, s.level, s.duration, s.cover, s.scheduled_at, c.name AS class_name, c.is_group, c.invite_token
    FROM class_sessions s JOIN classes c ON c.id = s.class_id
    WHERE c.owner_id = ? AND s.status = 'upcoming' AND s.scheduled_at > ?
    ORDER BY s.scheduled_at, s.id
  `).all(ownerId, dayAgo).filter(row => endsAt(row) > now);
  const started = rows.filter(row => Date.parse(row.scheduled_at) <= now).length;
  return rows.slice(Math.max(0, started - 1));
}

function presentSession(row) {
  return {
    id: row.id,
    title: row.title,
    level: row.level,
    duration: row.duration,
    cover: row.cover,
    className: row.class_name,
    isGroup: Boolean(row.is_group),
    scheduledAt: row.scheduled_at,
    endsAt: new Date(endsAt(row)).toISOString(),
    path: `/sessions/${row.id}`,
    invitePath: `/join/${row.invite_token}`,
  };
}

const stageOf = (content, componentId) => content.stages
  .find(stage => stage.content?.some(component => component.id === componentId));

// The texts the students have handed in, the latest first. The session state keeps them by student;
// an individual class has one, named after the class.
function submittedHomework(ownerId, database) {
  const students = new Map(database.prepare(`
    SELECT st.id, st.name FROM class_students st JOIN classes c ON c.id = st.class_id WHERE c.owner_id = ?
  `).all(ownerId).map(row => [row.id, row.name]));
  const rows = database.prepare(`
    SELECT s.id, s.title, s.content_json, c.name AS class_name, c.is_group, l.state_json
    FROM class_live_state l JOIN class_sessions s ON s.id = l.session_id JOIN classes c ON c.id = s.class_id
    WHERE c.owner_id = ? AND s.status = 'upcoming' AND instr(l.state_json, '"status":"submitted"') > 0
  `).all(ownerId);
  return rows.flatMap(row => {
    const content = JSON.parse(row.content_json);
    return Object.entries(JSON.parse(row.state_json).personal ?? {}).flatMap(([studentId, { writings = {} }]) => (
      Object.entries(writings).flatMap(([componentId, writing]) => {
        const stage = writing.status === 'submitted' && stageOf(content, componentId);
        if (!stage) return [];
        const query = new URLSearchParams({ stage: stage.id, ...(row.is_group ? { student: studentId } : {}) });
        return [{
          student: row.is_group ? students.get(studentId) ?? 'Ученик' : row.class_name,
          className: row.is_group ? row.class_name : null,
          title: row.title,
          text: writing.text,
          submittedAt: writing.submittedAt,
          path: `/sessions/${row.id}?${query}`,
        }];
      })
    ));
  }).sort((a, b) => b.submittedAt - a.submittedAt);
}

// A ready lesson is news until the teacher opens it, which is when its notification becomes read.
function orderState(teacherId, database) {
  const ready = database.prepare(`
    SELECT t.id, t.title, t.level, t.age, t.cover FROM lesson_orders o
    JOIN teacher_lessons t ON t.id = o.teacher_lesson_id
    JOIN notifications n ON n.recipient_id = o.teacher_id AND n.subject_key = '${orderKey('')}' || o.id AND n.read_at IS NULL
    WHERE o.teacher_id = ? ORDER BY o.delivered_at DESC, o.id DESC LIMIT 1
  `).get(teacherId);
  const open = database.prepare(`
    SELECT level, age, wishes FROM lesson_orders WHERE teacher_id = ? AND delivered_at IS NULL ORDER BY id DESC
  `).all(teacherId);
  return {
    ready: ready ? { title: ready.title, level: ready.level, ageLabel: ageLabel(ready.age), cover: ready.cover, path: `/my-lessons/${ready.id}` } : null,
    inWork: open.length,
    latest: open.length ? { level: open[0].level, ageLabel: ageLabel(open[0].age), wishes: open[0].wishes } : null,
  };
}

// Opening the lesson, from anywhere, settles the news about it here and in the bell.
function markOrderedLessonOpened(teacherId, lessonId, database) {
  const orders = database.prepare('SELECT id FROM lesson_orders WHERE teacher_id = ? AND teacher_lesson_id = ?').all(teacherId, lessonId);
  for (const { id } of orders) markNotificationRead(teacherId, orderKey(id), database);
}

function homeDay(user, database) {
  const sessions = currentSessions(user.id, database);
  return {
    canSchedule: canScheduleLessons(user),
    sessions: sessions.slice(0, MAX_SESSIONS).map(presentSession),
    // The page counts today's sessions by the teacher's own clock, so it gets the time of every one.
    starts: sessions.map(session => session.scheduled_at),
    homework: submittedHomework(user.id, database),
    order: user.role === 'teacher' ? orderState(user.id, database) : null,
  };
}

module.exports = { homeDay, markOrderedLessonOpened };
