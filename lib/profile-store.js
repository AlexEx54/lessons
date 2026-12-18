'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { checkEmailCode, codeRecord, secondsUntilResend } = require('./email-code.js');
const { hashToken } = require('./session-store.js');
const { getDatabase, immediateTransaction } = require('./db.js');
const { DEFAULT_AVATARS, MAX_DISPLAY_NAME_LENGTH, findUserById, markEmailVerified, publicUser } = require('./user-store.js');

const AVATAR_FILE_PATTERN = /^[a-f0-9-]{36}\.(?:jpg|png|webp)$/;

function profileError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function updateProfile(userId, { displayName, avatarChoice }, database = getDatabase()) {
  const name = typeof displayName === 'string' ? displayName.trim() : '';
  if (!name || name.length > MAX_DISPLAY_NAME_LENGTH) {
    throw profileError(`Имя должно содержать от 1 до ${MAX_DISPLAY_NAME_LENGTH} символов.`);
  }
  if (avatarChoice === 'custom') {
    if (!findUserById(userId, database)?.avatar_file) throw profileError('Сначала загрузите фото.');
  } else if (!Object.hasOwn(DEFAULT_AVATARS, avatarChoice)) {
    throw profileError('Выберите аватарку.');
  }

  database.prepare('UPDATE users SET display_name = ?, avatar_choice = ?, updated_at = ? WHERE id = ?')
    .run(name, avatarChoice, new Date().toISOString(), userId);
  return publicUser(findUserById(userId, database));
}

// Reserve the code before awaiting SMTP so two clicks cannot send competing codes.
function startEmailVerification(user, code, database = getDatabase()) {
  const previous = database.prepare('SELECT sent_at FROM email_verifications WHERE user_id = ? AND email = ?')
    .get(user.id, user.email);
  const retryAfter = secondsUntilResend(previous);
  if (retryAfter) return { retryAfter };

  const { token, tokenHash, codeHash, sentAt, expiresAt } = codeRecord(code);
  database.prepare('DELETE FROM email_verifications WHERE expires_at <= ?').run(sentAt);
  database.prepare(`
    INSERT OR REPLACE INTO email_verifications (user_id, email, token_hash, code_hash, sent_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(user.id, user.email, tokenHash, codeHash, sentAt, expiresAt);
  return { token };
}

function deleteEmailVerification(userId, token, database = getDatabase()) {
  database.prepare('DELETE FROM email_verifications WHERE user_id = ? AND token_hash = ?')
    .run(userId, hashToken(token));
}

function confirmEmail(user, token, code, database = getDatabase()) {
  if (typeof token !== 'string' || !token) return { error: 'missing' };
  return immediateTransaction(database, () => {
    const now = new Date().toISOString();
    const pending = database.prepare(`
      SELECT * FROM email_verifications
      WHERE user_id = ? AND email = ? AND token_hash = ? AND expires_at > ?
    `).get(user.id, user.email, hashToken(token), now);
    const error = checkEmailCode(pending, token, code, () => {
      database.prepare('UPDATE email_verifications SET attempts = attempts + 1 WHERE user_id = ?').run(user.id);
    });
    const updated = error ? null : markEmailVerified(user, database);
    if (updated) deleteEmailVerification(user.id, token, database);
    return updated ? { user: updated } : { error: error || 'missing' };
  });
}

// Every upload gets a new file name, so avatar URLs can be cached forever.
function replaceAvatar(userId, { buffer, extension }, directory, database = getDatabase()) {
  const fileName = `${crypto.randomUUID()}${extension}`;
  const target = path.join(directory, fileName);
  const temporaryFile = `${target}.tmp`;
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(temporaryFile, buffer, { flag: 'wx' });
  fs.renameSync(temporaryFile, target);
  const previousFile = findUserById(userId, database)?.avatar_file;
  database.prepare("UPDATE users SET avatar_file = ?, avatar_choice = 'custom', updated_at = ? WHERE id = ?")
    .run(fileName, new Date().toISOString(), userId);
  if (previousFile) fs.rmSync(path.join(directory, previousFile), { force: true });
  return publicUser(findUserById(userId, database));
}

function avatarFilePath(fileName, directory) {
  return AVATAR_FILE_PATTERN.test(fileName) ? path.join(directory, fileName) : null;
}

module.exports = {
  avatarFilePath, confirmEmail, deleteEmailVerification, replaceAvatar, startEmailVerification, updateProfile,
};
