'use strict';

const { getDatabase, immediateTransaction } = require('./db.js');
const { checkEmailCode, codeRecord, createEmailCode, secondsUntilResend, MAX_CODE_ATTEMPTS } = require('./email-code.js');
const { hashPassword } = require('./password.js');
const { createRateLimiter } = require('./rate-limiter.js');
const { createToken, hashToken } = require('./session-store.js');
const { normalizeEmail } = require('./user-store.js');

const RESET_TTL_MS = 5 * 60_000;
const addressLimit = createRateLimiter({ limit: 5, windowMs: 3_600_000 });
const accountLimit = createRateLimiter({ limit: 15, windowMs: 3_600_000 });
const ELIGIBLE = `u.role = 'teacher' AND u.status = 'active'
  AND u.password_hash <> '' AND u.email_verified_at IS NOT NULL`;

function startPasswordReset(email, requestToken, database = getDatabase()) {
  return immediateTransaction(database, () => {
    database.prepare('DELETE FROM password_resets WHERE expires_at <= ?').run(new Date().toISOString());
    const user = database.prepare(`SELECT u.id, u.email FROM users u WHERE u.email = ? AND ${ELIGIBLE}`)
      .get(normalizeEmail(email));
    if (!user) return null;
    const previous = database.prepare(`
      SELECT sent_at FROM password_resets WHERE user_id = ? AND email = ? ORDER BY sent_at DESC LIMIT 1
    `).get(user.id, user.email);
    if (secondsUntilResend(previous) || addressLimit.consume(user.email)) return null;

    const code = createEmailCode();
    const { tokenHash, codeHash, sentAt, expiresAt } = codeRecord(code, requestToken);
    database.prepare(`
      INSERT INTO password_resets (token_hash, user_id, email, code_hash, sent_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(tokenHash, user.id, user.email, codeHash, sentAt, expiresAt);
    return { email: user.email, code };
  });
}

function cancelPasswordReset(requestToken, database = getDatabase()) {
  database.prepare('DELETE FROM password_resets WHERE token_hash = ?').run(hashToken(requestToken));
}

function findReset(tokenHash, database) {
  return database.prepare(`
    SELECT r.user_id, r.email, r.code_hash, r.attempts FROM password_resets r
    JOIN users u ON u.id = r.user_id AND u.email = r.email
    WHERE r.token_hash = ? AND r.expires_at > ? AND ${ELIGIBLE}
  `).get(tokenHash, new Date().toISOString());
}

function verifyResetCode(requestToken, code, database = getDatabase()) {
  if (typeof requestToken !== 'string' || !requestToken) return null;
  const tokenHash = hashToken(requestToken);
  return immediateTransaction(database, () => {
    const pending = findReset(tokenHash, database);
    // Replaying a spent challenge must not consume the account's remaining checks.
    if (!pending?.code_hash || pending.attempts >= MAX_CODE_ATTEMPTS) return null;
    if (accountLimit.consume(pending.user_id)) return null;
    const error = checkEmailCode(pending, requestToken, code, () => {
      database.prepare('UPDATE password_resets SET attempts = attempts + 1 WHERE token_hash = ?').run(tokenHash);
    });
    if (error) return null;

    const resetToken = createToken();
    database.prepare(`
      UPDATE password_resets SET token_hash = ?, code_hash = NULL, expires_at = ? WHERE token_hash = ?
    `).run(hashToken(resetToken), new Date(Date.now() + RESET_TTL_MS).toISOString(), tokenHash);
    return resetToken;
  });
}

async function completePasswordReset(resetToken, newPassword, database = getDatabase()) {
  if (typeof resetToken !== 'string' || !resetToken) return null;
  const tokenHash = hashToken(resetToken);
  // Only an exchanged token (no code left) can authorize the expensive hash.
  if (findReset(tokenHash, database)?.code_hash !== null) return null;
  const passwordHash = await hashPassword(newPassword);
  return immediateTransaction(database, () => {
    const reset = findReset(tokenHash, database);
    if (reset?.code_hash !== null) return null;
    database.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(passwordHash, new Date().toISOString(), reset.user_id);
    database.prepare('DELETE FROM password_resets WHERE user_id = ?').run(reset.user_id);
    database.prepare('DELETE FROM sessions WHERE user_id = ?').run(reset.user_id);
    return { id: reset.user_id, email: reset.email };
  });
}

module.exports = { RESET_TTL_MS, startPasswordReset, cancelPasswordReset, verifyResetCode, completePasswordReset };
