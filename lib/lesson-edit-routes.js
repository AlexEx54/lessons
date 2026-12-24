'use strict';

const fs = require('node:fs');
const { json, readAudioBody, readImageBody, readJsonBody } = require('./http.js');
const {
  editBlock, findAudioPlayer, findPicture, findVideoPlayer, setAudio, setPicture, setVideo, setVideoQuestions,
} = require('./lesson-content-edits.js');
const { receiveVideo } = require('./video-assets.js');
const { toWebp } = require('./webp.js');

const LESSON_ADDRESS = /^\/([a-f0-9-]{36})\/(.+)$/i;
const NOTES = /^notes$/;
const BLOCK = /^components\/(?<type>[^/]+)\/(?<componentId>[^/]+)$/;
const AUDIO = /^audio-player\/(?<componentId>[^/]+)\/audio$/;
const VIDEO = /^video-player\/(?<componentId>[^/]+)\/video$/;
const VIDEO_QUESTIONS = /^video-player\/(?<componentId>[^/]+)\/questions$/;
const ITEM_PICTURE = '(?<componentId>[^/]+)/items/(?<itemId>[^/]+)';
const PICTURES = Object.entries({
  thisOrThat: `this-or-that/${ITEM_PICTURE}/options/(?<optionId>[^/]+)/image`,
  matchWords: `match-words/${ITEM_PICTURE}/image`,
  anagrams: `anagrams/${ITEM_PICTURE}/image`,
  fastWords: `fast-words/${ITEM_PICTURE}/image`,
  illustratedTextPanel: 'illustrated-text-panels/(?<componentId>[^/]+)/pictures/(?<side>leading|trailing)/image',
  textReading: 'text-readings/(?<componentId>[^/]+)/pictures/(?<side>header|text)/image',
}).map(([type, address]) => ({ type, address: new RegExp(`^${address}$`) }));

function refusal(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

// The named parts of an address, decoded, or null when it is another address.
function matchAddress(pattern, address) {
  const match = address.match(pattern);
  if (!match) return null;
  try {
    return Object.fromEntries(Object.entries(match.groups ?? {}).map(([name, value]) => [name, decodeURIComponent(value)]));
  } catch (_error) {
    return null;
  }
}

function checkOrigin(req) {
  if (!req.headers.origin) return;
  let host;
  try { host = new URL(req.headers.origin).host; } catch (_error) { /* An opaque origin is a foreign one. */ }
  if (host !== req.headers.host) throw refusal('Недопустимый источник запроса.', 403);
}

// The addresses the lesson editor saves to, the same for every kind of lesson it opens:
//   PATCH  <prefix>/:id/components/:type/:componentId   the form of a block
//   PUT, DELETE  <prefix>/:id/…/image, …/audio, …/video a file of a block
//   PUT    <prefix>/:id/video-player/:componentId/questions
//   GET, PUT  <prefix>/:id/notes
//
// requireUser(req, res)  the user, or null after answering
// lessons  where the lessons are kept; each function refuses a lesson the user may not edit:
//          open(id, user) → { content }, edit(id, user, change, uploaded) → { payload, result },
//          where uploaded is the address of the file the change puts into the lesson,
//          readNotes(id, user), saveNotes(id, user, input)
// files    save(id, extension, write) → { src, written }, remove(sources)
// checkUpload(user)  refuses a user who uploads too much
// acceptsVideo  whether a video may be uploaded or taken away
function createLessonEditRoutes({ prefix, requireUser, lessons, files, checkUpload = () => {}, acceptsVideo = true }) {
  const picture = {
    find: findPicture,
    set: (content, place, file) => setPicture(content, place, file?.src ?? null),
    receive: async (req, id) => {
      const image = await toWebp((await readImageBody(req)).buffer);
      return files.save(id, '.webp', target => fs.promises.writeFile(target, image));
    },
  };
  const audio = {
    find: (content, { componentId }) => findAudioPlayer(content, componentId),
    set: (content, { componentId }, file) => setAudio(content, componentId, file?.src ?? null),
    receive: async (req, id) => {
      const { buffer, extension } = await readAudioBody(req);
      return files.save(id, extension, target => fs.promises.writeFile(target, buffer));
    },
  };
  const video = {
    find: (content, { componentId }) => findVideoPlayer(content, componentId),
    set: (content, { componentId }, file) => setVideo(content, componentId, file?.src ?? null, file?.written.durationMs),
    receive: (req, id) => files.save(id, '.mp4', target => receiveVideo(req, target)),
  };

  // A file that stays behind only takes room, so a failure to remove it is reported and changes nothing else.
  function removeFiles(sources) {
    try {
      files.remove(sources);
    } catch (error) {
      console.error('Cannot remove the files of a lesson:', sources, error);
    }
  }

  // The place is checked before any byte is received, and again when the file is put into the lesson.
  async function changeFile(req, id, user, { find, set, receive }, place) {
    find(lessons.open(id, user).content, place);
    if (req.method === 'PUT') checkUpload(user);
    const file = req.method === 'PUT' ? await receive(req, id) : null;
    let edited;
    try {
      edited = lessons.edit(id, user, content => set(content, place, file), file?.src);
    } catch (error) {
      if (file) removeFiles([file.src]);
      throw error;
    }
    removeFiles(edited.result);
    return edited.payload;
  }

  // What to do for the address, or null when it is not one of the editor's.
  function findAction(method, address) {
    let place;
    if (method === 'PATCH' && (place = matchAddress(BLOCK, address))) {
      return async (req, id, user) => {
        const changes = await readJsonBody(req);
        return lessons.edit(id, user, content => editBlock(content, { ...place, changes })).payload;
      };
    }
    if (method === 'GET' && NOTES.test(address)) return (_req, id, user) => lessons.readNotes(id, user);
    if (method === 'PUT' && NOTES.test(address)) {
      return async (req, id, user) => lessons.saveNotes(id, user, await readJsonBody(req));
    }
    if (method === 'PUT' && (place = matchAddress(VIDEO_QUESTIONS, address))) {
      return async (req, id, user) => {
        const input = await readJsonBody(req);
        return lessons.edit(id, user, content => setVideoQuestions(content, place.componentId, input ?? {})).payload;
      };
    }
    if (method !== 'PUT' && method !== 'DELETE') return null;
    const change = (kind, at) => (req, id, user) => changeFile(req, id, user, kind, at);
    for (const { type, address: pattern } of PICTURES) {
      if ((place = matchAddress(pattern, address))) return change(picture, { type, ...place });
    }
    if ((place = matchAddress(AUDIO, address))) return change(audio, place);
    if (acceptsVideo && (place = matchAddress(VIDEO, address))) return change(video, place);
    return null;
  }

  // Answers a request to one of the addresses above; returns false for any other.
  async function handle(req, res, pathname) {
    const match = pathname.startsWith(`${prefix}/`) && pathname.slice(prefix.length).match(LESSON_ADDRESS);
    const action = match && findAction(req.method, match[2]);
    if (!action) return false;
    const user = requireUser(req, res);
    if (!user) return true;
    try {
      if (req.method !== 'GET') checkOrigin(req);
      json(res, 200, await action(req, match[1], user));
    } catch (error) {
      if (!error.statusCode) console.error('Cannot save the lesson:', req.method, pathname, error);
      json(res, error.statusCode || 500, { error: error.statusCode ? error.message : 'Не удалось сохранить изменения.' });
    }
    return true;
  }

  return { handle };
}

module.exports = { createLessonEditRoutes };
