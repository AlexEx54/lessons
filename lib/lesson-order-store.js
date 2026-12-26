'use strict';

const crypto = require('node:crypto');
const { immediateTransaction } = require('./db.js');
const { LEVELS, ageLabel, isAgeGroup } = require('./learner-profile.js');
const { prepareRelease } = require('./draft-release.js');
const { publicationForDraft } = require('./library-store.js');
const { markNotificationsReadForAll, notify } = require('./notification-store.js');
const { CLIENT_ID_PATTERN, addMessage, notifyAdmins } = require('./support-store.js');
const { addTeacherLesson, filesPrefix } = require('./teacher-lesson-store.js');

const MAX_WISHES_LENGTH = 1500;
const PERIOD_DAYS = 30;
const PERIOD_MS = PERIOD_DAYS * 24 * 60 * 60 * 1000;
// Lessons are made by hand, so the number of orders in a period is limited by the tariff.
const LIMITS = Object.freeze({ trial: 3, active: 15, expired: 0 });

const dayFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' });

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode });
}

// Why the teacher cannot order now, and the words for a link to the subscription if it would help.
function blockedReason({ status, limit, renewal, oldest }) {
  if (status === 'expired') {
    return {
      text: `Заказ уроков доступен с подпиской: до ${LIMITS.active} уроков в месяц.`,
      action: renewal ? 'Продлить подписку' : 'Оформить подписку',
    };
  }
  if (status === 'trial') {
    return {
      text: `Вы уже заказали ${limit} урока, это максимум на пробном периоде. С подпиской можно заказывать до ${LIMITS.active} уроков в месяц.`,
      action: 'Оформить подписку',
    };
  }
  const nextDay = dayFormat.format(new Date(Date.parse(oldest) + PERIOD_MS));
  return { text: `Вы заказали ${limit} уроков за последние ${PERIOD_DAYS} дней. Следующий можно заказать ${nextDay}.`, action: null };
}

// Admins have no tariff and get the limit of a subscription.
function orderQuota(teacher, database) {
  const status = teacher.tariff?.status ?? 'active';
  const limit = LIMITS[status];
  const since = new Date(Date.now() - PERIOD_MS).toISOString();
  const { used, oldest } = database.prepare(`
    SELECT COUNT(*) AS used, MIN(created_at) AS oldest FROM lesson_orders WHERE teacher_id = ? AND created_at > ?
  `).get(teacher.id, since);
  const left = Math.max(0, limit - used);
  const renewal = Boolean(teacher.tariff?.subscriptionEndsAt);
  return { status, limit, left, blocked: left ? null : blockedReason({ status, limit, renewal, oldest }) };
}

function readOrder({ clientId, level, age, wishes, notifyByEmail }) {
  if (typeof clientId !== 'string' || !CLIENT_ID_PATTERN.test(clientId)) fail('Некорректный идентификатор отправки.');
  if (!LEVELS.includes(level)) fail('Выберите уровень.');
  if (!isAgeGroup(age)) fail('Выберите возраст.');
  const text = typeof wishes === 'string' ? wishes.trim() : '';
  if (!text) fail('Расскажите, каким должен быть урок.');
  if (text.length > MAX_WISHES_LENGTH) fail(`Описание должно быть не длиннее ${MAX_WISHES_LENGTH} символов.`);
  return { clientId, level, age, wishes: text, notifyByEmail: notifyByEmail === true };
}

function orderText({ id, level, age, wishes, notifyByEmail }) {
  return [
    `Заказ урока №${id}`,
    `${level}, ${ageLabel(age)}`,
    ...(notifyByEmail ? ['Сообщить на почту, когда будет готов'] : []),
    '',
    wishes,
  ].join('\n');
}

const orderKey = id => `lesson-order:${id}`;
const isSame = (saved, order) => saved.level === order.level && saved.age === order.age && saved.wishes === order.wishes
  && Boolean(saved.notify_by_email) === order.notifyByEmail;

