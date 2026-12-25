'use strict';

// Reading requests and answering in JSON: shared by the server and its route modules.
const JSON_LIMIT = 1_000_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
// The words and the boundaries around a picture in a form.
const FORM_EXTRA_BYTES = 64 * 1024;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const IMAGE_TYPES = Object.freeze({
  'image/jpeg': { extension: '.jpg', matches: buffer => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
  'image/png': { extension: '.png', matches: buffer => buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { extension: '.webp', matches: buffer => buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' },
});
const AUDIO_TYPES = Object.freeze({
  'audio/mpeg': {
    extension: '.mp3',
    matches: buffer => buffer.length >= 3 && (
      (buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33)
      || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
    ),
  },
  'audio/mp3': {
    extension: '.mp3',
    matches: buffer => buffer.length >= 3 && (
      (buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33)
      || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
    ),
  },
  'audio/wav': {
    extension: '.wav',
    matches: buffer => buffer.length >= 12
      && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WAVE',
  },
  'audio/wave': {
    extension: '.wav',
    matches: buffer => buffer.length >= 12
      && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WAVE',
  },
  'audio/x-wav': {
    extension: '.wav',
    matches: buffer => buffer.length >= 12
      && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WAVE',
  },
  'audio/mp4': {
    extension: '.m4a',
    matches: buffer => buffer.length >= 12
      && buffer.toString('ascii', 4, 8) === 'ftyp'
      && ['M4A ', 'M4B ', 'mp41', 'mp42', 'isom', 'MSNV'].includes(buffer.toString('ascii', 8, 12)),
  },
  'audio/x-m4a': {
    extension: '.m4a',
    matches: buffer => buffer.length >= 12
      && buffer.toString('ascii', 4, 8) === 'ftyp'
      && ['M4A ', 'M4B ', 'mp41', 'mp42', 'isom', 'MSNV'].includes(buffer.toString('ascii', 8, 12)),
  },
});

function fail(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

function json(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8'); // A letter may be split between two chunks.
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > JSON_LIMIT) {
        reject(fail('Payload too large', 413));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_error) {
        reject(fail('Invalid JSON', 400));
      }
    });
    req.on('error', reject);
  });
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      length += chunk.length;
      if (length > maxBytes) {
        settled = true;
        reject(fail(`Файл должен быть не больше ${Math.floor(maxBytes / 1024 / 1024)} МБ.`, 413));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', error => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

// The declared type must be a known one and agree with the first bytes of the file.
async function readFileBody(req, { types, maxBytes, wrongType, wrongContent }) {
  const type = types[String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()];
  if (!type) throw fail(wrongType, 415);
  const buffer = await readRawBody(req, maxBytes);
  if (!buffer.length || !type.matches(buffer)) throw fail(wrongContent, 415);
  return { buffer, extension: type.extension };
}

const WRONG_IMAGE_TYPE = 'Разрешены только JPEG, PNG и WebP.';
const WRONG_IMAGE_CONTENT = 'Содержимое файла не соответствует формату изображения.';

function readImageBody(req) {
  return readFileBody(req, {
    types: IMAGE_TYPES,
    maxBytes: MAX_IMAGE_BYTES,
    wrongType: WRONG_IMAGE_TYPE,
    wrongContent: WRONG_IMAGE_CONTENT,
  });
}

// A picture sent together with other fields: multipart/form-data with the file in `picture`.
async function readImageForm(req) {
  const body = await readRawBody(req, MAX_IMAGE_BYTES + FORM_EXTRA_BYTES);
  let form;
  try {
    form = await new Response(body, { headers: { 'Content-Type': String(req.headers['content-type'] || '') } }).formData();
  } catch { throw fail('Не удалось прочитать форму.', 400); }
  const { picture, ...fields } = Object.fromEntries(form);
  const type = IMAGE_TYPES[picture?.type];
  if (!type) throw fail(WRONG_IMAGE_TYPE, 415);
  const buffer = Buffer.from(await picture.arrayBuffer());
  if (!type.matches(buffer)) throw fail(WRONG_IMAGE_CONTENT, 415);
  return { buffer, fields };
}

function readAudioBody(req) {
  return readFileBody(req, {
    types: AUDIO_TYPES,
    maxBytes: MAX_AUDIO_BYTES,
    wrongType: 'Разрешены только MP3, WAV и M4A.',
    wrongContent: 'Содержимое файла не соответствует формату аудио.',
  });
}

module.exports = { json, readAudioBody, readImageBody, readImageForm, readJsonBody, readRawBody };
