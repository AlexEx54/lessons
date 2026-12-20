'use strict';

const { getDatabase, immediateTransaction } = require('./db.js');
const { findUserById } = require('./user-store.js');
const {
  findTariffPlan,
  getSubscriptionEndDate,
  getSubscriptionStartDate,
  getUserTariff,
} = require('../assets/tariff.js');

const CHECKOUT_TTL_MS = 30 * 60 * 1000;

function paymentError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function publicPayment(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    planId: row.plan_id,
    amountRub: row.amount_rub,
    months: row.months,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    periodStartsAt: row.period_starts_at,
    periodEndsAt: row.period_ends_at,
  };
}

function createPayment({ userId, planId, now = Date.now() }, database = getDatabase()) {
  const plan = findTariffPlan(planId);
  if (!plan) throw paymentError('Выберите доступный тариф.');
  const nowMs = Number(now);
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + CHECKOUT_TTL_MS).toISOString();
  const row = database.prepare(`
    INSERT INTO payments (user_id, plan_id, amount_rub, months, status, expires_at, created_at)
    VALUES (?, ?, ?, ?, 'pending', ?, ?)
    RETURNING *
  `).get(userId, plan.id, plan.totalPrice, plan.months, expiresAt, createdAt);
  return publicPayment(row);
}

function completePayment({ paymentId, paidAmountKopecks, paidAt = Date.now() }, database = getDatabase()) {
  return immediateTransaction(database, () => {
    const payment = database.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    if (!payment) return { status: 'not_found' };
    if (paidAmountKopecks !== payment.amount_rub * 100) {
      return { status: 'amount_mismatch', payment: publicPayment(payment) };
    }
    if (payment.status === 'paid') {
      return { status: 'already_paid', payment: publicPayment(payment) };
    }

    const paidAtMs = Number(paidAt);
    const paidAtIso = new Date(paidAtMs).toISOString();
    const user = findUserById(payment.user_id, database);
    const tariff = getUserTariff(user, paidAtMs);
    const periodStartsAt = getSubscriptionStartDate(tariff, paidAtMs).toISOString();
    const periodEndsAt = getSubscriptionEndDate(payment, tariff, paidAtMs).toISOString();

    const updated = database.prepare(`
      UPDATE payments
      SET status = 'paid', paid_at = ?, period_starts_at = ?, period_ends_at = ?
      WHERE id = ?
      RETURNING *
    `).get(paidAtIso, periodStartsAt, periodEndsAt, payment.id);

    database.prepare('UPDATE users SET subscription_ends_at = ?, updated_at = ? WHERE id = ?')
      .run(periodEndsAt, paidAtIso, user.id);

    return { status: 'paid', payment: publicPayment(updated) };
  });
}

function failPayment(paymentId, database = getDatabase()) {
  const row = database.prepare(`
    UPDATE payments
    SET status = 'failed'
    WHERE id = ? AND status = 'pending'
    RETURNING *
  `).get(paymentId);
  if (row) return publicPayment(row);
  const existing = database.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  return publicPayment(existing);
}

function findUserPayment(paymentId, userId, database = getDatabase()) {
  const row = database.prepare('SELECT * FROM payments WHERE id = ? AND user_id = ?').get(paymentId, userId);
  return publicPayment(row);
}

function listPendingPayments({ since, limit = 50 } = {}, database = getDatabase()) {
  const sinceIso = typeof since === 'string' ? since : new Date(since).toISOString();
  const rows = database.prepare(`
    SELECT *
    FROM payments
    WHERE status = 'pending' AND created_at >= ?
    ORDER BY id DESC
    LIMIT ?
  `).all(sinceIso, limit);
  return rows.map(publicPayment);
}

module.exports = {
  completePayment,
  createPayment,
  failPayment,
  findUserPayment,
  listPendingPayments,
};
