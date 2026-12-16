'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { openDatabase } = require('../lib/db.js');
const { hashPassword } = require('../lib/password.js');
const { startSmtp } = require('./smtp.js');
const { createSession } = require('../lib/session-store.js');
const { createUser, findUserById } = require('../lib/user-store.js');

const ROOT = path.join(__dirname, '..');

async function waitForServer(url, child) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode != null) throw new Error(`Server exited with code ${child.exitCode}`);
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) return;
    } catch (_error) {
      // Server is still starting.
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Server did not become ready.');
}

async function startServer(t, databasePath, env = {}) {
  const port = 21000 + Math.floor(Math.random() * 10000);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = childProcess.spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      APP_DB_PATH: databasePath,
      HOST: '127.0.0.1',
      PORT: String(port),
      NODE_ENV: 'test',
      // Never use credentials from the local .env for outgoing mail.
      SMTP_HOST: '',
      ...env,
    },
    stdio: 'ignore',
  });

  t.after(() => {
    child.kill('SIGTERM');
    fs.rmSync(path.dirname(databasePath), { recursive: true, force: true });
  });
  await waitForServer(baseUrl, child);
  return baseUrl;
}

function postJson(url, body, headers = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('login protects teacher pages and exposes the current profile', async t => {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-platform-auth-'));
  const databasePath = path.join(temporaryDirectory, 'app.sqlite');
  const database = openDatabase(databasePath);
  createUser({
    email: 'teacher@example.com',
    displayName: 'Тестовый преподаватель',
    passwordHash: await hashPassword('correct-password'),
  }, database);
  database.close();
  const smtp = await startSmtp(t);
  const baseUrl = await startServer(t, databasePath, smtp.env);

  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });

  const publicLanding = await fetch(`${baseUrl}/`);
  assert.equal(publicLanding.status, 200);
  const landingHtml = await publicLanding.text();
  assert.match(landingHtml, /data-auth-form="register"/);
  assert.match(landingHtml, /data-auth-form="login"/);
  assert.equal(publicLanding.headers.get('x-user-id'), null);
  const guestLibrary = await fetch(`${baseUrl}/library.html`, { redirect: 'manual' });
  assert.equal(guestLibrary.status, 302);
  assert.equal(guestLibrary.headers.get('location'), '/?auth=register&next=%2Flibrary.html');
  const hiddenEnvironment = await fetch(`${baseUrl}/.env`);
  assert.equal(hiddenEnvironment.status, 404);
  for (const page of ['/terms', '/privacy', '/consent']) {
    const legal = await fetch(`${baseUrl}${page}`);
    assert.equal(legal.status, 200, page);
    assert.match(legal.headers.get('content-type'), /^text\/html/);
  }

  const appWithoutSession = await fetch(`${baseUrl}/app`, { redirect: 'manual' });
  assert.equal(appWithoutSession.status, 302);
  assert.equal(appWithoutSession.headers.get('location'), '/login?next=%2Fapp');

  const invalidRegistrations = [
    { displayName: '', email: 'new@example.com', password: 'valid-password', termsAccepted: true },
    { displayName: 'x'.repeat(81), email: 'new@example.com', password: 'valid-password', termsAccepted: true },
    { displayName: 'Новый преподаватель', email: 'invalid-email', password: 'valid-password', termsAccepted: true },
    { displayName: 'Новый преподаватель', email: 'new@example.com', password: 'short', termsAccepted: true },
    { displayName: 'Новый преподаватель', email: 'new@example.com', password: 'valid-password', termsAccepted: false },
  ];
  for (const registrationBody of invalidRegistrations) {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(registrationBody),
    });
    assert.equal(response.status, 400);
  }

  const registration = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      displayName: '  Новый преподаватель  ',
      email: '  New@Example.COM ',
      password: 'valid-password',
      termsAccepted: true,
    }),
  });
  assert.equal(registration.status, 202);
  assert.equal(registration.headers.get('set-cookie'), null);
  const pendingRegistration = await registration.json();
  assert.equal(pendingRegistration.email, 'new@example.com');
  assert.ok(pendingRegistration.resendAfter > 0);
  const { token } = pendingRegistration;
  const [{ recipients, text }] = smtp.messages;
  assert.deepEqual(recipients, ['new@example.com']);
  assert.match(text, /регистрации/);
  const code = text.match(/\b\d{6}\b/)[0];

  const earlyResend = await postJson(`${baseUrl}/api/auth/register/resend`, { token });
  assert.equal(earlyResend.status, 429);
  assert.ok((await earlyResend.json()).retryAfter > 0);
  const unknownResend = await postJson(`${baseUrl}/api/auth/register/resend`, { token: 'unknown' });
  assert.equal(unknownResend.status, 410);

  const malformedCode = await postJson(`${baseUrl}/api/auth/register/verify`, { token, code: '12ab' });
  assert.equal(malformedCode.status, 400);
  const wrongCode = await postJson(`${baseUrl}/api/auth/register/verify`, { token, code: code === '000000' ? '111111' : '000000' });
  assert.equal(wrongCode.status, 400);
  assert.equal(wrongCode.headers.get('set-cookie'), null);
  const foreignToken = await postJson(`${baseUrl}/api/auth/register/verify`, { token: 'unknown', code });
  assert.equal(foreignToken.status, 410);

  const verification = await postJson(`${baseUrl}/api/auth/register/verify`, { token, code });
  assert.equal(verification.status, 201);
  const registeredUser = (await verification.json()).user;
  assert.equal(registeredUser.displayName, 'Новый преподаватель');
  assert.equal(registeredUser.email, 'new@example.com');
  assert.equal(registeredUser.role, 'teacher');
  const registrationCookie = verification.headers.get('set-cookie').split(';')[0];
  assert.match(registrationCookie, /^teach_session=/);

  const registeredProfile = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: registrationCookie },
  });
  assert.equal(registeredProfile.status, 200);
  assert.equal((await registeredProfile.json()).user.id, registeredUser.id);

  const registeredApp = await fetch(`${baseUrl}/app`, { headers: { Cookie: registrationCookie } });
  assert.equal(registeredApp.status, 200);
  assert.match(await registeredApp.text(), /Новый преподаватель/);

  const duplicateRegistration = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      displayName: 'Дубликат',
      email: 'NEW@example.com',
      password: 'another-password',
      termsAccepted: true,
    }),
  });
  assert.equal(duplicateRegistration.status, 409);
  assert.equal(duplicateRegistration.headers.get('set-cookie'), null);

  const registrationDatabase = openDatabase(databasePath);
  assert.equal(
    registrationDatabase.prepare('SELECT COUNT(*) AS count FROM users WHERE email = ?').get('new@example.com').count,
    1,
  );
  assert.equal(
    registrationDatabase.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?').get(registeredUser.id).count,
    1,
  );
  registrationDatabase.close();

  const invalidLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'teacher@example.com', password: 'incorrect-password' }),
  });
  assert.equal(invalidLogin.status, 401);

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'TEACHER@example.com', password: 'correct-password' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^teach_session=/);

  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(me.status, 200);
  const currentUser = (await me.json()).user;
  assert.equal(currentUser.displayName, 'Тестовый преподаватель');
  assert.equal(currentUser.role, 'teacher');
  assert.equal(me.headers.get('x-user-id'), currentUser.id);

  const app = await fetch(`${baseUrl}/app`, { headers: { Cookie: cookie } });
  assert.equal(app.status, 200);
  assert.match(await app.text(), /Тестовый преподаватель/);

  const authenticatedLibrary = await fetch(`${baseUrl}/library.html`, { headers: { Cookie: cookie } });
  assert.match(await authenticatedLibrary.text(), /Тестовый преподаватель/);

  const homeContent = await fetch(`${baseUrl}/api/home-content`, { headers: { Cookie: cookie } });
  assert.equal(homeContent.status, 200);

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  const afterLogout = await fetch(`${baseUrl}/app`, { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(afterLogout.headers.get('x-user-id'), null);
});

