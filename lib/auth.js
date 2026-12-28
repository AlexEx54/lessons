'use strict';

const { findUserBySessionToken, findUserIdBySessionToken } = require('./session-store.js');
const { safeNextPath } = require('../assets/safe-next-path.js');

const COOKIE_NAME = 'teach_session';
const USER_ID_HEADER = 'X-User-Id';
const YANDEX_STATE_COOKIE = 'yandex_oauth_state';
const YANDEX_STATE_PATH = '/api/auth/yandex';
const YANDEX_STATE_TTL_SECONDS = 10 * 60;

function parseCookies(header) {
  const cookies = {};
  String(header || '').split(';').forEach(part => {
    const separator = part.indexOf('=');
    if (separator < 1) return;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    try {
      cookies[name] = decodeURIComponent(value);
    } catch (_error) {
      cookies[name] = value;
    }
  });
  return cookies;
}

function getSessionToken(req) {
  return parseCookies(req.headers.cookie)[COOKIE_NAME] || '';
}

function getAuthenticatedUser(req, database) {
  return findUserBySessionToken(getSessionToken(req), database);
}

// Caddy's access log records response headers, so this ties every logged request to the signed-in teacher.
function setUserIdHeader(req, res, database) {
  const userId = findUserIdBySessionToken(getSessionToken(req), database);
  if (userId) res.setHeader(USER_ID_HEADER, userId);
}

function cookieParts(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'HttpOnly', 'SameSite=Lax', `Path=${options.path || '/'}`];
  if (options.maxAge != null) parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  return parts.join('; ');
}

function sessionCookie(token, expiresAt) {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  return cookieParts(COOKIE_NAME, token, { maxAge });
}

function clearSessionCookie() {
  return cookieParts(COOKIE_NAME, '', { maxAge: 0 });
}

// SameSite=Lax still sends the cookie on the top-level redirect back from Yandex.
// None of the values contains a space: next is percent-encoded by safeNextPath, from is a known page or null.
function yandexStateCookie(state, next, from) {
  return cookieParts(YANDEX_STATE_COOKIE, [state, next, from].filter(Boolean).join(' '), {
    maxAge: YANDEX_STATE_TTL_SECONDS,
    path: YANDEX_STATE_PATH,
  });
}

function clearYandexStateCookie() {
  return cookieParts(YANDEX_STATE_COOKIE, '', { maxAge: 0, path: YANDEX_STATE_PATH });
}

function getYandexState(req) {
  const value = parseCookies(req.headers.cookie)[YANDEX_STATE_COOKIE] || '';
  const [state, next, from] = value.split(' ');
  return { state, next, from };
}

module.exports = {
  COOKIE_NAME,
  clearSessionCookie,
  clearYandexStateCookie,
  getAuthenticatedUser,
  getSessionToken,
  getYandexState,
  parseCookies,
  safeNextPath,
  sessionCookie,
  setUserIdHeader,
  yandexStateCookie,
};
