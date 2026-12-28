'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');

const { canScheduleLessons, getUserTariff } = require('../assets/tariff.js');
const { applyMigrations, openDatabase } = require('../lib/db.js');
const { completePayment, createPayment, failPayment, findUserPayment, listPendingPayments, previewPromoCode } = require('../lib/payment-store.js');
const { createSession, findUserBySessionToken } = require('../lib/session-store.js');
const { createUser, findUserById } = require('../lib/user-store.js');
const { insertOldUser } = require('./helpers/migrations.js');

const DAY_MS = 24 * 60 * 60 * 1000;
const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');

function createTestDatabase(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-platform-payments-'));
  const database = openDatabase(path.join(directory, 'app.sqlite'));
  t.after(() => {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return database;
}

test('createPayment stores a pending payment from TARIFF_PLANS and rejects unknown plans', t => {
  const database = createTestDatabase(t);
  const teacher = createUser({ email: 'pay@example.com', displayName: 'Ольга', passwordHash: '' }, database);
  const now = Date.parse('2026-06-01T10:00:00.000Z');

  const payment = createPayment({ userId: teacher.id, planId: '6m', now }, database);
  assert.equal(Number.isInteger(payment.id) && payment.id > 0, true);
  assert.equal(payment.userId, teacher.id);
  assert.equal(payment.planId, '6m');
  assert.equal(payment.amountRub, 3720);
  assert.equal(payment.months, 6);
  assert.equal(payment.status, 'pending');
  assert.equal(payment.createdAt, '2026-06-01T10:00:00.000Z');
  assert.equal(payment.expiresAt, '2026-06-01T10:30:00.000Z');
  assert.equal(payment.paidAt, null);
  assert.equal(payment.periodStartsAt, null);
  assert.equal(payment.periodEndsAt, null);

  assert.throws(
    () => createPayment({ userId: teacher.id, planId: '3m', now }, database),
    error => error.statusCode === 400,
  );
});

test('completePayment carries over remaining trial days and updates user subscription_ends_at', t => {
  const database = createTestDatabase(t);
  const teacher = createUser({ email: 'trial@example.com', displayName: 'Анна', passwordHash: '' }, database);
  database.prepare('UPDATE users SET created_at = ? WHERE id = ?')
    .run('2026-06-01T08:00:00.000Z', teacher.id);

  const paidAt = Date.parse('2026-06-05T12:00:00.000Z');
  const payment = createPayment({ userId: teacher.id, planId: '1m', now: paidAt - 60_000 }, database);
  const result = completePayment({ paymentId: payment.id, paidAmountKopecks: 69000, paidAt }, database);

  assert.equal(result.status, 'paid');
  assert.equal(result.payment.status, 'paid');
  assert.equal(result.payment.paidAt, '2026-06-05T12:00:00.000Z');
  // Trial ends 2026-06-15T08:00:00.000Z; 1m extends it to 2026-07-15T08:00:00.000Z.
  assert.equal(result.payment.periodStartsAt, '2026-06-15T08:00:00.000Z');
  assert.equal(result.payment.periodEndsAt, '2026-07-15T08:00:00.000Z');

  const updatedRow = findUserById(teacher.id, database);
  assert.equal(updatedRow.subscription_ends_at, '2026-07-15T08:00:00.000Z');
  const tariff = getUserTariff(updatedRow, paidAt);
  assert.equal(tariff.status, 'active');
  assert.equal(tariff.subscriptionEndsAt, '2026-07-15T08:00:00.000Z');
});

test('completePayment starts from paidAt after expired trial and unlocks lesson scheduling', t => {
  const database = createTestDatabase(t);
  const teacher = createUser({ email: 'expired@example.com', displayName: 'Иван', passwordHash: '' }, database);
  const { token } = createSession(teacher.id, database);
  database.prepare('UPDATE users SET created_at = ? WHERE id = ?')
    .run(new Date(Date.now() - 20 * DAY_MS).toISOString(), teacher.id);

  const before = findUserBySessionToken(token, database);
  assert.equal(before.tariff.status, 'expired');
  assert.equal(canScheduleLessons(before), false);

  const paidAt = Date.now();
  const payment = createPayment({ userId: teacher.id, planId: '12m', now: paidAt - 10_000 }, database);
  const result = completePayment({ paymentId: payment.id, paidAmountKopecks: 660000, paidAt }, database);
  assert.equal(result.status, 'paid');
  assert.equal(result.payment.periodStartsAt, new Date(paidAt).toISOString());

  const after = findUserBySessionToken(token, database);
  assert.equal(after.tariff.status, 'active');
  assert.equal(after.tariff.subscriptionEndsAt, result.payment.periodEndsAt);
  assert.equal(canScheduleLessons(after), true);
});

test('completePayment extends an active subscription from its current end date without losing days', t => {
  const database = createTestDatabase(t);
  const teacher = createUser({ email: 'renew@example.com', displayName: 'Мария', passwordHash: '' }, database);
  database.prepare('UPDATE users SET created_at = ?, subscription_ends_at = ? WHERE id = ?')
    .run('2026-01-01T10:00:00.000Z', '2026-08-31T10:00:00.000Z', teacher.id);

  const paidAt = Date.parse('2026-07-10T15:00:00.000Z');
  const payment = createPayment({ userId: teacher.id, planId: '1m', now: paidAt - 5000 }, database);
  const result = completePayment({ paymentId: payment.id, paidAmountKopecks: 69000, paidAt }, database);

  assert.equal(result.status, 'paid');
  assert.equal(result.payment.periodStartsAt, '2026-08-31T10:00:00.000Z');
  assert.equal(result.payment.periodEndsAt, '2026-09-30T10:00:00.000Z');
  assert.equal(findUserById(teacher.id, database).subscription_ends_at, '2026-09-30T10:00:00.000Z');
});

test('completePayment is idempotent and rejects mismatched amounts or unknown payments', t => {
  const database = createTestDatabase(t);
  const teacher = createUser({ email: 'idem@example.com', displayName: 'Сергей', passwordHash: '' }, database);
  database.prepare('UPDATE users SET created_at = ? WHERE id = ?')
    .run('2026-01-01T10:00:00.000Z', teacher.id);

  const paidAt = Date.parse('2026-06-01T10:00:00.000Z');
  const payment = createPayment({ userId: teacher.id, planId: '6m', now: paidAt }, database);

  const mismatch = completePayment({ paymentId: payment.id, paidAmountKopecks: 69000, paidAt }, database);
  assert.equal(mismatch.status, 'amount_mismatch');
  assert.equal(mismatch.payment.status, 'pending');
  assert.equal(findUserById(teacher.id, database).subscription_ends_at, null);

  const first = completePayment({ paymentId: payment.id, paidAmountKopecks: 372000, paidAt }, database);
  assert.equal(first.status, 'paid');
  assert.equal(first.payment.periodEndsAt, '2026-12-01T10:00:00.000Z');

  const duplicate = completePayment({
    paymentId: payment.id,
    paidAmountKopecks: 372000,
    paidAt: paidAt + 60_000,
  }, database);
  assert.equal(duplicate.status, 'already_paid');
  assert.equal(duplicate.payment.periodEndsAt, '2026-12-01T10:00:00.000Z');
  assert.equal(findUserById(teacher.id, database).subscription_ends_at, '2026-12-01T10:00:00.000Z');

  const paidMismatch = completePayment({ paymentId: payment.id, paidAmountKopecks: 100, paidAt }, database);
  assert.equal(paidMismatch.status, 'amount_mismatch');

  assert.deepEqual(completePayment({ paymentId: 999999, paidAmountKopecks: 69000, paidAt }, database), {
    status: 'not_found',
  });
});

test('findUserPayment scopes lookup to the payment owner', t => {
  const database = createTestDatabase(t);
  const owner = createUser({ email: 'owner@example.com', displayName: 'А', passwordHash: '' }, database);
  const other = createUser({ email: 'other@example.com', displayName: 'Б', passwordHash: '' }, database);
  const payment = createPayment({ userId: owner.id, planId: '1m' }, database);

  assert.equal(findUserPayment(payment.id, owner.id, database)?.id, payment.id);
  assert.equal(findUserPayment(payment.id, other.id, database), null);
  assert.equal(findUserPayment(999999, owner.id, database), null);
});

test('listPendingPayments returns newest recent pending payments within limit', t => {
  const database = createTestDatabase(t);
  const teacher = createUser({ email: 'pending@example.com', displayName: 'А', passwordHash: '' }, database);
  const now = Date.parse('2026-06-10T12:00:00.000Z');

  createPayment({ userId: teacher.id, planId: '1m', now: now - 30 * 60 * 60 * 1000 }, database);
  const paid = createPayment({ userId: teacher.id, planId: '1m', now: now - 2 * 60 * 60 * 1000 }, database);
  completePayment({ paymentId: paid.id, paidAmountKopecks: 69000, paidAt: now - 60 * 60 * 1000 }, database);
  const olderRecent = createPayment({ userId: teacher.id, planId: '6m', now: now - 60 * 60 * 1000 }, database);
  const newestRecent = createPayment({ userId: teacher.id, planId: '12m', now: now - 5 * 60 * 1000 }, database);

  const allRecent = listPendingPayments({ since: now - DAY_MS }, database);
  assert.deepEqual(allRecent.map(item => item.id), [newestRecent.id, olderRecent.id]);

  const limited = listPendingPayments({ since: now - DAY_MS, limit: 1 }, database);
  assert.deepEqual(limited.map(item => item.id), [newestRecent.id]);
});

test('failPayment marks pending payments as failed without overwriting paid ones', t => {
  const database = createTestDatabase(t);
  const teacher = createUser({ email: 'fail@example.com', displayName: 'А', passwordHash: '' }, database);
  const now = Date.parse('2026-06-10T12:00:00.000Z');

  const pending = createPayment({ userId: teacher.id, planId: '1m', now }, database);
  const failed = failPayment(pending.id, database);
  assert.equal(failed.status, 'failed');
  assert.deepEqual(listPendingPayments({ since: now - DAY_MS }, database), []);

  const paid = createPayment({ userId: teacher.id, planId: '1m', now }, database);
  completePayment({ paymentId: paid.id, paidAmountKopecks: 69000, paidAt: now }, database);
  assert.equal(failPayment(paid.id, database).status, 'paid');
  assert.equal(failPayment(999999, database), null);
});

test('migration 039 upgrades a populated pre-039 database without losing users', t => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  database.exec('PRAGMA foreign_keys = ON');
  database.exec(`
    CREATE TABLE schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    ) STRICT
  `);

  const preMigrations = fs.readdirSync(MIGRATIONS_DIR)
    .filter(name => /^\d+[-_].+\.sql$/.test(name) && name < '039-')
    .sort();
  const record = database.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)');
  for (const name of preMigrations) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8');
    const foreignKeysOff = sql.startsWith('-- foreign_keys: off');
    if (foreignKeysOff) database.exec('PRAGMA foreign_keys = OFF');
    database.exec(sql);
    record.run(name, '2026-01-01T00:00:00.000Z');
    if (foreignKeysOff) database.exec('PRAGMA foreign_keys = ON');
  }

  const existing = insertOldUser(database, { email: 'legacy@example.com', displayName: 'Легаси', role: 'teacher' });
  applyMigrations(database);

  const upgraded = findUserById(existing.id, database);
  assert.equal(upgraded.subscription_ends_at, null);
  assert.equal(getUserTariff(upgraded).status, 'trial');

  const payment = createPayment({ userId: existing.id, planId: '1m' }, database);
  const paid = completePayment({ paymentId: payment.id, paidAmountKopecks: 69000 }, database);
  assert.equal(paid.status, 'paid');
  assert.equal(getUserTariff(findUserById(existing.id, database)).status, 'active');
});

