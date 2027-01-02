'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { openDatabase } = require('../lib/db.js');
const { createLessonOrder, orderQuota } = require('../lib/lesson-order-store.js');
const { listNotifications } = require('../lib/notification-store.js');
const { createSession } = require('../lib/session-store.js');
const { listSupportMessages } = require('../lib/support-store.js');
const { createUser, findUserById, publicUser } = require('../lib/user-store.js');
const { startServer } = require('./helpers/server.js');
const { startSmtp } = require('./smtp.js');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const account = (db, name, role = 'teacher') => createUser({ email: `${name}@example.com`, displayName: name, passwordHash: '', role }, db);
const reload = (db, user) => publicUser(findUserById(user.id, db));
const order = fields => ({ clientId: randomUUID(), level: 'A2', age: '12-14', wishes: 'Урок про Minecraft', notifyByEmail: true, ...fields });
const count = db => db.prepare('SELECT COUNT(*) AS n FROM lesson_orders').get().n;

test('an order is stored once and reaches the support thread and the bell of admins', () => {
  const db = openDatabase(':memory:');
  const admin = account(db, 'admin', 'admin');
  const teacher = reload(db, account(db, 'anna'));
  const input = order({ wishes: '  Урок про Minecraft\nи говорение ' });

  const { created, quota } = createLessonOrder(teacher, input, db);
  assert.equal(created, true);
  assert.deepEqual(quota, { status: 'trial', limit: 3, left: 2, blocked: null });
  const [saved] = db.prepare('SELECT * FROM lesson_orders').all();
  assert.deepEqual([saved.level, saved.age, saved.wishes, saved.notify_by_email], ['A2', '12-14', 'Урок про Minecraft\nи говорение', 1]);

  const again = createLessonOrder(teacher, input, db);
  assert.deepEqual([again.created, again.changed], [false, false]);
  assert.equal(again.quota.left, 2);
  assert.equal(count(db), 1);

  // Edited after the first send had arrived: the saved order stays, and the answer says so.
  for (const fields of [{ wishes: 'Другое' }, { level: 'B1' }, { age: '9-11' }, { notifyByEmail: false }]) {
    assert.deepEqual(createLessonOrder(teacher, { ...input, ...fields }, db).changed, true, JSON.stringify(fields));
  }
  assert.equal(db.prepare('SELECT wishes FROM lesson_orders').get().wishes, saved.wishes);

  const messages = listSupportMessages(teacher.id, {}, db);
  assert.deepEqual(messages.map(message => message.text),
    [`Заказ урока №${saved.id}\nA2, 12–14 лет\nСообщить на почту, когда будет готов\n\nУрок про Minecraft\nи говорение`]);
  const [bell] = listNotifications(admin.id, db).notifications;
  assert.equal(bell.type, 'lesson_order');
  assert.match(bell.payload.preview, /^Заказ урока №1 A2/);
  createLessonOrder(teacher, order({ notifyByEmail: false }), db);
  assert.doesNotMatch(listSupportMessages(teacher.id, {}, db)[1].text, /почту/);
});

test('a wrong order is refused and leaves nothing behind', () => {
  const db = openDatabase(':memory:');
  const teacher = reload(db, account(db, 'anna'));
  const wrong = [{ clientId: 'x' }, { level: 'A7' }, { age: '5' }, { wishes: '  ' }, { wishes: 'а'.repeat(1501) }, { wishes: 7 }];
  for (const fields of wrong) assert.throws(() => createLessonOrder(teacher, order(fields), db), { statusCode: 400 });
  assert.throws(() => createLessonOrder(teacher, null, db), { statusCode: 400 });
  assert.equal(count(db), 0);
  // The longest order still fits into a message.
  assert.equal(createLessonOrder(teacher, order({ wishes: 'а'.repeat(1500) }), db).created, true);
});

