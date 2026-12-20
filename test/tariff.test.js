'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  TARIFF_PLANS,
  TRIAL_DAYS,
  canScheduleLessons,
  findTariffPlan,
  formatDateRu,
  formatDays,
  formatRubles,
  getSubscriptionEndDate,
  getSubscriptionStartDate,
  getUserTariff,
} = require('../assets/tariff.js');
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

test('teacher moves to expired status after 14 days and admin has no tariff', () => {
  const expired = getUserTariff({ role: 'teacher', created_at: isoOffset(-(14 * DAY_MS + 60 * 1000)) });
  assert.equal(expired.status, 'expired');
  assert.equal(expired.subscriptionEndsAt, null);
  assert.equal(expired.daysLeft, 0);

  assert.equal(getUserTariff({ role: 'admin', created_at: isoOffset(0) }), null);
});

test('getUserTariff returns active status while subscription_ends_at is in the future and preserves it when expired', () => {
  const now = Date.parse('2026-06-10T10:00:00.000Z');
  const createdAt = '2026-01-01T10:00:00.000Z';

  const active = getUserTariff({
    role: 'teacher',
    created_at: createdAt,
    subscription_ends_at: '2026-07-10T10:00:00.000Z',
  }, now);
  assert.equal(active.status, 'active');
  assert.equal(active.subscriptionEndsAt, '2026-07-10T10:00:00.000Z');
  assert.equal(active.daysLeft, 30);

  const expiredPaid = getUserTariff({
    role: 'teacher',
    created_at: createdAt,
    subscription_ends_at: '2026-06-09T10:00:00.000Z',
  }, now);
  assert.equal(expiredPaid.status, 'expired');
  assert.equal(expiredPaid.subscriptionEndsAt, '2026-06-09T10:00:00.000Z');
  assert.equal(expiredPaid.daysLeft, 0);
});

test('findTariffPlan resolves known plans and returns null for unknown ids', () => {
  assert.equal(findTariffPlan('1m')?.totalPrice, 690);
  assert.equal(findTariffPlan('6m')?.months, 6);
  assert.equal(findTariffPlan('12m')?.totalPrice, 6600);
  assert.equal(findTariffPlan('unknown'), null);
});

test('session lookup returns computed trial and expired tariff from stored user created_at', t => {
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
  assert.equal(afterTrial.tariff.status, 'expired');
  assert.equal(afterTrial.tariff.daysLeft, 0);
});

test('formatDays inflects Russian day counts across singular, paucal, teen and plural forms', () => {
  assert.equal(formatDays(1), '1 день');
  assert.equal(formatDays(2), '2 дня');
  assert.equal(formatDays(4), '4 дня');
  assert.equal(formatDays(5), '5 дней');
  assert.equal(formatDays(11), '11 дней');
  assert.equal(formatDays(14), '14 дней');
  assert.equal(formatDays(21), '21 день');
  assert.equal(formatDays(22), '22 дня');
});

test('formatRubles and formatDateRu format prices and dates for Russian UI', () => {
  assert.equal(formatRubles(690), '690\u00a0₽');
  assert.equal(formatRubles(1680), '1\u00a0680\u00a0₽');
  assert.equal(formatRubles(3720), '3\u00a0720\u00a0₽');
  assert.equal(formatRubles(6600), '6\u00a0600\u00a0₽');

  assert.equal(formatDateRu(new Date(2026, 0, 5)), '05.01.2026');
  assert.equal(formatDateRu(new Date(2026, 11, 18)), '18.12.2026');
});

test('getSubscriptionEndDate carries over remaining trial or active days and clamps short months in UTC', () => {
  const oneMonth = findTariffPlan('1m');
  const sixMonths = findTariffPlan('6m');
  const jan31 = '2026-01-31T12:30:00.000Z';
  const now = Date.parse('2026-06-10T09:15:00.000Z');

  const trialClamped = getSubscriptionEndDate(oneMonth, { status: 'trial', trialEndsAt: jan31, subscriptionEndsAt: null, daysLeft: 10 }, now);
  assert.equal(trialClamped.toISOString(), '2026-02-28T12:30:00.000Z');
  assert.equal(formatDateRu(trialClamped), '28.02.2026');

  const leapClamped = getSubscriptionEndDate(oneMonth, { status: 'trial', trialEndsAt: '2028-01-31T12:30:00.000Z', subscriptionEndsAt: null, daysLeft: 10 }, now);
  assert.equal(leapClamped.toISOString(), '2028-02-29T12:30:00.000Z');

  const trialSixMonths = getSubscriptionEndDate(sixMonths, { status: 'trial', trialEndsAt: jan31, subscriptionEndsAt: null, daysLeft: 10 }, now);
  assert.equal(trialSixMonths.toISOString(), '2026-07-31T12:30:00.000Z');

  const activeTariff = { status: 'active', trialEndsAt: jan31, subscriptionEndsAt: '2026-08-31T08:00:00.000Z', daysLeft: 82 };
  assert.equal(getSubscriptionStartDate(activeTariff, now).toISOString(), '2026-08-31T08:00:00.000Z');
  assert.equal(getSubscriptionEndDate(oneMonth, activeTariff, now).toISOString(), '2026-09-30T08:00:00.000Z');

  const expiredTariff = { status: 'expired', trialEndsAt: jan31, subscriptionEndsAt: null, daysLeft: 0 };
  assert.equal(getSubscriptionStartDate(expiredTariff, now).toISOString(), '2026-06-10T09:15:00.000Z');
  assert.equal(getSubscriptionEndDate(sixMonths, expiredTariff, now).toISOString(), '2026-12-10T09:15:00.000Z');
});

test('terms page matches trial duration and paid subscription periods without retired tier names', () => {
  const terms = fs.readFileSync(path.join(__dirname, '..', 'terms.html'), 'utf8');
  assert.match(terms, new RegExp(`пробный период ${formatDays(TRIAL_DAYS)}`));
  for (const plan of TARIFF_PLANS) {
    assert.match(terms, new RegExp(`\\b${plan.months}\\s+месяц`));
  }
  assert.match(terms, /планирование новых занятий/);
  assert.doesNotMatch(terms, /Базовый|Премиум|Годовой|пробный период 7 дней|бесплатный доступ/);
});

test('canScheduleLessons blocks only teachers without an active trial or subscription', () => {
  assert.equal(canScheduleLessons({ tariff: { status: 'trial', daysLeft: 5 } }), true);
  assert.equal(canScheduleLessons({ tariff: { status: 'active', daysLeft: 30 } }), true);
  assert.equal(canScheduleLessons({ tariff: { status: 'expired', daysLeft: 0 } }), false);
  assert.equal(canScheduleLessons({ tariff: { status: 'cancelled', daysLeft: 0 } }), false);
  assert.equal(canScheduleLessons({ tariff: null }), true);
  assert.equal(canScheduleLessons(null), true);
});
