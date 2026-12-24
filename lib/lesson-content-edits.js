'use strict';

// Changes to the content of a lesson ({ stages }) that a teacher makes in the editor. The functions know nothing
// about where the lesson is kept: a draft and a teacher's own lesson are edited by the same rules.
// Each one changes the content in place or refuses with a message and a status, leaving the saving to the store.
const { findComponentMatches } = require('../assets/components/component-tree.js');
// Составные компоненты регистрируют своих детей в ComponentTree при загрузке
// модуля. Без cardRow обходчик не увидит markdownCard внутри ряда.
require('../assets/components/card-row.js');
const { normalizeVideoQuestions } = require('../assets/components/video-player.js');
const { ANSWER_KEY_TYPES, applyComponentEdit, componentAnswerKey, isEditableType } = require('./lesson-component-edits.js');
const { setSlotImage } = require('./lesson-image-slots.js');

function refuse(message, statusCode) {
  throw Object.assign(new Error(message), { statusCode });
}

function onlyMatch(matches, what) {
  if (matches.length === 0) refuse(`В уроке не найден ${what}.`, 404);
  if (matches.length > 1) refuse(`В уроке несколько блоков или элементов с одинаковым id: ${what}.`, 409);
  return matches[0];
}

function findBlock(content, type, componentId, name) {
  return onlyMatch(findComponentMatches(content.stages, type, componentId), name ? `блок «${name}»` : 'блок');
}

// The key card of an exercise changes only with the exercise.
function isLinkedAnswerKey(content, type, componentId) {
  if (type !== 'markdownCard' || !componentId.endsWith('-answer-key')) return false;
  const exerciseId = componentId.slice(0, -'-answer-key'.length);
  return ANSWER_KEY_TYPES.some(exercise => findComponentMatches(content.stages, exercise, exerciseId).length > 0);
}

// Rebuilds the key card of an exercise from its new answers.
function updateAnswerKey(content, component) {
  const key = componentAnswerKey(component);
  if (!key) return;
  const cards = findComponentMatches(content.stages, 'markdownCard', key.id);
  if (cards.length !== 1) refuse('Связанный ключ ответов отсутствует или дублируется.', 409);
  Object.assign(cards[0], key);
}

// Saves the form of any block listed in lesson-component-edits.js.
function editBlock(content, { type, componentId, changes }) {
  if (!isEditableType(type)) refuse('В уроке не найден блок.', 404);
  const component = findBlock(content, type, componentId);
  if (isLinkedAnswerKey(content, type, componentId)) {
    refuse('Измените ответы и пояснения в связанном задании: ключ обновляется автоматически.', 409);
  }
  applyComponentEdit(component, changes);
  updateAnswerKey(content, component);
}

function listItems(component, name) {
  if (!Array.isArray(component.items)) refuse(`Структура блока «${name}» повреждена.`, 409);
  return component.items;
}

const itemPicture = name => ({
  name,
  find: (component, { itemId }) => onlyMatch(listItems(component, name).filter(item => item?.id === itemId), `элемент блока «${name}»`),
});

const sidePicture = (name, fields) => ({
  name,
  find: (component, { side }) => component[fields[side]],
});

// Blocks with pictures: `find` gives the place of one picture, { imagePrompt, imageSrc? }, inside the block.
const PICTURE_BLOCKS = {
  // The only pictures a lesson may have without a prompt.
  thisOrThat: {
    name: 'This or That',
    promptOptional: true,
    find: (component, { itemId, optionId }) => onlyMatch(listItems(component, 'This or That')
      .filter(item => item?.id === itemId && Array.isArray(item.options))
      .flatMap(item => item.options.filter(option => option?.id === optionId)), 'вариант блока «This or That»'),
  },
  matchWords: itemPicture('Match the Words'),
  anagrams: itemPicture('Анаграммы'),
  fastWords: itemPicture('Быстрые слова'),
  illustratedTextPanel: sidePicture('Иллюстрированная панель', { leading: 'leadingPicture', trailing: 'trailingPicture' }),
  textReading: sidePicture('Текст для чтения', { header: 'headerImage', text: 'textImage' }),
};

// `place` is { type, componentId } with { itemId }, { itemId, optionId } or { side }, as the block needs.
function findPicture(content, place) {
  const { name, promptOptional, find } = PICTURE_BLOCKS[place.type];
  const picture = find(findBlock(content, place.type, place.componentId, name), place);
  if (!promptOptional && (typeof picture?.imagePrompt !== 'string' || !picture.imagePrompt.trim())) {
    refuse(`В блоке «${name}» нет места для изображения.`, 404);
  }
  return picture;
}

// The three functions below put a file into the lesson, or take it away when the source is null,
// and return the sources that nothing in the lesson refers to any more.
function setPicture(content, place, imageSrc) {
  return setSlotImage(content, findPicture(content, place), imageSrc);
}

function setSource(content, component, field, src) {
  const previous = component[field];
  if (src === null) delete component[field];
  else component[field] = src;
  return previous && !JSON.stringify(content).includes(JSON.stringify(previous)) ? [previous] : [];
}

function findAudioPlayer(content, componentId) {
  const player = findBlock(content, 'audioPlayer', componentId, 'Аудиоплеер');
  if (typeof player.script !== 'string' || !player.script.trim()) refuse('Структура блока «Аудиоплеер» повреждена.', 409);
  return player;
}

function setAudio(content, componentId, audioSrc) {
  return setSource(content, findAudioPlayer(content, componentId), 'audioSrc', audioSrc);
}

function findVideoPlayer(content, componentId) {
  return findBlock(content, 'videoPlayer', componentId, 'Видеоплеер');
}

// The questions belong to moments of the old video, so they go with it.
function setVideo(content, componentId, videoSrc, durationMs) {
  const player = findVideoPlayer(content, componentId);
  player.questions = [];
  if (videoSrc === null || durationMs === undefined) delete player.durationMs;
  else player.durationMs = durationMs;
  return setSource(content, player, 'videoSrc', videoSrc);
}

function setVideoQuestions(content, componentId, { questions, expectedVideoSrc }) {
  const player = findVideoPlayer(content, componentId);
  if (!player.videoSrc || player.videoSrc !== expectedVideoSrc) refuse('Видео изменилось. Откройте редактор заново.', 409);
  if (!Array.isArray(questions)) refuse('Ожидался список вопросов.', 400);
  try {
    player.questions = normalizeVideoQuestions(questions, player.durationMs);
  } catch (error) {
    refuse(error.message, 400);
  }
}

module.exports = {
  editBlock, findAudioPlayer, findPicture, findVideoPlayer, setAudio, setPicture, setVideo, setVideoQuestions,
};
