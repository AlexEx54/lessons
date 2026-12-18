'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { getUserTariff } = require('../assets/tariff.js');
const { openDatabase } = require('../lib/db.js');
const { createSession, findUserBySessionToken } = require('../lib/session-store.js');
const { createUser } = require('../lib/user-store.js');

const DAY_MS = 24 * 60 * 60 * 1000;

function isoOffset(ms) {
  return new Date(Date.now() + ms).toISOString();
}

test('new teacher starts a 14-day trial and keeps trial status until the last day expires', () => {
  const createdAt = isoOffset(-60 * 1000);
  const fresh = getUserTariff({ role: 'teacher', created_at: createdAt });
  assert.equal(fresh.status, 'trial');
  assert.equal(fresh.daysLeft, 14);
  assert.equal(Date.parse(fresh.trialEndsAt) - Date.parse(createdAt), 14 * DAY_MS);

  const lastDay = getUserTariff({ role: 'teacher', created_at: isoOffset(-(14 * DAY_MS - 60 * 60 * 1000)) });
  assert.equal(lastDay.status, 'trial');
  assert.equal(lastDay.daysLeft, 1);
});

test('teacher moves to free access after 14 days and admin has no tariff', () => {
  const expired = getUserTariff({ role: 'teacher', created_at: isoOffset(-(14 * DAY_MS + 60 * 1000)) });
  assert.equal(expired.status, 'free');
  assert.equal(expired.daysLeft, 0);

  assert.equal(getUserTariff({ role: 'admin', created_at: isoOffset(0) }), null);
});

test('session lookup returns computed trial and free tariff from stored user created_at', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-platform-tariff-'));
  const database = openDatabase(path.join(directory, 'app.sqlite'));
  t.after(() => {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const teacher = createUser({ email: 'teacher@example.com', displayName: 'Анна', passwordHash: '' }, database);
  const admin = createUser({ email: 'admin@example.com', displayName: 'Админ', passwordHash: '', role: 'admin' }, database);

  assert.equal(teacher.tariff.status, 'trial');
  assert.equal(teacher.tariff.daysLeft, 14);
  assert.equal(admin.tariff, null);

  const { token } = createSession(teacher.id, database);
  assert.equal(findUserBySessionToken(token, database).tariff.status, 'trial');

  database.prepare('UPDATE users SET created_at = ? WHERE id = ?')
    .run(isoOffset(-15 * DAY_MS), teacher.id);
  const afterTrial = findUserBySessionToken(token, database);
  assert.equal(afterTrial.tariff.status, 'free');
  assert.equal(afterTrial.tariff.daysLeft, 0);
});
