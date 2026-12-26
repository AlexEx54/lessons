'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createSession } = require('../lib/session-store.js');
const { createClassSession } = require('../lib/class-store.js');
const { takeLibraryLesson } = require('../lib/teacher-lesson-store.js');
const { addLibraryLesson } = require('./helpers/library.js');
const { startServer } = require('./helpers/server.js');

test('teachers without a class see the trail with a start tailored to their subscription', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'home-trail-'));
  const databasePath = path.join(directory, 'app.sqlite');
  const db = openDatabase(databasePath);
  t.after(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const base = await startServer(t, path.join(directory, 'drafts'), databasePath);
  const account = (name, role = 'teacher') => createUser({
    email: `${name}@example.com`, displayName: 'Анна<3 Петрова', role, passwordHash: 'unused',
  }, db);
  async function home(user, address = '/app') {
    const headers = { Cookie: `teach_session=${createSession(user.id, db).token}` };
    const response = await fetch(base + address, { headers });
    assert.equal(response.status, 200);
    const html = await response.text();
    // Either the trail with its one button or the page of the day.
    assert.equal(html.match(/id="create-class-button"|id="day"/g)?.length, 1);
    assert.match(html, /id="lesson-track"/);
    return html;
  }

  const teacher = account('teacher');
  const other = account('other');
  const first = await home(teacher);
  assert.match(first, /Добро пожаловать<\/span>, Анна&lt;3!/);
  assert.match(first, /<em>14 дней<\/em> в подарок/);
  assert.match(first, /start--trial/);
  assert.doesNotMatch(first, /subscription-offer/);
  assert.match(first, /href="\/library.html\?view=program"/);
  assert.match(first, /id="lesson-order"/);
  assert.doesNotMatch(first, /{{|Открыть пример урока/);
  const admin = await home(account('admin', 'admin'));
  assert.match(admin, /id="day"/);
  assert.doesNotMatch(admin, /{{|home-trail|в подарок|id="lesson-order"/);

  const content = { meta: { title: 'Heroes' }, stages: [{ id: 'intro', content: [] }] };
  addLibraryLesson(db, content, 'draft');
  db.prepare("UPDATE library_lessons SET is_published = 0, badge = 'new' WHERE id = 'draft'").run();
  addLibraryLesson(db, content);
  db.prepare("UPDATE users SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-13 days') WHERE id = ?").run(teacher.id);
  const last = await home(teacher, '/dashboard.html');
  assert.match(last, /Ещё <em>1 день<\/em> бесплатно/);
  assert.match(last, /href="\/library\/superhero">Открыть пример урока/);
  takeLibraryLesson('superhero', teacher.id, db);
  assert.match(await home(teacher), /class="route" href="\/my-lessons">Мои материалы/);
  assert.match(await home(other), /Открыть пример урока/);

  createClassSession({
    className: 'Test', level: 'A1', age: '9-11', lessonId: 'superhero', expectedRevision: 1,
    requestKey: crypto.randomUUID(), scheduledAt: '2099-01-01T10:00:00.000Z', timeZone: 'Europe/Moscow',
  }, teacher.id, db);
  const day = await home(teacher);
  assert.match(day, /id="day"/);
  assert.match(day, /<span id="welcome-greeting">Добрый день<\/span>, Анна&lt;3!/);
  assert.match(day, /id="lesson-order"/);
  assert.doesNotMatch(day, /{{|home-trail|в подарок|class="offer"/);

  db.prepare("UPDATE users SET created_at = datetime('now', '-21 days')").run();
  const over = await home(teacher);
  assert.match(over, /Пробный период закончился[^]*Оформить подписку[^]*от 550\u00a0₽\/мес[^]*id="day"/);
  assert.doesNotMatch(over, /{{|home-trail/);
  const expired = await home(other);
  assert.match(expired, /start--expired/);
  assert.match(expired, /Пробный период завершён/);
  assert.match(expired, /href="\/settings\?tab=subscription">Оформить подписку/);
  assert.match(expired, /от 550\u00a0₽\/мес<\/strong> при оплате за год/);
  assert.match(expired, /data-scheduling-locked="true"/);
  assert.match(expired, /id="class-paywall-title">Пробный период завершился/);
  assert.match(expired, /Открыть пример урока/);
  assert.match(expired, /id="lesson-order"/);
  assert.doesNotMatch(expired, /{{|в подарок|без привязки карты/);

  db.prepare("UPDATE users SET subscription_ends_at = datetime('now', '+30 days') WHERE id = ?").run(other.id);
  const active = await home(other, '/dashboard.html');
  assert.match(active, /start--active/);
  assert.match(active, /Подписка активна/);
  assert.match(active, /data-scheduling-locked="false"/);
  assert.doesNotMatch(active, /{{|subscription-offer|в подарок|без привязки карты/);

  db.prepare("UPDATE users SET subscription_ends_at = datetime('now', '-1 day') WHERE id = ?").run(other.id);
  const lapsed = await home(other);
  assert.match(lapsed, /start-tag">Подписка завершилась/);
  assert.match(lapsed, /id="class-paywall-title">Подписка завершилась/);
  assert.doesNotMatch(lapsed, /Пробный период завершился|Оформить подписку/);
  assert.match(lapsed, /href="\/settings\?tab=subscription">Продлить подписку/);
  assert.match(lapsed, /data-scheduling-locked="true"/);
});
