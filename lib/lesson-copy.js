'use strict';

// A copy of a lesson has its own addresses of the same files, so whoever may open the copy may open its files.
// The files themselves stay single on disk, see media-store.js.
const FILE_URL = /(\/api\/(?:library|teacher-lessons)\/[a-z0-9-]+\/assets\/)([a-f0-9]{64}\.(?:jpg|png|webp|mp3|wav|m4a|mp4))/gi;

function mapStrings(value, map) {
  if (typeof value === 'string') return map(value);
  if (Array.isArray(value)) return value.map(item => mapStrings(item, map));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, map)]));
  return value;
}

function fail(message) {
  throw Object.assign(new Error(message), { statusCode: 409 });
}

// source: { prefix, has(name) }, the addresses of the lesson's files and whether it has such a file.
// Returns the content and the cover with the new addresses, and the names of the files they use.
function copyLesson({ content, cover }, source, targetPrefix) {
  const files = new Set();
  const copy = value => mapStrings(value, text => text.replace(FILE_URL, (_address, prefix, name) => {
    if (prefix !== source.prefix) fail('В уроке есть недоступный файл.');
    if (!source.has(name)) fail('Не найден файл урока.');
    files.add(name);
    return `${targetPrefix}${name}`;
  }));
  return { content: copy(content), cover: copy(cover), files };
}

// The names of the files under the given address that the lesson uses.
function usedFiles(lesson, prefix) {
  return new Set([...JSON.stringify(lesson).matchAll(FILE_URL)].filter(match => match[1] === prefix).map(match => match[2]));
}

module.exports = { copyLesson, mapStrings, usedFiles };
