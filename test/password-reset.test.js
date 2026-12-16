'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { openDatabase } = require('../lib/db.js');
const { CODE_TTL_MINUTES, MAX_CODE_ATTEMPTS, RESEND_SECONDS } = require('../lib/email-code.js');
const { hashPassword } = require('../lib/password.js');
const { RESET_TTL_MS, startPasswordReset, cancelPasswordReset, verifyResetCode, completePasswordReset } = require('../lib/password-reset-store.js');
const { confirmEmail, startEmailVerification } = require('../lib/profile-store.js');
const { confirmRegistration, savePendingRegistration } = require('../lib/registration-store.js');
const { createSession, createToken, findUserBySessionToken, loginWithPassword } = require('../lib/session-store.js');
const { createUser, findOrCreateYandexUser, markEmailVerified } = require('../lib/user-store.js');

async function setup(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const user = createUser({ email: `${randomUUID()}@example.com`, displayName: 'Анна', passwordHash: await hashPassword('old-password') }, db);
  markEmailVerified(user, db);
  function request() {
    const token = createToken();
    const pending = startPasswordReset(user.email, token, db);
    return pending && { token, code: pending.code };
  }
  const verify = ({ token, code }) => verifyResetCode(token, code, db);
  const resend = () => { t.mock.timers.tick(RESEND_SECONDS * 1000); return request(); };
  const complete = token => completePasswordReset(token, 'new-password', db);
  return { db, user, request, resend, verify, complete };
}

test('recovery, registration and profile confirmation are separate even for identical digits', async t => {
  const { db, request, verify, complete } = await setup(t);
  const { token, code } = request();
  const other = createUser({ email: 'other@example.com', displayName: 'Иван', passwordHash: '' }, db);
  const profile = startEmailVerification(other, code, db);
  const registration = savePendingRegistration({ email: 'new@example.com', displayName: 'Ольга', passwordHash: 'pending', code }, db);
  assert.equal(verify({ token: profile.token, code }), null);
  assert.equal(verify({ token: registration, code }), null);
  assert.ok(confirmEmail(other, token, code, db).error);
  assert.ok(confirmRegistration(token, code, db).error);
  assert.equal(await complete(token), null);
  const grant = verify({ token, code });
  assert.ok(grant && grant !== token);
  assert.equal(verify({ token, code }), null);
  assert.equal(verify({ token: grant, code }), null);
  assert.equal(await complete(token), null);
  assert.ok(confirmEmail(other, profile.token, code, db).user);
  assert.ok(confirmRegistration(registration, code, db).user);
});

test('resend waits, keeps earlier requests alive, and the exchanged token has its own lifetime', async t => {
  const { db, user, request, resend, verify, complete } = await setup(t);
  const first = request();
  assert.equal(request(), null);
  const failed = resend();
  cancelPasswordReset(failed.token, db);
  assert.equal(verify(failed), null);
  const next = request();
  t.mock.timers.tick(CODE_TTL_MINUTES * 60_000 - RESEND_SECONDS * 1000);
  assert.equal(verify(first), null);
  const grant = verify(next);
  assert.ok(grant);
  t.mock.timers.tick(RESET_TTL_MS);
  assert.equal(await complete(grant), null);
  assert.ok(await loginWithPassword(user.email, 'old-password', db));
});

test('per-request and account limits survive resends without locking out normal login', async t => {
  const { user, db, request, resend, verify } = await setup(t);
  const pending = request();
  const wrong = challenge => ({ ...challenge, code: challenge.code === '000000' ? '000001' : '000000' });
  for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) assert.equal(verify(wrong(pending)), null);
  assert.equal(verify(pending), null);

  // A fresh challenge still works, until the account runs out of checks across requests.
  let accepted = 0, limited = false;
  for (let elapsed = RESEND_SECONDS; elapsed < 3600; elapsed += RESEND_SECONDS) {
    const next = resend();
    assert.ok(next);
    for (let i = 1; i < MAX_CODE_ATTEMPTS; i++) assert.equal(verify(wrong(next)), null);
    if (!verify(next)) { limited = true; break; }
    accepted++;
  }
  assert.ok(accepted && limited);
  assert.ok(await loginWithPassword(user.email, 'old-password', db));
  t.mock.timers.tick(3_600_000);
  assert.ok(verify(request()));
});

