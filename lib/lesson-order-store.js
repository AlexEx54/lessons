'use strict';

const { immediateTransaction } = require('./db.js');
const { LEVELS, ageLabel, isAgeGroup } = require('./learner-profile.js');
const { CLIENT_ID_PATTERN, addTeacherMessage } = require('./support-store.js');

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

// Stores the order and puts it into the teacher's support thread, where admins see it and can ask about details.
// Repeating a send with the same clientId stores nothing new.
function createLessonOrder(teacher, input, database) {
  const order = readOrder(input ?? {});
  return immediateTransaction(database, () => {
    const repeated = database.prepare('SELECT 1 FROM lesson_orders WHERE teacher_id = ? AND client_id = ?').get(teacher.id, order.clientId);
    if (repeated) return { created: false, quota: orderQuota(teacher, database) };
    const { blocked } = orderQuota(teacher, database);
    if (blocked) fail(blocked.text, 409);
    const { lastInsertRowid: id } = database.prepare(`
      INSERT INTO lesson_orders (teacher_id, client_id, level, age, wishes, notify_by_email, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(teacher.id, order.clientId, order.level, order.age, order.wishes, Number(order.notifyByEmail), new Date().toISOString());
    const text = orderText({ id, ...order });
    addTeacherMessage(teacher, { clientId: order.clientId, text }, database);
    return { created: true, id, text, quota: orderQuota(teacher, database) };
  });
}

module.exports = { MAX_WISHES_LENGTH, createLessonOrder, orderQuota };
