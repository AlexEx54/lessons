'use strict';

// Accepts only a local path and returns it percent-encoded, so it is safe for the Location header.
function safeNextPath(next) {
  if (typeof next !== 'string' || !/^\/(?![/\\])/.test(next) || /[\u0000-\u001f\u007f]/.test(next)) return '/app';
  const url = new URL(next, 'http://localhost');
  // Resolving dot segments can leave a network-path reference at the start.
  if (url.pathname.startsWith('//')) return '/app';
  return url.pathname + url.search + url.hash;
}

if (typeof module !== 'undefined') module.exports = { safeNextPath };