// Stores the order and puts it into the teacher's support thread, where admins see it and can ask about details.
// Repeating a send with the same clientId stores nothing new; `changed` tells that the repeated order differs from the
// saved one: the teacher edited it, not knowing that the first send had arrived.
function createLessonOrder(teacher, input, database) {
  const order = readOrder(input ?? {});
  return immediateTransaction(database, () => {
    const saved = database.prepare('SELECT * FROM lesson_orders WHERE teacher_id = ? AND client_id = ?').get(teacher.id, order.clientId);
    if (saved) return { created: false, changed: !isSame(saved, order), quota: orderQuota(teacher, database) };
    const { blocked } = orderQuota(teacher, database);
    if (blocked) fail(blocked.text, 409);
    const { lastInsertRowid: id } = database.prepare(`
      INSERT INTO lesson_orders (teacher_id, client_id, level, age, wishes, notify_by_email, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(teacher.id, order.clientId, order.level, order.age, order.wishes, Number(order.notifyByEmail), new Date().toISOString());
    const text = orderText({ id, ...order });
    addMessage({ teacherId: teacher.id, sender: 'teacher', authorId: teacher.id, orderId: id }, { clientId: order.clientId, text }, database);
    notifyAdmins(teacher, { type: 'lesson_order', subjectKey: orderKey(id), text }, database);
    return { created: true, changed: false, id, text, quota: orderQuota(teacher, database) };
  });
}

const OPEN_ORDERS = `SELECT o.*, u.display_name, u.email FROM lesson_orders o JOIN users u ON u.id = o.teacher_id
  WHERE o.delivered_at IS NULL`;

// The orders still to be made, the oldest first.
function listOpenOrders(database) {
  return database.prepare(`${OPEN_ORDERS} ORDER BY o.id`).all().map(row => ({
    id: row.id,
    teacherName: row.display_name || row.email,
    level: row.level,
    age: row.age,
    ageLabel: ageLabel(row.age),
    wishes: row.wishes,
    createdAt: row.created_at,
  }));
}

function requireOpenOrder(id, database) {
  return database.prepare(`${OPEN_ORDERS} AND o.id = ?`).get(id) ?? fail('Заказ не найден или уже выполнен. Закройте окно и откройте его снова.', 409);
}

// Puts the lesson of a draft into «Мои материалы» of the teacher who ordered it and tells them in the bell and the
// support thread. `input` is the draft and the card of the lesson, as for a publication.
async function deliverLessonOrder(orderId, admin, input, files) {
  const { database } = files;
  requireOpenOrder(orderId, database);
  if (typeof input?.draftId !== 'string') fail('Не указан черновик.');
  const release = await prepareRelease(input.draftId, admin.id, input, publicationForDraft(input.draftId, database)?.cover, files);
  return immediateTransaction(database, () => {
    const order = requireOpenOrder(orderId, database);
    const lessonId = crypto.randomUUID();
    const lesson = addTeacherLesson(lessonId, release(name => `${filesPrefix(lessonId)}${name}`), { ownerId: order.teacher_id }, database);
    if ((lesson.level !== order.level || lesson.age !== order.age) && input.allowOtherProfile !== true) {
      fail('Уровень или возраст урока не такие, как в заказе. Подтвердите, что всё равно хотите его отдать.', 409);
    }
    database.prepare('UPDATE lesson_orders SET delivered_at = ?, teacher_lesson_id = ? WHERE id = ?')
      .run(new Date().toISOString(), lessonId, orderId);
    addMessage({ teacherId: order.teacher_id, sender: 'support', authorId: admin.id, orderId }, {
      clientId: crypto.randomUUID(),
      text: `Урок по заказу №${orderId} готов: «${lesson.title}». Он уже ждёт вас в разделе «Мои материалы».`,
    }, database);
    markNotificationsReadForAll('lesson_order', orderKey(orderId), database);
    notify(order.teacher_id, { type: 'lesson_ready', subjectKey: orderKey(orderId), payload: { lessonId, title: lesson.title } }, database);
    return {
      lessonId,
      title: lesson.title,
      cover: lesson.cover,
      teacherName: order.display_name || order.email,
      email: order.notify_by_email ? order.email : null,
    };
  });
}

module.exports = { MAX_WISHES_LENGTH, createLessonOrder, deliverLessonOrder, listOpenOrders, orderKey, orderQuota };