test('the tariff limits the orders of the last 30 days', () => {
  const db = openDatabase(':memory:');
  let teacher = reload(db, account(db, 'anna'));
  for (let i = 0; i < 3; i += 1) createLessonOrder(teacher, order(), db);
  assert.throws(() => createLessonOrder(teacher, order(), db), { statusCode: 409, message: /максимум на пробном периоде/ });
  assert.equal(orderQuota(teacher, db).blocked.action, 'Оформить подписку');

  db.prepare("UPDATE users SET subscription_ends_at = '2099-01-01T00:00:00.000Z' WHERE id = ?").run(teacher.id);
  teacher = reload(db, teacher);
  assert.equal(orderQuota(teacher, db).left, 12);
  for (let i = 0; i < 12; i += 1) createLessonOrder(teacher, order(), db);
  const { blocked } = orderQuota(teacher, db);
  assert.match(blocked.text, /^Вы заказали 15 уроков за последние 30 дней\. Следующий можно заказать \d+ [а-я]+\.$/);
  assert.equal(blocked.action, null);
  db.prepare("UPDATE lesson_orders SET created_at = '2020-01-01T00:00:00.000Z' WHERE id <= 5").run();
  assert.equal(orderQuota(teacher, db).left, 5);

  db.prepare("UPDATE users SET created_at = '2020-01-01T00:00:00.000Z', subscription_ends_at = '2020-06-01T00:00:00.000Z' WHERE id = ?").run(teacher.id);
  teacher = reload(db, teacher);
  assert.equal(orderQuota(teacher, db).blocked.action, 'Продлить подписку');
  assert.throws(() => createLessonOrder(teacher, order(), db), { statusCode: 409, message: /доступен с подпиской/ });
  assert.equal(orderQuota(reload(db, account(db, 'admin', 'admin')), db).limit, 15);
});

test('an order over HTTP is answered at once and writes to active admins only', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-orders-'));
  const databasePath = path.join(directory, 'app.sqlite');
  const db = openDatabase(databasePath);
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const smtp = await startSmtp(t);
  const base = await startServer(t, path.join(directory, 'drafts'), databasePath, smtp.env);
  account(db, 'admin', 'admin');
  const former = account(db, 'former', 'admin');
  db.prepare("UPDATE users SET status = 'blocked' WHERE id = ?").run(former.id);
  const teacher = account(db, 'anna');
  const headers = { Cookie: `teach_session=${createSession(teacher.id, db).token}`, 'Content-Type': 'application/json' };
  const post = body => fetch(`${base}/api/lesson-orders`, { method: 'POST', headers, body: JSON.stringify(body) });

  assert.equal((await fetch(`${base}/api/lesson-orders`)).status, 401);
  assert.equal((await (await fetch(`${base}/api/lesson-orders`, { headers })).json()).quota.left, 3);
  assert.equal((await post(order({ level: '' }))).status, 400);

  const mail = once(smtp, 'mail');
  const input = order();
  const response = await post(input);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { quota: { status: 'trial', limit: 3, left: 2, blocked: null }, changed: false });
  const [{ recipients, text }] = await mail;
  assert.deepEqual(recipients, ['admin@example.com']);
  assert.match(text, /Заказ урока №1[^]*Урок про Minecraft[^]*anna, anna@example\.com/);

  assert.equal((await post(input)).status, 200);
  // A mail server that refuses the letter does not lose the order.
  smtp.reject = true;
  const rejected = once(smtp, 'rejected');
  assert.equal((await post(order())).status, 201);
  await rejected;
  assert.equal(smtp.messages.length, 1);
  assert.equal(count(db), 2);

  for (const [address, button] of [['/app', /data-lesson-order-open/], ['/my-lessons', /data-lesson-order-open/], ['/library.html', /id="order-missing"/]]) {
    const html = await (await fetch(base + address, { headers })).text();
    assert.equal(html.match(/id="lesson-order"/g)?.length, 1, address);
    assert.match(html, button);
    assert.match(html, /<small>anna@example\.com<\/small>/);
    assert.ok(html.indexOf('/assets/choice-chips.js') < html.indexOf('/assets/lesson-order.js'));
  }
  assert.doesNotMatch(await (await fetch(`${base}/classes`, { headers })).text(), /lesson-order/);
});

const FREE = { status: 'trial', limit: 3, left: 3, blocked: null };

