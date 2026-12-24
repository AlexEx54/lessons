'use strict';

const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const test = require('node:test');
const { createLessonEditRoutes } = require('../lib/lesson-edit-routes.js');

const LESSON = '11111111-1111-4111-8111-111111111111';

// Replaces the audio «old» of a lesson with «new»; `remove` and `edit` stand for a disk and a database that may fail.
async function replaceAudio(t, { remove = () => {}, edit = change => change() }) {
  const player = { type: 'audioPlayer', id: 'audio', title: 'Listen', script: 'Hello', audioSrc: 'old' };
  const content = { stages: [{ id: 'listening', content: [player] }] };
  const disk = new Set(['old']);
  const reported = t.mock.method(console, 'error', () => {});
  const routes = createLessonEditRoutes({
    prefix: '/lessons',
    requireUser: () => ({ id: 'teacher' }),
    lessons: {
      open: () => ({ content }),
      edit: (_id, _user, change, uploaded) => edit(() => ({ payload: { uploaded }, result: change(content) })),
    },
    files: {
      save: async () => { disk.add('new'); return { src: 'new' }; },
      remove(sources) { sources.forEach(source => { remove(source); disk.delete(source); }); },
    },
  });
  const body = Buffer.from('ID3 sound');
  const req = Object.assign(Readable.from([body]), { method: 'PUT', headers: { 'content-type': 'audio/mpeg', 'content-length': String(body.length) } });
  const answer = {};
  const res = { writeHead(status) { answer.status = status; }, end(text) { answer.body = JSON.parse(text); } };
  assert.equal(await routes.handle(req, res, `/lessons/${LESSON}/audio-player/audio/audio`), true);
  return { ...answer, src: player.audioSrc, disk: [...disk], reports: reported.mock.callCount() };
}

test('a replaced file is removed once the lesson is saved', async t => {
  assert.deepEqual(await replaceAudio(t, {}), { status: 200, body: { uploaded: 'new' }, src: 'new', disk: ['new'], reports: 0 });
});

test('a failure to remove the old file keeps the saved one', async t => {
  const result = await replaceAudio(t, { remove: source => { if (source === 'old') throw new Error('EPERM'); } });
  assert.deepEqual(result, { status: 200, body: { uploaded: 'new' }, src: 'new', disk: ['old', 'new'], reports: 1 });
});

test('a file the lesson has not taken is removed, and the old one stays', async t => {
  const result = await replaceAudio(t, { edit: () => { throw Object.assign(new Error('Урок не найден.'), { statusCode: 404 }); } });
  assert.deepEqual(result, { status: 404, body: { error: 'Урок не найден.' }, src: 'old', disk: ['old'], reports: 0 });
});
