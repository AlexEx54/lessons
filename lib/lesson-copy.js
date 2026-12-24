'use strict';

// A copy of a lesson has its own addresses of the same files, so whoever may open the copy may open its files.
// The files themselves stay single on disk, see media-store.js.
const FILE_ADDRESS = /^(\/api\/(?:library|teacher-lessons)\/[a-z0-9-]+\/assets\/)([a-f0-9]{64}\.(?:jpg|png|webp|mp3|wav|m4a|mp4))$/i;
// The fields of the content that hold the address of a file. A text that looks like an address is only a text.
const FILE_FIELDS = new Set(['imageSrc', 'audioSrc', 'videoSrc']);

// The same value with every file address passed through `map`.
function mapFiles(value, map) {
  if (Array.isArray(value)) return value.map(item => mapFiles(item, map));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key, FILE_FIELDS.has(key) && typeof item === 'string' ? map(item) : mapFiles(item, map),
  ]));
}

function fail(message) {
  throw Object.assign(new Error(message), { statusCode: 409 });
}

// source: { prefix, has(name) }, the addresses of the lesson's files and whether it has such a file.
// Returns the content and the cover with the new addresses, and the names of the files they use.
function copyLesson({ content, cover }, source, targetPrefix) {
  const files = new Set();
  function copyAddress(address) {
    const [, prefix, name] = address.match(FILE_ADDRESS) ?? [];
    if (!name) return address; // A picture of the site itself belongs to every lesson.
    if (prefix !== source.prefix) fail('В уроке есть недоступный файл.');
    if (!source.has(name)) fail('Не найден файл урока.');
    files.add(name);
    return `${targetPrefix}${name}`;
  }
  return { content: mapFiles(content, copyAddress), cover: copyAddress(cover), files };
}

// The names of the files the lesson uses; `source` is the same as for copyLesson.
const usedFiles = (lesson, source) => copyLesson(lesson, source, source.prefix).files;

module.exports = { copyLesson, mapFiles, usedFiles };
