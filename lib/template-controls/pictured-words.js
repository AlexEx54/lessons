'use strict';

const { assertUnique, cycle, exactList, listSchema, oneLine, requiredText } = require('./helpers.js');

// What the word games with pictures share: the model writes `{ word, imagePrompt }` for every word.

const EXAMPLE_WORDS = Object.freeze([
  'shelf', 'mirror', 'sofa', 'clock', 'window', 'lamp', 'chair', 'table', 'door', 'plant', 'carpet', 'bookcase',
]);

const PICTURE_RULE = 'Every imagePrompt is one or two sentences in English: a single clearly recognizable object or action in the centre, a warm soft cartoon illustration on a plain light background, with no text, letters or numbers anywhere in the picture.';

function picturedWordsSchema(count) {
  return listSchema(count, {
    type: 'object',
    additionalProperties: false,
    required: ['word', 'imagePrompt'],
    properties: {
      word: { type: 'string', minLength: 1 },
      imagePrompt: { type: 'string', minLength: 1 },
    },
  });
}

function buildPicturedWords(items, count, context) {
  const words = exactList(items, count, 'слов', context).map((item, index) => ({
    // Neutral ids: the learner's page must not name the word.
    id: `word-${index + 1}`,
    word: oneLine(requiredText(item?.word, `слово ${index + 1}`, context)),
    imagePrompt: oneLine(requiredText(item?.imagePrompt, `картинка слова ${index + 1}`, context)),
  }));
  // Two equal words would show two pictures with one answer.
  assertUnique(words.map(item => item.word), 'слова', context);
  return words;
}

const examplePicturedWords = count => cycle(EXAMPLE_WORDS, count).map(word => ({
  word, imagePrompt: `A ${word} in the centre, warm soft cartoon illustration on a plain light background, no text.`,
}));

module.exports = { PICTURE_RULE, buildPicturedWords, examplePicturedWords, picturedWordsSchema };
