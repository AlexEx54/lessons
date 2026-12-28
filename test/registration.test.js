'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { openDatabase } = require('../lib/db.js');
const { hashPassword, verifyPassword } = require('../lib/password.js');
const { clientIp, createRateLimiter } = require('../lib/rate-limiter.js');
const { CODE_TTL_MINUTES, MAX_CODE_ATTEMPTS, RESEND_SECONDS, createEmailCode, secondsUntilResend } = require('../lib/email-code.js');
const {
  confirmRegistration,
  findPendingRegistration,
  findPendingRegistrationByToken,
  renewRegistrationCode,
  savePendingRegistration,
} = require('../lib/registration-store.js');
const { confirmEmail, startEmailVerification } = require('../lib/profile-store.js');
const { createUser, findOrCreateYandexUser, findUserByEmail } = require('../lib/user-store.js');

async function pendingRegistration(database, overrides = {}) {
  const code = overrides.code || '123456';
  const token = savePendingRegistration({
    email: 'New.Teacher@Example.com',
    displayName: ' Анна ',
    passwordHash: await hashPassword('long-password-123'),
    code,
    ...overrides,
  }, database);
  return { token, code };
}

function userCount(database) {
  return database.prepare('SELECT COUNT(*) AS count FROM users').get().count;
}

test('registration codes are six digits', () => {
  for (let i = 0; i < 50; i += 1) assert.match(createEmailCode(), /^\d{6}$/);
});

test('the right code creates the user and records when the email was verified', async t => {
  const database = openDatabase(':memory:');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { token, code } = await pendingRegistration(database);

  assert.equal(userCount(database), 0);
  const stored = findPendingRegistration('new.teacher@example.com', database);
  assert.equal(stored.display_name, 'Анна');
  assert.notEqual(stored.code_hash, code);
  assert.notEqual(stored.token_hash, token);

  assert.deepEqual(confirmRegistration(token, '000000', database), { error: 'invalid' });
  assert.equal(userCount(database), 0);

  t.mock.timers.tick(1000);
  const verifiedAt = new Date().toISOString();
  const { user } = confirmRegistration(token, code, database);
  assert.equal(user.email, 'new.teacher@example.com');
  assert.equal(user.displayName, 'Анна');
  assert.equal(user.emailVerified, true);
  assert.equal(user.role, 'teacher');
  const account = findUserByEmail(user.email, database);
  assert.equal(account.email_verified_at, verifiedAt);
  assert.equal(await verifyPassword('long-password-123', account.password_hash), true);
  assert.equal(findPendingRegistration(user.email, database), null);
  assert.deepEqual(confirmRegistration(token, code, database), { error: 'missing' });
  database.close();
});

test('the account remembers the page that brought the teacher, taken from the latest submission', async () => {
  const database = openDatabase(':memory:');
  await pendingRegistration(database, { signupPage: '/' });
  const { token, code } = await pendingRegistration(database, { signupPage: '/games/numbers/' });
  const { user } = confirmRegistration(token, code, database);
  assert.equal(findUserByEmail(user.email, database).signup_page, '/games/numbers/');
  database.close();
});

test('the code is confirmed only with the token of the latest submission', async () => {
  const database = openDatabase(':memory:');
  const owner = await pendingRegistration(database, { code: '111111' });
  const intruder = await pendingRegistration(database, { code: '222222' });

  assert.deepEqual(confirmRegistration(owner.token, '222222', database), { error: 'missing' });
  assert.deepEqual(confirmRegistration('', '222222', database), { error: 'missing' });
  assert.ok(confirmRegistration(intruder.token, '222222', database).user);
  database.close();
});

test('too many wrong codes lock the code until a new one is sent', async () => {
  const database = openDatabase(':memory:');
  const { token, code } = await pendingRegistration(database);

  for (let attempt = 1; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    assert.deepEqual(confirmRegistration(token, '000000', database), { error: 'invalid' });
  }
  assert.deepEqual(confirmRegistration(token, '000000', database), { error: 'attempts' });
  assert.deepEqual(confirmRegistration(token, code, database), { error: 'attempts' });

  renewRegistrationCode(token, '654321', database);
  assert.deepEqual(confirmRegistration(token, code, database), { error: 'invalid' });
  assert.ok(confirmRegistration(token, '654321', database).user);
  database.close();
});

test('expired registrations are ignored and cleaned up on the next save', async () => {
  const database = openDatabase(':memory:');
  const { token, code } = await pendingRegistration(database);
  database.prepare('UPDATE pending_registrations SET expires_at = ?').run(new Date(Date.now() - 1000).toISOString());

  assert.equal(findPendingRegistration('new.teacher@example.com', database), null);
  assert.equal(findPendingRegistrationByToken(token, database), null);
  assert.deepEqual(confirmRegistration(token, code, database), { error: 'missing' });

  await pendingRegistration(database, { email: 'other@example.com' });
  assert.deepEqual(
    database.prepare('SELECT email FROM pending_registrations').all().map(row => row.email),
    ['other@example.com'],
  );
  database.close();
});

