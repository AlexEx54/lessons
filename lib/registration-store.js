'use strict';

const { getDatabase, immediateTransaction } = require('./db.js');
const { checkEmailCode, codeRecord } = require('./email-code.js');
const { hashToken } = require('./session-store.js');
const { createUser, markEmailVerified, normalizeEmail } = require('./user-store.js');

// An expired registration counts as absent: its code can no longer be confirmed.
function findPendingRegistration(email, database = getDatabase()) {
  return database.prepare('SELECT * FROM pending_registrations WHERE email = ? AND expires_at > ?')
    .get(normalizeEmail(email), new Date().toISOString()) || null;
}

function findPendingRegistrationByToken(token, database = getDatabase()) {
  if (typeof token !== 'string' || !token) return null;
  return database.prepare('SELECT * FROM pending_registrations WHERE token_hash = ? AND expires_at > ?')
    .get(hashToken(token), new Date().toISOString()) || null;
}

// Called after the code email is sent, so a failed delivery leaves no trace and no cooldown.
// Returns the token that the submitting browser needs to confirm or resend the code.
function savePendingRegistration({ email, displayName, passwordHash, code, signupPage = null }, database = getDatabase()) {
  const { token, tokenHash, codeHash, sentAt, expiresAt } = codeRecord(code);
  database.prepare('DELETE FROM pending_registrations WHERE expires_at <= ?').run(sentAt);
  database.prepare(`
    INSERT INTO pending_registrations (
      email, token_hash, display_name, password_hash, code_hash, attempts, sent_at, expires_at, signup_page
    ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
    ON CONFLICT (email) DO UPDATE SET
      token_hash = excluded.token_hash,
      display_name = excluded.display_name,
      password_hash = excluded.password_hash,
      code_hash = excluded.code_hash,
      attempts = 0,
      sent_at = excluded.sent_at,
      expires_at = excluded.expires_at,
      signup_page = excluded.signup_page
  `).run(
    normalizeEmail(email),
    tokenHash,
    String(displayName || '').trim(),
    passwordHash,
    codeHash,
    sentAt,
    expiresAt,
    signupPage,
  );
  return token;
}

function renewRegistrationCode(token, code, database = getDatabase()) {
  const { tokenHash, codeHash, sentAt, expiresAt } = codeRecord(code, token);
  database.prepare(`
    UPDATE pending_registrations SET code_hash = ?, attempts = 0, sent_at = ?, expires_at = ? WHERE token_hash = ?
  `).run(codeHash, sentAt, expiresAt, tokenHash);
}

// Returns { user } on success or { error } with one of: missing, attempts, invalid, exists.
function confirmRegistration(token, code, database = getDatabase()) {
  const pending = findPendingRegistrationByToken(token, database);
  const error = checkEmailCode(pending, token, code, () => {
    database.prepare('UPDATE pending_registrations SET attempts = attempts + 1 WHERE email = ?').run(pending.email);
  });
  if (error) return { error };

  try {
    return immediateTransaction(database, () => {
      const user = createUser({
        email: pending.email,
        passwordHash: pending.password_hash,
        displayName: pending.display_name,
        signupPage: pending.signup_page,
      }, database);
      const verified = markEmailVerified(user, database);
      database.prepare('DELETE FROM pending_registrations WHERE email = ?').run(pending.email);
      return { user: verified };
    });
  } catch (error) {
    // The email may have been taken meanwhile, e.g. by signing in with Yandex.
    if (error.code === 'ERR_SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed/i.test(error.message)) {
      return { error: 'exists' };
    }
    throw error;
  }
}

module.exports = {
  confirmRegistration,
  findPendingRegistration,
  findPendingRegistrationByToken,
  renewRegistrationCode,
  savePendingRegistration,
};