test('promo codes lower payment amount across plans and reject invalid codes or env config', t => {
  const database = createTestDatabase(t);
  const teacher = createUser({ email: 'promo@example.com', displayName: 'А', passwordHash: '' }, database);
  const env = { PAYMENT_PROMO_CODES: ' Promo_Ten:10, big_one:9999 ' };

  assert.deepEqual(previewPromoCode({ planId: '12m', promoCode: '  PROMO_TEN  ' }, env), {
    amountRub: 10,
    promoCode: 'promo_ten',
  });
  // Never makes a plan more expensive than its base price.
  assert.deepEqual(previewPromoCode({ planId: '1m', promoCode: 'big_one' }, env), {
    amountRub: 690,
    promoCode: 'big_one',
  });

  assert.throws(
    () => previewPromoCode({ planId: '6m', promoCode: 'unknown' }, env),
    error => error.statusCode === 400,
  );
  assert.throws(
    () => previewPromoCode({ planId: '6m', promoCode: 'promo_ten' }, { PAYMENT_PROMO_CODES: 'broken' }),
    /Invalid PAYMENT_PROMO_CODES/,
  );

  const payment = createPayment({ userId: teacher.id, planId: '12m', promoCode: 'PROMO_TEN' }, database, env);
  assert.equal(payment.amountRub, 10);
  assert.equal(payment.promoCode, 'promo_ten');
  assert.equal(payment.months, 12);

  assert.throws(
    () => createPayment({ userId: teacher.id, planId: '12m', promoCode: 'disabled' }, database, {}),
    error => error.statusCode === 400,
  );

  const paid = completePayment({ paymentId: payment.id, paidAmountKopecks: 1000 }, database);
  assert.equal(paid.status, 'paid');
  assert.equal(paid.payment.promoCode, 'promo_ten');
  assert.equal(getUserTariff(findUserById(teacher.id, database)).status, 'active');
});
