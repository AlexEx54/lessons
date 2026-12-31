'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { once } = require('node:events');
const { WebSocket } = require('ws');
const { createClassSession } = require('../lib/class-store.js');
const { createVideoCall } = require('../lib/video-call-store.js');
const { addLibraryLesson } = require('./helpers/library.js');
const { syntheticLesson } = require('./helpers/synthetic-lessons.js');
const { savePendingRegistration } = require('../lib/registration-store.js');
const { openDatabase } = require('../lib/db.js');
const { hashPassword } = require('../lib/password.js');
const { startSmtp } = require('./smtp.js');
const { createSession } = require('../lib/session-store.js');
const { createUser, findOrCreateYandexUser, findUserById, markEmailVerified } = require('../lib/user-store.js');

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
      LIVEKIT_API_KEY: '',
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

test('Yandex Webmaster and Google Search Console can confirm the site', async t => {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-platform-owner-'));
  const baseUrl = await startServer(t, path.join(temporaryDirectory, 'app.sqlite'));

  const home = await (await fetch(baseUrl)).text();
  assert.match(home, /<meta name="yandex-verification" content="b9829452910f6e8f" \/>/);
  const google = await fetch(`${baseUrl}/google8551f511201d54c3.html`);
  assert.equal(google.status, 200);
  assert.equal(await google.text(), 'google-site-verification: google8551f511201d54c3.html');
});

test('search engines see only the public pages', async t => {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-platform-search-'));
  const baseUrl = await startServer(t, path.join(temporaryDirectory, 'app.sqlite'));
  const open = (pathname, method = 'GET') => fetch(`${baseUrl}${pathname}`, { method, redirect: 'manual' });

  const robots = await open('/robots.txt');
  assert.match(robots.headers.get('content-type'), /^text\/plain/);
  assert.match(await robots.text(), /^Sitemap: https:\/\/www\.easyclass-edu\.ru\/sitemap\.xml$/m);

  const sitemap = await open('/sitemap.xml');
  assert.match(sitemap.headers.get('content-type'), /^application\/xml/);
  const addresses = [...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map(([, address]) => new URL(address));
  assert.deepEqual(addresses.map(address => address.pathname), ['/', '/terms', '/privacy', '/consent', '/games/numbers/', '/trenazhery', '/trenazhery/nepravilnye-glagoly', '/trenazhery/past-simple', '/trenazhery/to-be']);

  for (const pathname of [...addresses.map(address => address.pathname), '/robots.txt', '/sitemap.xml', '/favicon.ico', '/assets/images/landing/link-preview.jpg']) {
    const [page, head] = await Promise.all([open(pathname), open(pathname, 'HEAD')]);
    assert.equal(page.status, 200, pathname);
    assert.equal(page.headers.get('x-robots-tag'), null, pathname);
    assert.equal(head.status, 200, pathname);
    assert.equal(head.headers.get('content-type'), page.headers.get('content-type'), pathname);
    assert.equal(await head.text(), '', pathname);
  }

  for (const pathname of ['/login', '/join/unknown', '/call/unknown', '/library.html', '/assets/anagrams/index.html', '/missing']) {
    assert.equal((await open(pathname)).headers.get('x-robots-tag'), 'noindex', pathname);
  }

  for (const [second, main] of [
    ['/index.html', '/'],
    ['/games/numbers', '/games/numbers/'],
    ['/trenazhery/', '/trenazhery'],
    ['/trenazhery/nepravilnye-glagoly/', '/trenazhery/nepravilnye-glagoly'],
    ['/trenazhery/past-simple/', '/trenazhery/past-simple'],
    ['/trenazhery/to-be/', '/trenazhery/to-be'],
  ]) {
    const answer = await open(second);
    assert.equal(answer.status, 301, second);
    assert.equal(answer.headers.get('location'), main);
  }
});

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
      from: '/games/numbers/',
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
  assert.equal(findUserById(registeredUser.id, registrationDatabase).signup_page, '/games/numbers/');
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

  const stateFrom = async from => {
    const response = await fetch(`${baseUrl}/api/auth/yandex?${new URLSearchParams({ from })}`, { redirect: 'manual' });
    return decodeURIComponent(response.headers.get('set-cookie').split(';')[0]);
  };
  assert.match(await stateFrom('/games/numbers/'), / \/app \/games\/numbers\/$/);
  assert.match(await stateFrom('/unknown page'), / \/app$/);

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

async function recoveryServer(t) {
  const databasePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'teach-reset-')), 'app.sqlite');
  const db = openDatabase(databasePath);
  t.after(() => db.close());
  const smtp = await startSmtp(t);
  const base = await startServer(t, databasePath, smtp.env);
  const passwordHash = await hashPassword('old-password');
  function account(name, role = 'teacher') {
    return createUser({ email: `${name}@example.com`, displayName: name, role, passwordHash }, db);
  }
  const teacher = markEmailVerified(account('teacher'), db);
  const post = (action, body, headers) => postJson(`${base}/api/auth/password-reset/${action}`, body, headers);
  const login = password => postJson(`${base}/api/auth/login`, { email: teacher.email, password });
  return { base, db, smtp, account, teacher, post, login };
}