async function openWindow(answer, { calm = true } = {}) {
  const html = `<button data-lesson-order-open></button>${read('lib/lesson-order.html')}`;
  const { window } = new JSDOM(`<body>${html}</body>`, { url: 'http://localhost/my-lessons', runScripts: 'outside-only', pretendToBeVisual: true });
  const requests = [];
  Object.assign(window.HTMLDialogElement.prototype, {
    showModal() { this.open = true; },
    close() { this.open = false; this.dispatchEvent(new window.Event('close')); },
  });
  window.matchMedia = () => ({ matches: calm });
  window.fetch = async (url, { method = 'GET', body } = {}) => {
    if (method === 'POST') requests.push(JSON.parse(body));
    const { status = 200, ...payload } = answer(method);
    return { ok: status < 400, status, json: async () => payload };
  };
  window.eval(read('assets/choice-chips.js'));
  window.eval(read('assets/lesson-order.js'));
  const { document } = window;
  const byId = id => document.getElementById(id);
  const page = {
    window, document, byId, requests,
    message: byId('lesson-order-message'),
    error: () => byId('lesson-order-error').textContent,
    open() { document.querySelector('[data-lesson-order-open]').click(); return settle(); },
    choose(group, value) { byId(group).querySelector(`[data-value="${value}"]`).click(); },
    write(text) { byId('lesson-order-wishes').value = text; byId('lesson-order-wishes').dispatchEvent(new window.Event('input')); },
    submit() { byId('lesson-order-form').dispatchEvent(new window.Event('submit', { cancelable: true })); return settle(); },
  };
  await settle();
  return page;
}

test('the window asks for every field, then sends the order and tells what happens next', async () => {
  const answers = [{ status: 500, error: 'Не вышло.' }, { quota: { ...FREE, left: 2 } }, { quota: { ...FREE, left: 1 } }];
  const page = await openWindow(method => (method === 'POST' ? answers.shift() : { quota: FREE }));
  await page.open();
  assert.match(page.byId('lesson-order-quota').textContent, /Бесплатно\. Осталось заказов: 3 из 3/);
  await page.submit();
  assert.equal(page.error(), 'Выберите уровень.');
  page.choose('lesson-order-level', 'B1');
  await page.submit();
  assert.equal(page.error(), 'Выберите возраст.');
  page.choose('lesson-order-age', 'adults');
  await page.submit();
  assert.equal(page.error(), 'Расскажите, каким должен быть урок.');
  assert.equal(page.requests.length, 0);

  page.write(' Собеседование ');
  await page.submit();
  assert.equal(page.error(), 'Не вышло.');
  assert.equal(page.byId('lesson-order-wishes').value, ' Собеседование ');
  await page.submit();
  assert.equal(page.requests[0].clientId, page.requests[1].clientId);
  assert.deepEqual({ ...page.requests[1], clientId: null },
    { clientId: null, level: 'B1', age: 'adults', wishes: 'Собеседование', notifyByEmail: true });
  assert.equal(page.message.hidden, false);
  assert.match(page.message.textContent, /Заказ принят![^]*напишем вам на почту/);
  assert.equal(page.message.querySelector('a').hidden, true);

  // The next order starts from an empty form and is another one.
  page.byId('lesson-order').close();
  await page.open();
  assert.equal(page.message.hidden, true);
  assert.equal(page.byId('lesson-order-wishes').value, '');
  page.choose('lesson-order-level', 'A1');
  page.choose('lesson-order-age', '9-11');
  page.write('Животные');
  page.byId('lesson-order-notify').checked = false;
  await page.submit();
  assert.notEqual(page.requests[2].clientId, page.requests[1].clientId);
  assert.doesNotMatch(page.message.textContent, /на почту/);
});

test('an order edited after a lost answer is not shown as accepted with the edits', async () => {
  const page = await openWindow(method => (method === 'POST' ? { quota: { ...FREE, left: 2 }, changed: true } : { quota: FREE }));
  await page.open();
  page.choose('lesson-order-level', 'B1');
  page.choose('lesson-order-age', 'adults');
  page.write('Новый текст');
  await page.submit();
  assert.match(page.message.textContent, /Заказ уже у нас[^]*до ваших правок[^]*чат поддержки/);
  assert.doesNotMatch(page.message.textContent, /Заказ принят/);
  // The text is kept, and sending it once more makes an order of its own.
  page.byId('lesson-order').close();
  await page.open();
  assert.equal(page.byId('lesson-order-wishes').value, 'Новый текст');
  await page.submit();
  assert.notEqual(page.requests[1].clientId, page.requests[0].clientId);
});