test('a code can be resent only after the cooldown', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const database = openDatabase(':memory:');
  await pendingRegistration(database);
  const pending = findPendingRegistration('new.teacher@example.com', database);

  assert.equal(secondsUntilResend(null), 0);
  assert.ok(secondsUntilResend(pending) > 0);
  t.mock.timers.tick(secondsUntilResend(pending) * 1000);
  assert.equal(secondsUntilResend(pending), 0);
  database.close();
});

test('confirming fails cleanly when the email was registered meanwhile', async () => {
  const database = openDatabase(':memory:');
  const { token, code } = await pendingRegistration(database);
  createUser({ email: 'new.teacher@example.com', displayName: 'Яндекс', passwordHash: '' }, database);

  assert.deepEqual(confirmRegistration(token, code, database), { error: 'exists' });
  assert.equal(userCount(database), 1);
  assert.equal(findUserByEmail('new.teacher@example.com', database).email_verified_at, null);
  database.close();
});

test('the rate limiter blocks a key after its limit until the window ends', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 });
  assert.equal(limiter.retryAfter('a'), 0);
  assert.equal(limiter.retryAfter('a'), 0);
  assert.equal(limiter.retryAfter('a'), 60);
  assert.equal(limiter.retryAfter('b'), 0);
  t.mock.timers.tick(59_500);
  assert.equal(limiter.retryAfter('a'), 1);
  t.mock.timers.tick(500);
  assert.equal(limiter.retryAfter('a'), 0);
});

test('client IP comes from X-Forwarded-For only on connections from the local proxy', () => {
  const request = (remoteAddress, forwarded) => ({
    socket: { remoteAddress },
    headers: forwarded ? { 'x-forwarded-for': forwarded } : {},
  });
  assert.equal(clientIp(request('127.0.0.1', '203.0.113.7')), '203.0.113.7');
  assert.equal(clientIp(request('::1', 'spoofed, 203.0.113.7')), '203.0.113.7');
  assert.equal(clientIp(request('198.51.100.2', '203.0.113.7')), '198.51.100.2');
  assert.equal(clientIp(request('127.0.0.1')), '127.0.0.1');
});

test('profile and registration codes cannot be exchanged, even when the digits match', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const user = createUser({ email: 'teacher@example.com', displayName: 'Анна', passwordHash: 'hash' }, db);
  const { token, code } = await pendingRegistration(db, { code: '012345' });
  const profile = startEmailVerification(user, code, db);
  assert.equal(confirmEmail(user, token, code, db).error, 'missing');
  assert.equal(confirmRegistration(profile.token, code, db).error, 'missing');
  assert.equal(confirmEmail(user, profile.token, code, db).user.emailVerified, true);
  assert.equal(confirmEmail(user, profile.token, code, db).error, 'missing');
  assert.ok(confirmRegistration(token, code, db).user);
});

test('a change of profile address invalidates the previous code', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const user = createUser({ email: 'old@example.com', displayName: 'Анна', passwordHash: 'hash' }, db);
  const { token } = startEmailVerification(user, '123456', db);
  db.prepare('UPDATE users SET email = ? WHERE id = ?').run('new@example.com', user.id);
  assert.equal(confirmEmail(user, token, '123456', db).error, 'missing');
  assert.equal(findUserByEmail('new@example.com', db).email_verified_at, null);
});

test('profile verification expires, limits guesses and replaces the previous code without creating a password', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const user = findOrCreateYandexUser({ id: 'yandex-id', email: 'teacher@example.com', displayName: 'Анна' }, db);
  const send = code => startEmailVerification(user, code, db).token;
  const verify = (token, code) => confirmEmail(user, token, code, db);
  const expired = send('111111');
  t.mock.timers.tick(CODE_TTL_MINUTES * 60_000);
  assert.equal(verify(expired, '111111').error, 'missing');
  const locked = send('222222');
  for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) verify(locked, '000000');
  assert.equal(verify(locked, '222222').error, 'attempts');
  t.mock.timers.tick(RESEND_SECONDS * 1000);
  const replaced = send('333333');
  t.mock.timers.tick(RESEND_SECONDS * 1000);
  const latest = send('444444');
  assert.equal(verify(replaced, '333333').error, 'missing');
  assert.equal(verify(latest, '333333').error, 'invalid');
  assert.equal(findUserByEmail(user.email, db).email_verified_at, null);
  assert.equal(verify(latest, '444444').user.emailVerified, true);
  const updated = findUserByEmail(user.email, db);
  assert.equal(updated.password_hash, '');
  assert.equal(updated.yandex_id, user.yandex_id);
  assert.equal(updated.email_verified_at, new Date().toISOString());
});
