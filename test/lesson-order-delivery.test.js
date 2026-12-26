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
const { completeLessonDraft, createLessonDraft } = require('../lib/lesson-draft-store.js');
const { createLessonOrder, deliverLessonOrder, listOpenOrders } = require('../lib/lesson-order-store.js');
const { findLibraryLesson, publishLesson } = require('../lib/library-store.js');
const { lessonReadyLetter } = require('../lib/lesson-ready-letter.js');
const { mediaPath } = require('../lib/media-store.js');
const { listNotifications } = require('../lib/notification-store.js');
const { createSession } = require('../lib/session-store.js');
const { listSupportMessages, listSupportThreads } = require('../lib/support-store.js');
const { deleteTeacherLesson, findTeacherLesson, hasTeacherLessonFile, listTeacherLessons } = require('../lib/teacher-lesson-store.js');
const { createUser, findUserById, publicUser } = require('../lib/user-store.js');
const { startServer } = require('./helpers/server.js');
const { startSmtp } = require('./smtp.js');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const coverUpload = { type: 'image/png', data: fs.readFileSync(path.join(__dirname, '../assets/images/lesson-travel.png')).toString('base64') };

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'order-delivery-'));
  const databasePath = path.join(directory, 'app.sqlite');
  const database = openDatabase(databasePath);
  t.after(() => { database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const draftAssetsDirectory = path.join(directory, 'drafts'), mediaDirectory = path.join(directory, 'media');
  const account = (name, role = 'teacher') => publicUser(findUserById(
    createUser({ email: `${name}@example.com`, displayName: name, passwordHash: '', role }, database).id, database));
  const admin = account('admin', 'admin'), anna = account('anna'), boris = account('boris');
  const { id } = createLessonDraft({ ownerAdminId: admin.id, topic: 'Comics', template: 'template-1', ageGroup: '12-14', level: 'A2' }, database);
  const audio = `${randomUUID()}.mp3`;
  fs.mkdirSync(path.join(draftAssetsDirectory, id), { recursive: true });
  fs.writeFileSync(path.join(draftAssetsDirectory, id, audio), 'audio-test-data');
  const content = { meta: { title: 'Comics' }, stages: [{ id: 'listening', content: [{ id: 'audio', type: 'audioPlayer', audioSrc: `/api/lesson-draft-assets/${id}/${audio}` }] }] };
  const draft = completeLessonDraft(id, admin.id, content, database);
  const order = (teacher, fields) => createLessonOrder(teacher,
    { clientId: randomUUID(), level: 'A2', age: '12-14', wishes: 'Комиксы', notifyByEmail: true, ...fields }, database).id;
  const input = { draftId: id, expectedUpdatedAt: draft.updatedAt, title: 'Superhero comics', description: 'About heroes', grammarPoint: 'will-future',
    topic: 'Комиксы', season: null, duration: '45 мин', skills: ['Speaking'], coverUpload };
  return { directory, databasePath, database, admin, anna, boris, order, input, files: { database, draftAssetsDirectory, mediaDirectory } };
}

test('a draft becomes a lesson of the teacher who ordered it and closes the order', async t => {
  const { database, admin, anna, boris, order, input, files } = fixture(t);
  const first = order(anna), second = order(boris, { notifyByEmail: false });
  assert.deepEqual(listOpenOrders(database).map(item => [item.id, item.teacherName, item.level, item.ageLabel, item.wishes]),
    [[first, 'anna', 'A2', '12–14 лет', 'Комиксы'], [second, 'boris', 'A2', '12–14 лет', 'Комиксы']]);

  const delivery = await deliverLessonOrder(first, admin, input, files);
  assert.deepEqual(delivery, { lessonId: delivery.lessonId, title: 'Superhero comics', cover: delivery.cover, teacherName: 'anna', email: 'anna@example.com' });
  const lesson = findTeacherLesson(delivery.lessonId, anna.id, database);
  assert.equal(delivery.cover, lesson.cover);
  assert.deepEqual([lesson.title, lesson.age, lesson.level, lesson.grammar_point, lesson.topic, lesson.source_lesson_id, lesson.content.meta.title],
    ['Superhero comics', '12-14', 'A2', 'will-future', 'Комиксы', null, 'Superhero comics']);
  for (const address of [lesson.cover, lesson.content.stages[0].content[0].audioSrc]) {
    const [, id, name] = address.match(/^\/api\/teacher-lessons\/([^/]+)\/assets\/(.+)$/);
    assert.equal(id, lesson.id);
    assert.ok(fs.existsSync(mediaPath(files.mediaDirectory, name)));
    assert.equal(hasTeacherLessonFile(id, name, anna.id, database), true);
    assert.equal(hasTeacherLessonFile(id, name, boris.id, database), false);
  }
  assert.equal(listTeacherLessons(boris.id, database).length, 0);
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM library_lessons').get().n, 0);

  // The bell leads to the lesson, the thread no longer waits for support.
  const { notifications, unreadCount } = listNotifications(anna.id, database);
  assert.equal(unreadCount, 1);
  assert.deepEqual([notifications[0].type, notifications[0].payload], ['lesson_ready', { lessonId: lesson.id, title: 'Superhero comics' }]);
  assert.match(listSupportMessages(anna.id, {}, database).at(-1).text, new RegExp(`^Урок по заказу №${first} готов: «Superhero comics»`));
  assert.deepEqual(listSupportThreads(database).map(thread => [thread.teacherName, thread.waiting]), [['boris', true], ['anna', false]]);
  assert.deepEqual(listNotifications(admin.id, database).notifications.filter(item => !item.read).map(item => item.payload.teacherName), ['boris']);

  await assert.rejects(deliverLessonOrder(first, admin, input, files), { statusCode: 409, message: /уже выполнен/ });
  assert.equal(listTeacherLessons(anna.id, database).length, 1);
  assert.equal((await deliverLessonOrder(second, admin, input, files)).email, null);
  // The teacher may delete the lesson: the order does not open again.
  deleteTeacherLesson(lesson.id, anna.id, database);
  assert.deepEqual(listOpenOrders(database), []);
});

test('a refused delivery leaves the order open and gives nothing', async t => {
  const { database, admin, anna, order, input, files } = fixture(t);
  const id = order(anna);
  const attempt = fields => deliverLessonOrder(id, admin, { ...input, ...fields }, files);
  await assert.rejects(attempt({ title: ' ' }), { statusCode: 400 });
  await assert.rejects(attempt({ coverUpload: null }), { message: 'Загрузите обложку урока.' });
  await assert.rejects(attempt({ expectedUpdatedAt: 'old' }), { statusCode: 409 });
  await assert.rejects(attempt({ draftId: undefined }), { statusCode: 400 });
  await assert.rejects(attempt({ draftId: randomUUID() }), { statusCode: 404 });
  await assert.rejects(deliverLessonOrder(999, admin, input, files), { statusCode: 409 });
  // The draft changes while its files are being written.
  const late = attempt({});
  database.prepare("UPDATE lesson_drafts SET updated_at = 'changed'").run();
  await assert.rejects(late, { statusCode: 409, message: /Черновик изменился/ });
  assert.equal(listOpenOrders(database).length, 1);
  assert.equal(listTeacherLessons(anna.id, database).length, 0);
  assert.equal(listNotifications(anna.id, database).notifications.length, 0);
});

test('a published draft gives its library cover to the teacher and stays in the library', async t => {
  const { database, admin, anna, order, input, files } = fixture(t);
  const published = await publishLesson(input.draftId, admin.id, { ...input, category: 'Speaking', expectedRevision: 0 },
    database, files.draftAssetsDirectory, files.mediaDirectory);
  const { lessonId } = await deliverLessonOrder(order(anna), admin, { ...input, coverUpload: undefined, cover: published.cover }, files);
  const { cover } = findTeacherLesson(lessonId, anna.id, database);
  assert.equal(cover, published.cover.replace(`/api/library/${published.id}/`, `/api/teacher-lessons/${lessonId}/`));
  assert.equal(findLibraryLesson(published.id, database).revision, 1);
});

test('only an admin delivers over HTTP and the letter goes only to a teacher who asked for it', async t => {
  const { databasePath, database, admin, anna, boris, order, input, files } = fixture(t);
  const smtp = await startSmtp(t);
  const base = await startServer(t, files.draftAssetsDirectory, databasePath, smtp.env);
  const headers = user => ({ Cookie: `teach_session=${createSession(user.id, database).token}`, 'Content-Type': 'application/json' });
  const deliver = (user, id, body = input) => fetch(`${base}/api/lesson-orders/${id}/delivery`, { method: 'POST', headers: headers(user), body: JSON.stringify(body) });
  const quiet = order(boris, { notifyByEmail: false }), asked = order(anna);

  assert.equal((await fetch(`${base}/api/lesson-orders/open`, { headers: headers(anna) })).status, 403);
  assert.equal((await deliver(anna, asked)).status, 403);
  assert.equal((await (await fetch(`${base}/api/lesson-orders/open`, { headers: headers(admin) })).json()).orders.length, 2);
  assert.equal((await deliver(admin, asked, null)).status, 400);

  const silent = await deliver(admin, quiet);
  assert.equal(silent.status, 200);
  assert.equal((await silent.json()).delivery.emailed, false);
  const mail = once(smtp, 'mail');
  const { delivery } = await (await deliver(admin, asked)).json();
  assert.equal(delivery.emailed, true);
  assert.equal(delivery.email, undefined);
  const [{ recipients, text, source }] = await mail;
  assert.deepEqual(recipients, ['anna@example.com']);
  assert.match(text, new RegExp(`«Superhero comics»[^]*https://www\\.easyclass-edu\\.ru/my-lessons/${delivery.lessonId}`));
  assert.equal(smtp.messages.length, 1);
  assert.match(source, /Content-Type: text\/html/);
  assert.match(source, /Content-Id: <logo>/i);
  assert.match(source, /Content-Id: <cover>/i);

  const { lesson } = await (await fetch(`${base}/api/teacher-lessons/${delivery.lessonId}`, { headers: headers(anna) })).json();
  assert.equal((await fetch(base + lesson.cover, { headers: headers(anna) })).status, 200);
  assert.equal((await fetch(base + lesson.cover, { headers: headers(boris) })).status, 404);
});

test('the letter shows the cover and opens the lesson, and does without a cover it cannot read', async t => {
  const { admin, anna, order, input, files } = fixture(t);
  const title = 'Heroes <b> & "villains"';
  const lesson = await deliverLessonOrder(order(anna), admin, { ...input, title }, files);
  const address = `https://www.easyclass-edu.ru/my-lessons/${lesson.lessonId}`;
  const letter = await lessonReadyLetter(lesson, address, files.mediaDirectory);
  const { document } = new JSDOM(letter.html).window;
  assert.ok(letter.text.includes(`«${title}»`) && letter.text.includes(address));
  assert.ok(document.body.textContent.includes(`«${title}»`), 'the title is shown as text');
  assert.deepEqual([...document.querySelectorAll('a')].map(link => [link.href, link.textContent]), [[address, ''], [address, 'Открыть урок']]);
  assert.deepEqual([...document.images].map(image => image.getAttribute('src')), letter.attachments.map(({ cid }) => `cid:${cid}`));
  const cover = letter.attachments.find(({ cid }) => cid === 'cover').content;
  assert.equal(cover.subarray(0, 3).toString('hex'), 'ffd8ff', 'JPEG');

  t.mock.method(console, 'error', () => {});
  const plain = await lessonReadyLetter({ ...lesson, cover: '/assets/images/old.png' }, address, files.mediaDirectory);
  assert.deepEqual(plain.attachments.map(({ cid }) => cid), ['logo']);
  assert.doesNotMatch(plain.html, /cid:cover/);
});

const PROGRAM = { grammar: [{ key: 'will-future', level: 'A2', title: 'Will', hint: 'future' }], seasons: [] };
const DRAFT = { id: 'draft', status: 'review', topic: 'Comics', updatedAt: 'now', ageLabel: '12–14 лет', level: 'A2', content: { meta: { title: 'Comics', description: 'About heroes' } },
  publication: { id: 'lib', title: 'Comics', description: 'About heroes', category: 'Speaking', grammar_point: 'will-future', topic: 'Комиксы', season: null,
    duration: '45 мин', cover: '/cover.webp', skills: ['Speaking'], revision: 2, is_published: true } };

async function openWindow(config, orders = []) {
  const { window } = new JSDOM('<body><button>Открыть</button></body>', { url: 'http://localhost/lesson-drafts', runScripts: 'outside-only' });
  Object.assign(window.HTMLDialogElement.prototype, { showModal() { this.open = true; }, close() { this.open = false; } });
  const sent = [];
  window.fetch = async (url, { method = 'GET', body } = {}) => {
    if (method !== 'GET') sent.push([method, url, JSON.parse(body)]);
    const answer = url.endsWith('lesson-program.json') ? PROGRAM
      : url === '/api/lesson-orders/open' ? { orders }
      : url.endsWith('/delivery') ? { delivery: { lessonId: 'new', title: 'Comics', teacherName: 'Анна', emailed: true } }
      : url.endsWith('/publication') ? { publication: { ...DRAFT.publication, is_published: method === 'POST' } }
      : { draft: structuredClone(DRAFT) };
    return { ok: true, status: 200, json: async () => answer };
  };
  window.eval(read('assets/lesson-publication.js'));
  await window.LessonPublication.open('draft', config);
  const find = selector => window.document.querySelector(`.publication-dialog ${selector}`);
  return {
    window, sent, find,
    hidden: selector => find(selector).hidden,
    text: selector => find(selector).textContent,
    async submit() { find('[data-submit]').click(); await new Promise(resolve => setTimeout(resolve, 0)); },
  };
}

test('the window gives the lesson to the chosen order', async () => {
  const page = await openWindow({ forOrder: true }, [
    { id: 4, teacherName: 'Анна', level: 'A2', ageLabel: '12–14 лет', wishes: 'Комиксы' },
    { id: 7, teacherName: 'Борис', level: 'B1', ageLabel: 'Взрослые', wishes: 'Работа' },
  ]);
  const select = page.find('[name="order"]');
  assert.deepEqual([...select.options].map(option => option.textContent), ['Выберите заказ', '№4 · Анна · A2, 12–14 лет', '№7 · Борис · B1, Взрослые']);
  assert.equal(page.hidden('[data-category]'), true);
  assert.equal(page.hidden('[data-unpublish]'), true);
  assert.equal(page.hidden('[data-open]'), true);
  await page.submit();
  assert.equal(page.sent.length, 0, 'an order has to be chosen');

  select.value = '4';
  select.dispatchEvent(new page.window.Event('change'));
  assert.equal(page.text('[data-wishes]'), 'Комиксы');
  await page.submit();
  const [[method, url, body]] = page.sent;
  assert.deepEqual([method, url, body.draftId, body.title, body.cover, body.grammarPoint], ['POST', '/api/lesson-orders/4/delivery', 'draft', 'Comics', '/cover.webp', 'will-future']);
  assert.equal(page.hidden('[data-success]'), false);
  assert.match(page.text('[data-success]'), /ЗАКАЗ №4 ВЫПОЛНЕН[^]*Анна увидит урок[^]*Письмо/);
  assert.equal(page.hidden('[data-success-open]'), true);
});

test('without open orders there is nothing to choose, and the library mode is as before', async () => {
  const empty = await openWindow({ forOrder: true });
  assert.equal(empty.text('[name="order"]'), 'Открытых заказов нет');
  await empty.submit();
  assert.equal(empty.sent.length, 0);

  const page = await openWindow({});
  assert.equal(page.hidden('[data-order]'), true);
  assert.equal(page.hidden('[data-category]'), false);
  assert.equal(page.hidden('[data-unpublish]'), false);
  await page.submit();
  assert.deepEqual(page.sent.map(([method, url, body]) => [method, url, body.expectedRevision, body.category]), [['POST', '/api/lesson-drafts/draft/publication', 2, 'Speaking']]);
  assert.match(page.text('[data-success]'), /Урок обновлён![^]*Всё готово к новым занятиям/);
  assert.equal(page.hidden('[data-success-open]'), false);
});
