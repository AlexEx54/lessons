'use strict';
const crypto = require('node:crypto');
const { parseCookies, getAuthenticatedUser } = require('./auth.js');
const { findClassSession } = require('./class-store.js');
const rules = require('../assets/class-rules.js');
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
const cookieName = classId => `class_guest_${classId}`;
// A device's guest session lives as long as the invite link it came from is used: each access pushes the expiry back,
// so a student who comes weekly (or after a break) never loses the device's name or gets cut off mid-lesson.
const GUEST_TTL_MS = 90 * 24 * 3600 * 1000;
// Renewing at most once an hour spares a database write on every socket message.
const GUEST_RENEW_AFTER_MS = 3600 * 1000;
const guestCookie = (classId, secret) => `${cookieName(classId)}=${secret}; HttpOnly; SameSite=Lax; Path=/; `
  + `Max-Age=${GUEST_TTL_MS / 1000}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
const guestToken = (req, classId) => {
  const token = parseCookies(req.headers.cookie)[cookieName(classId)];
  return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
};
// A started session stays current for this long, so a late student still lands in the running lesson.
const CURRENT_SESSION_WINDOW_MS = 90 * 60 * 1000;
// Until the teacher can edit the roster, a cap keeps typos and pranks from filling it.
const MAX_GROUP_STUDENTS = 30;
const MAX_STUDENT_NAME = 40;
// How many students may be in one session at once; an individual class is a group of one.
const MAX_SESSION_STUDENTS = 8;
const studentLimit = access => access.isGroup ? MAX_SESSION_STUDENTS : 1;
// Homework and self-assessment are each student's own: `state.personal` keeps them by student, the rest of the state
// is shared by the session. An individual class keeps its one student's work under 'student'.
const PERSONAL = ['writings', 'selfAssessments'];
const personalKey = access => access.studentId ?? 'student';
function fail(message, statusCode = 400) { throw Object.assign(new Error(message), { statusCode }); }
// Runs on every socket message and for everyone who receives it, so it leaves out the lesson content.
function sessionOwner(id, db) {
  return db.prepare(`SELECT s.class_id, c.owner_id, c.is_group FROM class_sessions s JOIN classes c ON c.id = s.class_id
    WHERE s.id = ? AND s.status = 'upcoming'`).get(id);
}
// The device's guest session, with the student picked on it in a group class. Using it renews it.
function guestSession(req, classId, db) {
  const token = guestToken(req, classId);
  if (!token) return null;
  const now = Date.now();
  const guest = db.prepare(`SELECT g.token_hash, g.expires_at, st.id AS student_id, st.name AS student_name FROM class_guest_sessions g
    LEFT JOIN class_students st ON st.id = g.student_id WHERE g.token_hash = ? AND g.class_id = ? AND g.expires_at > ?`)
    .get(hash(token), classId, now);
  if (!guest) return null;
  if (guest.expires_at < now + GUEST_TTL_MS - GUEST_RENEW_AFTER_MS) {
    db.prepare('UPDATE class_guest_sessions SET expires_at = ? WHERE token_hash = ?').run(now + GUEST_TTL_MS, guest.token_hash);
  }
  const { expires_at, ...session } = guest;
  return session;
}
const classByToken = (token, db) => db.prepare('SELECT id, name, is_group FROM classes WHERE invite_token = ?').get(token) ?? fail('Класс не найден.', 404);
const presentStudent = guest => guest?.student_id ? { id: guest.student_id, name: guest.student_name } : null;
// The class home offers the latest session started within the window, otherwise the nearest upcoming one.
function currentSessionId(classId, db, now = Date.now()) {
  const at = time => new Date(time).toISOString();
  const find = (condition, order, ...params) => db.prepare(`SELECT id FROM class_sessions
    WHERE class_id = ? AND status = 'upcoming' AND ${condition} ORDER BY scheduled_at ${order} LIMIT 1`).get(classId, ...params);
  return (find('scheduled_at > ? AND scheduled_at <= ?', 'DESC', at(now - CURRENT_SESSION_WINDOW_MS), at(now))
    ?? find('scheduled_at > ?', 'ASC', at(now)))?.id ?? null;
}
// The class home lists every non-cancelled session. The rows carry no lesson content, so the whole history stays small.
// A group also gets its roster and the student picked on this device, so the home can ask «Кто вы?».
function classOverview(req, token, db) {
  const row = classByToken(token, db);
  const now = Date.now(), currentId = currentSessionId(row.id, db, now);
  const sessions = db.prepare(`SELECT id, title, level, duration, cover, scheduled_at FROM class_sessions
    WHERE class_id = ? AND status = 'upcoming' ORDER BY scheduled_at, id`).all(row.id)
    .map(({ scheduled_at, ...session }) => ({ ...session, scheduledAt: scheduled_at, path: `/sessions/${session.id}/student` }));
  const started = session => Date.parse(session.scheduledAt) <= now;
  const group = row.is_group ? {
    students: db.prepare('SELECT id, name FROM class_students WHERE class_id = ? ORDER BY name').all(row.id),
    me: presentStudent(guestSession(req, row.id, db)),
  } : {};
  return {
    classId: row.id,
    className: row.name,
    isGroup: Boolean(row.is_group),
    ...group,
    current: sessions.find(session => session.id === currentId) ?? null,
    upcoming: sessions.filter(session => !started(session)),
    past: sessions.filter(started).reverse(),
  };
}
// Without `sessionId` the student lands on the class home, which offers the current session and the list.
// A group student who has not picked a name yet lands there too and enters the session after picking.
function joinClass(req, token, db, sessionId) {
  const row = classByToken(token, db);
  if (sessionId && !db.prepare("SELECT 1 FROM class_sessions WHERE id = ? AND class_id = ? AND status = 'upcoming'").get(sessionId, row.id)) fail('Занятие не найдено.', 404);
  const guest = guestSession(req, row.id, db);
  const joined = { sessionId: sessionId && (!row.is_group || guest?.student_id) ? sessionId : null };
  // The renewed session gets its cookie back with a fresh lifetime, or the browser would drop it on the old date.
  if (guest) return { ...joined, cookie: guestCookie(row.id, guestToken(req, row.id)) };
  const secret = crypto.randomBytes(32).toString('hex');
  db.prepare('DELETE FROM class_guest_sessions WHERE expires_at <= ?').run(Date.now());
  db.prepare('INSERT INTO class_guest_sessions (token_hash, class_id, expires_at) VALUES (?, ?, ?)').run(hash(secret), row.id, Date.now() + GUEST_TTL_MS);
  return { ...joined, cookie: guestCookie(row.id, secret) };
}
// The device picks an existing name or adds a new one; names differ within the class regardless of case.
function pickStudent(req, token, input, db) {
  const row = classByToken(token, db);
  if (!row.is_group) fail('Это индивидуальный класс.');
  const guest = guestSession(req, row.id, db);
  if (!guest) fail('Обновите страницу класса.', 403);
  db.exec('BEGIN IMMEDIATE');
  try {
    const students = db.prepare('SELECT id, name FROM class_students WHERE class_id = ?').all(row.id);
    let student;
    if (typeof input?.studentId === 'string') {
      student = students.find(item => item.id === input.studentId) ?? fail('Такого ученика нет в классе. Обновите страницу.', 404);
    } else {
      const name = typeof input?.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
      if (!name || name.length > MAX_STUDENT_NAME) fail(`Введите имя (до ${MAX_STUDENT_NAME} символов).`);
      const key = name.toLocaleLowerCase('ru');
      if (students.some(item => item.name.toLocaleLowerCase('ru') === key)) fail('Такое имя уже есть — выберите его в списке или добавьте фамилию.', 409);
      if (students.length >= MAX_GROUP_STUDENTS) fail('В классе уже слишком много имён — выберите своё в списке.', 409);
      student = { id: crypto.randomUUID(), name };
      db.prepare('INSERT INTO class_students (id, class_id, name, created_at) VALUES (?, ?, ?, ?)').run(student.id, row.id, name, new Date().toISOString());
    }
    db.prepare('UPDATE class_guest_sessions SET student_id = ? WHERE token_hash = ?').run(student.id, guest.token_hash);
    db.exec('COMMIT');
    return { me: student };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
// `row` is a class or its session: { class_id, owner_id, is_group }. Without a role the teacher goes first.
function classAccess(req, row, db, role) {
  const common = { classId: row.class_id, ownerId: row.owner_id, isGroup: Boolean(row.is_group) };
  if (role !== 'student') {
    const user = getAuthenticatedUser(req, db);
    if (user?.id === row.owner_id) return { ...common, role: 'teacher', identity: user.id };
  }
  if (role === 'teacher') return null;
  const guest = guestSession(req, row.class_id, db);
  if (!guest) return null;
  const access = { ...common, role: 'student', identity: guest.token_hash };
  if (!row.is_group) return access;
  // A group student is the picked name rather than the device, so a second device of the same student is the same participant.
  return guest.student_id ? { ...access, identity: guest.student_id, studentId: guest.student_id, name: guest.student_name } : null;
}
function authorizeClass(req, id, db, role) {
  const row = db.prepare('SELECT id AS class_id, owner_id, is_group FROM classes WHERE id = ?').get(id);
  return row ? classAccess(req, row, db, role) : null;
}
// The board of a lesson has the lesson's id.
function authorizeSession(req, id, db, role) {
  const row = sessionOwner(id, db);
  const access = row && classAccess(req, row, db, role);
  return access ? { ...access, sessionId: id, boardId: id } : null;
}
function saveState(id, state, db) {
  db.prepare('INSERT INTO class_live_state VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET state_json = excluded.state_json').run(id, JSON.stringify(state));
}
function readState(id, db) {
  const row = db.prepare("SELECT content_json FROM class_sessions WHERE id = ? AND status = 'upcoming'").get(id);
  if (!row) fail('Класс недоступен.', 404);
  const saved = db.prepare('SELECT state_json FROM class_live_state WHERE session_id = ?').get(id);
  const content = JSON.parse(row.content_json);
  const state = saved ? JSON.parse(saved.state_json) : rules.initialState(content);
  if (rules.addLayouts(content, state, () => crypto.randomUUID())) saveState(id, state, db);
  return state;
}
// What a participant sees of the state: their own work in its usual place, or, for the teacher of a group, everyone's.
function stateView(state, access) {
  const { _layouts, personal = {}, ...shared } = state;
  return access.role === 'teacher' && access.isGroup ? { ...shared, personal } : { ...shared, ...personal[personalKey(access)] };
}
function sessionPayload(access, db) {
  const lesson = findClassSession(access.sessionId, access.ownerId, db);
  const state = readState(access.sessionId, db);
  // The teacher of a group sees the students' work by name.
  const roster = access.role === 'teacher' && access.isGroup ? { students: db.prepare(`SELECT st.id, st.name FROM class_students st
    JOIN class_sessions s ON s.class_id = st.class_id WHERE s.id = ?`).all(access.sessionId)
    .sort((a, b) => a.name.localeCompare(b.name, 'ru')).map(row => ({ ...row })) } : {};
  // `serverTime` lets a page count time on the server's clock, as the stopwatch of the anagrams does.
  return { serverTime: Date.now(), pointerComponentIds: rules.pointerComponentIds(lesson.content, state), role: access.role, classId: access.classId, isGroup: access.isGroup, ...roster,
    state: stateView(state, access), availableStageIds: rules.availableStageIds(lesson.content),
    // The student returns from a session to the class home, which lists the other sessions.
    ...(access.role === 'student' ? { classPath: lesson.classInvitePath } : {}), lesson: {
    id: lesson.id,
    content: access.role === 'student' ? rules.studentContent(lesson.content, state) : rules.teacherContent(lesson.content, state),
  } };
}
// The cover is shown on the class home, so the student may read it alongside the lesson media.
function guestCanReadAsset(access, name, db) {
  const assetPath = `/api/sessions/${access.sessionId}/assets/${name}`;
  if (findClassSession(access.sessionId, access.ownerId, db).cover === assetPath) return true;
  const { lesson } = sessionPayload(access, db);
  function contains(value) {
    if (typeof value === 'string') return value === assetPath;
    if (Array.isArray(value)) return value.some(contains);
    return value && typeof value === 'object' ? Object.values(value).some(contains) : false;
  }
  return contains(lesson.content);
}
// The rules see one student's work in its usual place, as in an individual class; the result is split back.
// The teacher of a group names the student whose work they grade; resetting a stage clears everyone's.
// An action carries the server's clock as `at`; the client's own value is never trusted.
function applyAction(access, clientAction, db) {
  const action = clientAction && typeof clientAction === 'object' && !Array.isArray(clientAction)
    ? { ...clientAction, at: Date.now() } : clientAction;
  const state = readState(access.sessionId, db);
  const lesson = findClassSession(access.sessionId, access.ownerId, db);
  let { personal = {}, ...shared } = state;
  const key = access.role === 'teacher' && access.isGroup
    ? (Object.hasOwn(personal, action?.studentId) ? action.studentId : null) : personalKey(access);
  const keys = action?.type === 'reset-stage' && Object.keys(personal).length ? Object.keys(personal) : [key];
  let changed = false;
  for (const student of keys) {
    const view = { ...shared, ...(student && personal[student]) };
    if (!rules.applyAction(lesson.content, view, access.role, action)) continue;
    changed = true;
    const own = {};
    for (const name of PERSONAL) if (name in view) { own[name] = view[name]; delete view[name]; }
    if (Object.keys(own).length) {
      if (!student) fail('Выберите ученика.', 403);
      personal = { ...personal, [student]: own };
    }
    shared = view;
  }
  const next = Object.keys(personal).length ? { ...shared, personal } : shared;
  if (changed) saveState(access.sessionId, next, db);
  return next;
}
module.exports = { MAX_SESSION_STUDENTS, studentLimit, stateView, joinClass, classOverview, pickStudent, authorizeClass, authorizeSession, readState, sessionPayload, applyAction, guestCanReadAsset };