test('yandex login redirects with a state cookie and rejects forged callbacks', async t => {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-platform-yandex-'));
  const baseUrl = await startServer(t, path.join(temporaryDirectory, 'app.sqlite'), {
    YANDEX_CLIENT_ID: 'client-id',
    YANDEX_CLIENT_SECRET: 'client-secret',
    YANDEX_REDIRECT_URI: 'https://easyclass.test/api/auth/yandex/callback',
  });

  const start = await fetch(`${baseUrl}/api/auth/yandex?next=%2Fschedule`, { redirect: 'manual' });
  assert.equal(start.status, 302);
  const authorizeUrl = new URL(start.headers.get('location'));
  assert.equal(authorizeUrl.origin, 'https://oauth.yandex.ru');
  const state = authorizeUrl.searchParams.get('state');
  assert.match(state, /^[\w-]{32}$/);
  const stateCookie = start.headers.get('set-cookie');
  assert.match(stateCookie, /HttpOnly/);
  assert.match(stateCookie, /Path=\/api\/auth\/yandex/);
  assert.equal(decodeURIComponent(stateCookie.split(';')[0]), `yandex_oauth_state=${state} /schedule`);
  const cookie = stateCookie.split(';')[0];

  const unsafeNext = await fetch(`${baseUrl}/api/auth/yandex?next=%2F%2Fevil.example`, { redirect: 'manual' });
  assert.match(decodeURIComponent(unsafeNext.headers.get('set-cookie')), /^yandex_oauth_state=[\w-]+ \/app;/);

  const forged = await fetch(`${baseUrl}/api/auth/yandex/callback?code=x&state=forged`, {
    headers: { Cookie: cookie },
    redirect: 'manual',
  });
  assert.equal(forged.headers.get('location'), '/login?error=yandex_failed');
  assert.match(forged.headers.get('set-cookie'), /Max-Age=0/);

  const withoutCookie = await fetch(`${baseUrl}/api/auth/yandex/callback?code=x&state=${state}`, { redirect: 'manual' });
  assert.equal(withoutCookie.headers.get('location'), '/login?error=yandex_failed');

  const denied = await fetch(`${baseUrl}/api/auth/yandex/callback?error=access_denied&state=${state}`, {
    headers: { Cookie: cookie },
    redirect: 'manual',
  });
  assert.equal(denied.headers.get('location'), '/login?error=yandex_denied');

  const loginPage = await fetch(`${baseUrl}/login`);
  assert.match(await loginPage.text(), /href="\/api\/auth\/yandex"/);
});