test('recovery responds before SMTP and hides eligibility, cooldown and the delivery result', { timeout: 15000 }, async t => {
  const { db, smtp, account, teacher, post } = await recoveryServer(t);
  const yandex = findOrCreateYandexUser({ id: 'ya', email: 'ya@example.com', displayName: 'Я' }, db);
  markEmailVerified(yandex, db);
  const blocked = markEmailVerified(account('blocked'), db);
  db.prepare("UPDATE users SET status = 'blocked' WHERE id = ?").run(blocked.id);
  const admin = markEmailVerified(account('admin', 'admin'), db);
  const unverified = account('unverified');
  savePendingRegistration({ email: 'pending@example.com', displayName: 'Pending', passwordHash: 'pending', code: '123456' }, db);
  assert.equal((await post('request', { email: 'bad' })).status, 400);
  const request = async email => {
    const response = await post('request', { email });
    assert.equal(response.status, 202);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('set-cookie'), null);
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ['requestToken', 'resendAfter']);
    assert.ok(body.resendAfter > 0 && typeof body.requestToken === 'string' && body.requestToken);
    return body.requestToken;
  };
  const suppressed = [];
  for (const email of [yandex.email, admin.email, blocked.email, unverified.email, 'pending@example.com', 'unknown@example.com']) {
    suppressed.push(await request(email));
  }
  const waitingForAck = Promise.withResolvers();
  smtp.hold = waitingForAck.resolve;
  const delivery = once(smtp, 'mail');
  const token = await request(`  ${teacher.email.toUpperCase()}  `);
  const acknowledge = await waitingForAck.promise;
  acknowledge();
  const [{ recipients, text }] = await delivery;
  assert.deepEqual(recipients, [teacher.email]);
  assert.match(text, /восстановления пароля/);
  const code = text.match(/\b\d{6}\b/)[0];
  suppressed.push(await request(teacher.email));
  const verify = (requestToken, digits = code) => post('verify', { requestToken, code: digits });
  const wrong = await verify(token, code === '000000' ? '000001' : '000000');
  assert.equal(wrong.status, 400);
  const error = await wrong.json();
  for (const unusable of suppressed) {
    assert.equal(unusable.length, token.length);
    assert.notEqual(unusable, token);
    const rejected = await verify(unusable);
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), error);
  }
  assert.equal((await verify(token)).status, 200);
  assert.equal((await verify(token)).status, 400);
  assert.equal(findUserById(yandex.id, db).password_hash, '');
  assert.deepEqual(smtp.messages.map(mail => mail.recipients), [[teacher.email]]);
});

test('both public IP limits return Retry-After independently of the address and token', async t => {
  const { post } = await recoveryServer(t);
  for (const [action, input, status] of [['request', { email: 'unknown@example.com' }, 202], ['verify', { requestToken: 'invalid', code: '123456' }, 400]]) {
    let response;
    for (let i = 0; i < 100; i++) {
      response = await post(action, input);
      if (response.status === 429) break;
      assert.equal(response.status, status);
    }
    assert.equal(response.status, 429);
    assert.ok(Number(response.headers.get('retry-after')) > 0);
    assert.equal((await post(action, input, { 'X-Forwarded-For': '192.0.2.3' })).status, status);
  }
});

