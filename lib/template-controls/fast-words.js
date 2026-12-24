'use strict';

const { normalizeFastWords, MIN_WORDS, MAX_WORDS, WORD_LENGTH, MIN_QUESTIONS, MAX_QUESTIONS } = require('../../assets/components/fast-words-model.js');
const { blockName, countWord, fail, integer, warnCyrillic } = require('./helpers.js');
const { PICTURE_RULE, buildPicturedWords, examplePicturedWords, picturedWordsSchema } = require('./pictured-words.js');

// Fast words: a word comes up, and the learner presses its picture before the time runs out.
// Where the words come from is in the instructions: the lesson vocabulary, unless the teacher
// writes otherwise. The game itself, its questions and its speed, belongs to the component.

module.exports = {
  type: 'fastWords',
  label: 'Быстрые слова',
  group: 'vocabulary',
  description: 'Игра на скорость: услышать слово и нажать на его картинку. По умолчанию берёт слова урока.',
  params: {
    words: integer('Слов', MIN_WORDS, MAX_WORDS, 10),
    questions: integer('Вопросов в игре', MIN_QUESTIONS, MAX_QUESTIONS, 20),
  },
  chrome: ['title', 'instruction'],
  fields: ['items'],
  contextTypes: ['vocabulary'],
  schema: ({ params }) => ({ items: picturedWordsSchema(params.words) }),
  rules: ({ params, f }) => [
    `${f.items}: exactly ${countWord(params.words)} different words for a quick game: a word comes up, and the learner presses its picture among several others. word is one English word or a short phrase of at most ${WORD_LENGTH} characters; imagePrompt describes the picture that shows it.`,
    PICTURE_RULE,
  ],
  defaultInstructions: [
    'Take the words from the Target Vocabulary of the lesson: the vocabulary list this stage writes itself, or else the one supplied to it. Copy each term exactly. Add words on the topic of the stage only when the vocabulary has too few or there is none.',
    'The pictures appear side by side for a few seconds, so each one must show its word at a glance and be clearly different from every other picture in the set.',
    'If another task of this stage already has a picture for a word, copy that imagePrompt exactly, so that the learner sees the same picture again.',
  ].join('\n'),
  build({ items }, context) {
    const { id, params, chrome } = context;
    warnCyrillic(items, context);
    const task = {
      type: 'fastWords',
      id,
      title: chrome.title ?? 'Fast Words',
      instruction: chrome.instruction ?? 'Listen to the word and press its picture. Be quick!',
      questions: params.questions,
      items: buildPicturedWords(items, params.words, context),
    };
    try {
      return normalizeFastWords(task);
    } catch (error) {
      // The game's errors do not say which block they come from.
      return fail(`${blockName(context)}: ${error.message}`);
    }
  },
  example: ({ params }) => ({ items: examplePicturedWords(params.words) }),
};