test('mail limit applies across address spellings and expires', async t => {
  const { db, user, request, resend } = await setup(t);
  assert.ok(request());
  for (let elapsed = RESEND_SECONDS; elapsed < 3600; elapsed += RESEND_SECONDS) {
    if (!resend()) break;
  }
  t.mock.timers.tick(RESEND_SECONDS * 1000);
  assert.equal(startPasswordReset(user.email.toUpperCase(), createToken(), db), null);
  t.mock.timers.tick(3_600_000);
  assert.ok(request());
});

test('eligibility is required at verification and again after password hashing', async t => {
  const { db, user, request, verify, complete } = await setup(t);
  const pending = request();
  const original = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  for (const [column, value] of Object.entries({
    email: 'changed@example.com', email_verified_at: null, role: 'admin', status: 'blocked', password_hash: '',
  })) {
    const change = db.prepare(`UPDATE users SET ${column} = ? WHERE id = ?`);
    change.run(value, user.id);
    assert.equal(verify(pending), null);
    change.run(original[column], user.id);
  }
  const grant = verify(pending);
  assert.ok(grant);
  const inFlight = complete(grant);
  db.prepare("UPDATE users SET status = 'blocked' WHERE id = ?").run(user.id);
  assert.equal(await inFlight, null);
  assert.equal(await complete(grant), null);
  db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(user.id);
  const beforeExpiry = complete(grant);
  t.mock.timers.tick(RESET_TTL_MS);
  assert.equal(await beforeExpiry, null);
  assert.ok(await loginWithPassword(user.email, 'old-password', db));
});

test('a failed revocation rolls back the password, sessions and grants together', async t => {
  const { db, user, request, verify, complete } = await setup(t);
  const session = createSession(user.id, db);
  const grant = verify(request());
  db.exec("CREATE TRIGGER refusal BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'refused'); END");
  await assert.rejects(complete(grant), /refused/);
  assert.equal(findUserBySessionToken(session.token, db).id, user.id);
  assert.ok(await loginWithPassword(user.email, 'old-password', db));
  db.exec('DROP TRIGGER refusal');
  assert.equal((await complete(grant)).id, user.id);
  assert.equal(findUserBySessionToken(session.token, db), null);
});

test('one commit invalidates other tabs, preserves Yandex login and leaves no session from a racing login', async t => {
  const { db, user, request, resend, verify, complete } = await setup(t);
  const profile = { email: user.email, id: 'linked', displayName: user.displayName };
  findOrCreateYandexUser(profile, db);
  const first = request();
  const second = resend();
  const grant = verify(first);
  const other = verify(second);
  const pending = resend();
  assert.ok(grant && other);
  const [a, b, login] = await Promise.all([complete(grant), complete(grant), loginWithPassword(user.email, 'old-password', db)]);
  assert.deepEqual([a, b].filter(Boolean), [{ id: user.id, email: user.email }]);
  if (login) assert.equal(findUserBySessionToken(login.session.token, db), null);
  assert.equal(verify(pending), null);
  assert.equal(await complete(other), null);
  assert.equal(await loginWithPassword(user.email, 'old-password', db), null);
  assert.ok(await loginWithPassword(user.email, 'new-password', db));
  assert.equal(findOrCreateYandexUser({ ...profile, email: 'different@example.com' }, db).id, user.id);
});

test('login cannot create a session if the verified password changed during scrypt', async t => {
  const { db, user } = await setup(t);
  const replacement = await hashPassword('changed-password');
  const login = loginWithPassword(user.email, 'old-password', db);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(replacement, user.id);
  assert.equal(await login, null);
});