test('only a signed-in teacher can confirm the profile address, without changing credentials or sessions', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-platform-email-'));
  const databasePath = path.join(directory, 'app.sqlite');
  const db = openDatabase(databasePath);
  t.after(() => db.close());
  const user = createUser({
    email: 'teacher@example.com', displayName: 'Анна', passwordHash: await hashPassword('teacher-password'),
  }, db);
  const admin = createUser({ email: 'admin@example.com', displayName: 'Админ', role: 'admin', passwordHash: '' }, db);
  const other = createUser({ email: 'other@example.com', displayName: 'Иван', passwordHash: '' }, db);
  const session = account => ({ Cookie: `teach_session=${createSession(account.id, db).token}` });
  const first = session(user);
  const second = session(user);
  const before = findUserById(user.id, db);
  const smtp = await startSmtp(t);
  const baseUrl = await startServer(t, databasePath, smtp.env);
  const send = (headers = first) => postJson(`${baseUrl}/api/profile/email/request`, { email: other.email }, headers);
  const verify = (body, headers = first) => postJson(`${baseUrl}/api/profile/email/verify`, body, headers);
  const profile = async headers => (await (await fetch(`${baseUrl}/api/auth/me`, { headers })).json()).user;

  assert.equal((await send({})).status, 401);
  assert.equal((await send(session(admin))).status, 403);
  smtp.reject = true;
  assert.equal((await send()).status, 502);
  assert.equal((await profile(first)).emailVerified, false);
  smtp.reject = false;
  const sent = await send();
  assert.equal(sent.status, 202);
  const { token, resendAfter } = await sent.json();
  assert.ok(resendAfter > 0);
  const early = await send(second);
  assert.equal(early.status, 429);
  assert.ok((await early.json()).retryAfter > 0);
  assert.equal(smtp.messages.length, 1);
  const [{ recipients, text }] = smtp.messages;
  assert.deepEqual(recipients, [user.email]);
  assert.match(text, /подтвердить почту/);
  const code = text.match(/\b\d{6}\b/)[0];

  assert.equal((await verify({ token, code }, {})).status, 401);
  assert.equal((await verify({ token, code }, session(other))).status, 410);
  assert.equal((await profile(first)).emailVerified, false);
  assert.equal((await verify({ token, code: 'abc' })).status, 400);
  const verified = await verify({ token, code });
  assert.equal(verified.status, 200);
  assert.equal(verified.headers.get('set-cookie'), null);
  assert.equal((await verified.json()).user.emailVerified, true);
  assert.equal((await verify({ token, code })).status, 409);
  assert.equal((await send()).status, 409);
  assert.equal(smtp.messages.length, 1);
  for (const headers of [first, second]) assert.deepEqual(await profile(headers), { ...user, emailVerified: true });
  const after = findUserById(user.id, db);
  assert.ok(after.email_verified_at);
  assert.deepEqual({ ...after }, { ...before, email_verified_at: after.email_verified_at });
  assert.equal(findUserById(other.id, db).email_verified_at, null);
});
