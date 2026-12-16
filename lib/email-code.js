'use strict';

const crypto = require('crypto');
const { hashToken } = require('./session-store.js');

const CODE_TTL_MINUTES = 15;
const RESEND_SECONDS = 60;
const MAX_CODE_ATTEMPTS = 5;

function createEmailCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

// The browser keeps the secret needed to check the short code against its hash.
function hashCode(token, code) {
  return hashToken(`${token}:${code}`);
}

function codeRecord(code, token = crypto.randomBytes(24).toString('base64url')) {
  const now = Date.now();
  return {
    token,
    tokenHash: hashToken(token),
    codeHash: hashCode(token, code),
    sentAt: new Date(now).toISOString(),
    expiresAt: new Date(now + CODE_TTL_MINUTES * 60_000).toISOString(),
  };
}

function secondsUntilResend(pending) {
  if (!pending) return 0;
  return Math.max(0, Math.ceil((Date.parse(pending.sent_at) - Date.now()) / 1000) + RESEND_SECONDS);
}

function checkEmailCode(pending, token, code, recordFailure) {
  if (!pending) return 'missing';
  if (pending.attempts >= MAX_CODE_ATTEMPTS) return 'attempts';
  const expected = Buffer.from(pending.code_hash, 'hex');
  const actual = Buffer.from(hashCode(token, code), 'hex');
  if (crypto.timingSafeEqual(expected, actual)) return null;
  recordFailure();
  return pending.attempts + 1 >= MAX_CODE_ATTEMPTS ? 'attempts' : 'invalid';
}

module.exports = {
  CODE_TTL_MINUTES, MAX_CODE_ATTEMPTS, RESEND_SECONDS,
  checkEmailCode, codeRecord, createEmailCode, secondsUntilResend,
};
