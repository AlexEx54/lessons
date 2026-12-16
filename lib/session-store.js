'use strict';

const crypto = require('crypto');
const { getDatabase, immediateTransaction } = require('./db.js');
const { verifyPassword } = require('./password.js');
const { findUserByEmail, publicUser } = require('./user-store.js');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function createToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function deleteExpiredSessions(database = getDatabase()) {
  database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
}

function createSession(userId, database = getDatabase()) {
  deleteExpiredSessions(database);
  const token = createToken();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + SESSION_TTL_MS);
  database.prepare(`
    INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(hashToken(token), userId, createdAt.toISOString(), expiresAt.toISOString());
  return { token, expiresAt };
}

async function loginWithPassword(email, password, database = getDatabase()) {
  const user = findUserByEmail(email, database);
  if (!user || user.status !== 'active' || !await verifyPassword(password, user.password_hash)) return null;

  // A password reset may have committed while scrypt was running.
  return immediateTransaction(database, () => {
    const current = findUserByEmail(email, database);
    if (current?.id !== user.id || current.status !== 'active' || current.password_hash !== user.password_hash) return null;
    return { user: publicUser(current), session: createSession(current.id, database) };
  });
}

function findUserBySessionToken(token, database = getDatabase()) {
  if (!token) return null;
  deleteExpiredSessions(database);
  const row = database.prepare(`
    SELECT users.*
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND users.status = 'active'
  `).get(hashToken(token));
  return publicUser(row);
}

// Read-only and cheap: runs on every request that carries a session cookie.
function findUserIdBySessionToken(token, database = getDatabase()) {
  if (!token) return null;
  const row = database.prepare(`
    SELECT sessions.user_id
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.status = 'active'
  `).get(hashToken(token), new Date().toISOString());
  return row ? row.user_id : null;
}

function deleteSession(token, database = getDatabase()) {
  if (!token) return;
  database.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

module.exports = {
  SESSION_TTL_MS,
  createSession,
  createToken,
  deleteExpiredSessions,
  deleteSession,
  findUserBySessionToken,
  findUserIdBySessionToken,
  hashToken,
  loginWithPassword,
};
