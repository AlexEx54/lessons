'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { checkEmailCode, codeRecord, secondsUntilResend } = require('./email-code.js');
const { hashToken } = require('./session-store.js');
const { getDatabase } = require('./db.js');
const { DEFAULT_AVATARS, MAX_DISPLAY_NAME_LENGTH, findUserById, markEmailVerified, publicUser } = require('./user-store.js');

const AVATAR_FILE_PATTERN = /^[a-f0-9-]{36}\.(?:jpg|png|webp)$/;

function profileError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function updateProfile(userId, { displayName, defaultAvatar }, database = getDatabase()) {
  const name = typeof displayName === 'string' ? displayName.trim() : '';
  if (!name || name.length > MAX_DISPLAY_NAME_LENGTH) {
    throw profileError(`Имя должно содержать от 1 до ${MAX_DISPLAY_NAME_LENGTH} символов.`);
  }
  if (!Object.hasOwn(DEFAULT_AVATARS, defaultAvatar)) throw profileError('Выберите стандартную аватарку.');

  database.prepare('UPDATE users SET display_name = ?, default_avatar = ?, updated_at = ? WHERE id = ?')
    .run(name, defaultAvatar, new Date().toISOString(), userId);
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
  database.exec('BEGIN IMMEDIATE');
  try {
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
    database.exec('COMMIT');
    return updated ? { user: updated } : { error: error || 'missing' };
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

// Every upload gets a new file name, so avatar URLs can be cached forever.
function setAvatarFile(userId, fileName, directory, database) {
  const previousFile = findUserById(userId, database)?.avatar_file;
  database.prepare('UPDATE users SET avatar_file = ?, updated_at = ? WHERE id = ?')
    .run(fileName, new Date().toISOString(), userId);
  if (previousFile) fs.rmSync(path.join(directory, previousFile), { force: true });
  return publicUser(findUserById(userId, database));
}

function replaceAvatar(userId, { buffer, extension }, directory, database = getDatabase()) {
  const fileName = `${crypto.randomUUID()}${extension}`;
  const target = path.join(directory, fileName);
  const temporaryFile = `${target}.tmp`;
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(temporaryFile, buffer, { flag: 'wx' });
  fs.renameSync(temporaryFile, target);
  return setAvatarFile(userId, fileName, directory, database);
}

function removeAvatar(userId, directory, database = getDatabase()) {
  return setAvatarFile(userId, null, directory, database);
}

function avatarFilePath(fileName, directory) {
  return AVATAR_FILE_PATTERN.test(fileName) ? path.join(directory, fileName) : null;
}

module.exports = {
  avatarFilePath, confirmEmail, deleteEmailVerification, removeAvatar, replaceAvatar, startEmailVerification, updateProfile,
};