test('a search fills the form, and the next one replaces it unless the teacher has added words', async () => {
  const page = await openWindow(() => ({ quota: FREE }));
  const wishes = page.byId('lesson-order-wishes');
  const search = draft => { page.window.LessonOrder.openWith(draft); return settle(); };
  const filled = () => ['lesson-order-level', 'lesson-order-age'].map(id => page.window.ChoiceChips.value(page.byId(id))).concat(wishes.value);
  await search({ level: 'A2', age: '12-14', wishes: 'Ищу урок: космос. ' });
  assert.deepEqual(filled(), ['A2', '12-14', 'Ищу урок: космос. ']);
  assert.equal(page.document.activeElement, wishes);
  assert.equal(wishes.selectionStart, wishes.value.length);

  page.byId('lesson-order').close();
  await search({ level: 'B1', age: null, wishes: '' });
  assert.deepEqual(filled(), ['B1', null, '']);

  await search({ level: null, age: null, wishes: 'Ищу урок: еда. ' });
  page.choose('lesson-order-level', 'C1');
  page.write('Ищу урок: еда. Побольше игр');
  page.byId('lesson-order').close();
  await search({ level: 'A1', age: '9-11', wishes: 'Ищу урок: спорт. ' });
  assert.deepEqual(filled(), ['C1', null, 'Ищу урок: еда. Побольше игр']);
});

test('the level and age chosen in a filled form stay when it is opened from the search again', async () => {
  const page = await openWindow(() => ({ quota: FREE }));
  const search = () => { page.window.LessonOrder.openWith({ wishes: 'Ищу урок: космос. ' }); return settle(); };
  await search();
  page.choose('lesson-order-level', 'B1');
  page.choose('lesson-order-age', 'adults');
  page.byId('lesson-order').close();
  await search();
  assert.deepEqual(['lesson-order-level', 'lesson-order-age'].map(id => page.window.ChoiceChips.value(page.byId(id))), ['B1', 'adults']);
});

test('after a lost answer the same search repeats the order, another one makes its own', async () => {
  const page = await openWindow(method => (method === 'POST' ? { status: 500, error: 'Не вышло.' } : { quota: FREE }));
  for (const topic of ['космос', 'космос', 'еда']) {
    page.window.LessonOrder.openWith({ level: 'B1', age: 'adults', wishes: `Ищу урок: ${topic}. ` });
    await settle();
    await page.submit();
    page.byId('lesson-order').close();
  }
  const [first, again, other] = page.requests.map(request => request.clientId);
  assert.equal(again, first);
  assert.notEqual(other, first);
});

test('a teacher who cannot order sees why and a way to the subscription', async () => {
  const blocked = { text: 'Заказ уроков доступен с подпиской.', action: 'Оформить подписку' };
  const page = await openWindow(() => ({ quota: { status: 'expired', limit: 0, left: 0, blocked } }));
  await page.open();
  assert.equal(page.byId('lesson-order-form').hidden, true);
  assert.match(page.message.textContent, /доступен с подпиской/);
  assert.equal(page.message.querySelector('a').textContent, 'Оформить подписку');
  assert.equal(page.message.querySelector('a').hidden, false);
});

test('examples are typed only in the empty field of the open window', async () => {
  const page = await openWindow(() => ({ quota: FREE }), { calm: false });
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const typed = () => page.byId('lesson-order-wishes').placeholder;
  assert.equal(typed(), '');
  await page.open();
  await wait(200);
  const start = typed();
  assert.ok(start.length > 1 && 'Ученик обожает Minecraft'.startsWith(start), start);
  page.write('М');
  const stopped = typed();
  await wait(100);
  assert.equal(typed(), stopped);
  page.write('');
  await wait(100);
  assert.notEqual(typed(), stopped);
  page.byId('lesson-order').close();
  const closed = typed();
  await wait(100);
  assert.equal(typed(), closed);

  const calm = await openWindow(() => ({ quota: FREE }));
  await calm.open();
  assert.match(calm.byId('lesson-order-wishes').placeholder, /^Ученик обожает Minecraft.*говорения$/);
});
