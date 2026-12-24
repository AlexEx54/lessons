'use strict';

const { editLessonDraft } = require('../../lib/lesson-draft-store.js');
const { editBlock, setAudio, setPicture } = require('../../lib/lesson-content-edits.js');

// Edits of a stored draft in one call: the change itself together with loading and saving.
function updateDraftComponent({ id, ownerAdminId, ...edit }, database) {
  return editLessonDraft(id, ownerAdminId, content => editBlock(content, edit), database).draft;
}

function updateDraftPicture({ id, ownerAdminId, imageSrc, ...place }, database) {
  const { draft, result } = editLessonDraft(id, ownerAdminId, content => setPicture(content, place, imageSrc), database);
  return { draft, unusedImageSrcs: result };
}

function updateDraftAudio({ id, ownerAdminId, componentId, audioSrc }, database) {
  const { draft, result } = editLessonDraft(id, ownerAdminId, content => setAudio(content, componentId, audioSrc), database);
  return { draft, unusedAudioSrcs: result };
}

module.exports = { updateDraftAudio, updateDraftComponent, updateDraftPicture };