test('successful reset alone ends the teacher sessions, lesson, notes and call sockets', { timeout: 15000 }, async t => {
  const { db, smtp, account, teacher, base, post, login } = await recoveryServer(t);
  const cookie = user => `teach_session=${createSession(user.id, db).token}`;
  const first = cookie(teacher), second = cookie(teacher), other = cookie(account('other'));
  const get = (route, Cookie) => fetch(base + route, { headers: { Cookie }, redirect: 'manual' });
  addLibraryLesson(db, syntheticLesson());
  const lesson = createClassSession({ level: 'A2', age: '12-14', className: 'Урок', lessonId: 'superhero', expectedRevision: 1,
    requestKey: crypto.randomUUID(), scheduledAt: '2099-01-01T10:00:00.000Z' }, teacher.id, db);
  const call = createVideoCall({ ownerAdminId: teacher.id, name: 'Звонок' }, db);
  const student = (await get(lesson.sessionInvitePath, '')).headers.get('set-cookie').split(';')[0];
  async function connect(route, Cookie) {
    const socket = new WebSocket(base.replace('http:', 'ws:') + '/ws/' + route, { headers: { Cookie, Origin: base } });
    t.after(() => socket.terminate());
    await once(socket, 'message');
    return socket;
  }
  const guest = await connect(`sessions/${lesson.id}?role=student`, student);
  const sockets = await Promise.all(['sessions', 'notes', 'session-calls'].map(name => connect(`${name}/${lesson.id}?role=teacher`, first)));
  sockets.push(await connect(`video-calls/${call.id}?role=teacher`, second));
  const delivery = once(smtp, 'mail');
  const { requestToken } = await (await post('request', { email: teacher.email })).json();
  const [{ text }] = await delivery;
  const verification = await post('verify', { requestToken, code: text.match(/\b\d{6}\b/)[0] });
  assert.equal(verification.status, 200);
  assert.equal(verification.headers.get('cache-control'), 'no-store');
  const { resetToken } = await verification.json();
  const save = newPassword => post('complete', { resetToken, newPassword });
  for (const password of ['short', 'x'.repeat(300)]) assert.equal((await save(password)).status, 400);
  assert.equal((await get('/api/auth/me', first)).status, 200);
  assert.ok(sockets.every(socket => socket.readyState === WebSocket.OPEN));
  const closed = Promise.all(sockets.map(socket => once(socket, 'close')));
  const notification = once(smtp, 'mail');
  const results = await Promise.all([save('new-password'), save('new-password')]);
  assert.deepEqual(results.map(r => r.status).sort(), [204, 410]);
  for (const result of results) {
    assert.equal(result.headers.get('set-cookie'), null);
    assert.equal(result.headers.get('cache-control'), 'no-store');
  }
  for (const [code, reason] of await closed) assert.deepEqual([code, String(reason)], [4004, 'Пароль изменён. Войдите заново.']);
  const [notice] = await notification;
  assert.deepEqual(notice.recipients, [teacher.email]);
  assert.match(notice.text, /support@easyclass-edu\.ru/);
  assert.doesNotMatch(notice.text, /new-password|old-password|\b\d{6}\b/);
  for (const old of [first, second]) assert.equal((await get('/api/auth/me', old)).status, 401);
  assert.equal((await get('/api/auth/me', other)).status, 200);
  assert.equal((await get(`/api/sessions/${lesson.id}/call?role=teacher`, first)).status, 403);
  assert.equal((await get(`/api/sessions/${lesson.id}/call?role=student`, student)).status, 200);
  assert.equal(guest.readyState, WebSocket.OPEN);
  assert.equal((await get(lesson.sessionInvitePath, '')).status, 302);
  assert.equal((await login('old-password')).status, 401);
  assert.equal((await login('new-password')).status, 200);
});

test('SMTP failure permits another request and cannot undo a saved password', { timeout: 15000 }, async t => {
  const { teacher, post, smtp, login } = await recoveryServer(t);
  smtp.reject = true;
  const rejection = once(smtp, 'rejected');
  const request = () => post('request', { email: teacher.email });
  assert.equal((await request()).status, 202);
  await rejection;
  assert.equal((await login('old-password')).status, 200);
  smtp.reject = false;
  const delivery = once(smtp, 'mail');
  const { requestToken } = await (await request()).json();
  const [{ text }] = await delivery;
  const { resetToken } = await (await post('verify', { requestToken, code: text.match(/\b\d{6}\b/)[0] })).json();
  smtp.reject = true;
  const refused = once(smtp, 'rejected');
  assert.equal((await post('complete', { resetToken, newPassword: 'new-password' })).status, 204);
  await refused;
  assert.equal((await login('new-password')).status, 200);
});
