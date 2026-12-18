'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAL_DAYS = 14;

function getUserTariff(user) {
  if (user.role !== 'teacher') return null;
  const trialEndsAtMs = Date.parse(user.created_at) + TRIAL_DAYS * DAY_MS;
  const remainingMs = trialEndsAtMs - Date.now();
  const daysLeft = remainingMs > 0 ? Math.ceil(remainingMs / DAY_MS) : 0;
  return {
    status: daysLeft > 0 ? 'trial' : 'free',
    trialEndsAt: new Date(trialEndsAtMs).toISOString(),
    daysLeft,
  };
}

function formatDays(days) {
  const mod100 = days % 100;
  const mod10 = days % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${days} дней`;
  if (mod10 === 1) return `${days} день`;
  if (mod10 >= 2 && mod10 <= 4) return `${days} дня`;
  return `${days} дней`;
}

if (typeof module !== 'undefined') module.exports = { formatDays, getUserTariff };
