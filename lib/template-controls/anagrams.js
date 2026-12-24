'use strict';

const { normalizeAnagrams } = require('../../assets/components/anagrams-model.js');
const { blockName, countWord, fail, integer, warnCyrillic } = require('./helpers.js');
const { PICTURE_RULE, buildPicturedWords, examplePicturedWords, picturedWordsSchema } = require('./pictured-words.js');

// Anagrams: the learner puts the shuffled letters of each word in order, with its picture
// as the clue. Where the words come from — the lesson vocabulary, the topic of the stage
// or a list given by the teacher — is in the instructions. `roundSize` splits the words
// into rounds, each with its own stopwatch; by default all of them make one round.

// The game's errors do not say which block they come from.
function anagrams(task, context) {
  try {
    return normalizeAnagrams(task);
  } catch (error) {
    return fail(`${blockName(context)}: ${error.message}`);
  }
}

module.exports = {
  type: 'anagrams',
  label: 'Анаграммы',
  group: 'vocabulary',
  description: 'Собрать слово или фразу из букв по картинке. Какие слова взять, говорят указания блока.',
  params: {
    words: integer('Слов', 3, 10, 5),
    roundSize: integer('Слов в раунде, до', 1, 10, 10),
  },
  chrome: ['title', 'instruction'],
  fields: ['items'],
  schema: ({ params }) => ({ items: picturedWordsSchema(params.words) }),
  rules: ({ params, f }) => [
    `${f.items}: exactly ${countWord(params.words)} different words for an anagram game: the learner sees the letters of each word shuffled and puts them in order. word is one English word or a phrase of up to three words, 3 to 12 letters in all, with no hyphens, apostrophes or digits; imagePrompt describes the picture that shows it.`,
    'Only the exact word is accepted, so where the instructions leave you the choice, avoid words whose letters also spell another common word, such as listen and silent or lemon and melon.',
    PICTURE_RULE,
  ],
  defaultInstructions: 'Choose concrete words connected to the topic of the stage that are easy to recognize in a small picture.',
  build({ items }, context) {
    const { id, params, chrome } = context;
    warnCyrillic(items, context);
    return anagrams({
      type: 'anagrams',
      id,
      title: chrome.title ?? 'Unscramble the words',
      instruction: chrome.instruction ?? 'Put the letters in order to name the things in the pictures.',
      items: buildPicturedWords(items, params.words, context),
      roundSize: params.roundSize,
    }, context);
  },
  example: ({ params }) => ({ items: examplePicturedWords(params.words) }),
};
