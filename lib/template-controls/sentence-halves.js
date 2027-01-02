'use strict';

const { normalizeSentenceMatching } = require('../../assets/components/sentence-matching.js');
const {
  countWord, cycle, exactList, flag, integer, listSchema, requiredText, stripMarkdown, warnCyrillic,
} = require('./helpers.js');

// Sentences split in two halves; the student matches them. The task shows the teacher the
// letter of each start's ending, so the key holds only the explanations, when there are any.

const EXAMPLE_ITEMS = Object.freeze([
  { left: 'Flash Kid has got', right: 'curly hair and big eyes.' },
  { left: 'Moon Girl hasn’t got', right: 'a cape, but she has got a mask.' },
  { left: 'Have you got', right: 'a superhero suit at home?' },
  { left: 'Fire Boy and Ice Girl have got', right: 'special belts with tools.' },
  { left: 'Forest Elf has got', right: 'green hair and pointed ears.' },
  { left: 'Has Night Fox got', right: 'orange gloves?' },
]);

module.exports = {
  type: 'sentenceHalves',
  label: 'Соединить половинки предложений',
  group: 'grammar',
  description: 'Соединить начала и концы предложений.',
  params: {
    pairs: integer('Пар', 2, 12, 6),
    explanations: flag('Пояснения к ответам', false),
  },
  chrome: ['title'],
  usesGrammar: true,
  fields: ['items'],
  schema: ({ params }) => {
    const properties = {
      left: { type: 'string', minLength: 1 },
      right: { type: 'string', minLength: 1 },
      ...(params.explanations && { explanation: { type: 'string', minLength: 1 } }),
    };
    return {
      items: listSchema(params.pairs, {
        type: 'object', additionalProperties: false, required: Object.keys(properties), properties,
      }),
    };
  },
  rules: ({ params, f }) => [
    `Create exactly ${countWord(params.pairs)} ${f.items}. Each left + " " + right must form one natural sentence using the target grammar. Split the sentences so that every left half fits exactly one right half. All halves must be distinct.${
      params.explanations ? ' explanation is one short sentence on why the right half fits the left one.' : ''}`,
  ],
  defaultInstructions: '',
  build({ items }, context) {
    const { id, params, chrome } = context;
    warnCyrillic(items, context);
    const pairs = exactList(items, params.pairs, 'пар', context).map((item, index) => {
      const where = `паре ${index + 1}`;
      // The component keeps no explanations; the answer key reads them from the data.
      if (params.explanations) requiredText(item?.explanation, `пояснение в ${where}`, context);
      return {
        left: requiredText(stripMarkdown(item?.left, where, context), `левую часть в ${where}`, context),
        right: requiredText(stripMarkdown(item?.right, where, context), `правую часть в ${where}`, context),
      };
    });
    return normalizeSentenceMatching({
      type: 'sentenceMatching',
      id,
      title: chrome.title ?? 'Match the sentence halves.',
      instruction: `Match 1–${pairs.length} with A–${String.fromCharCode(64 + pairs.length)}.`,
      items: pairs.map((pair, index) => ({ id: `pair-${index + 1}`, ...pair })),
    });
  },
  answerKeyProblem: params => (params.explanations ? null : 'без пояснений ключ не нужен: учитель видит верные буквы в задании'),
  answerKey: ({ data }) => ({
    list: false,
    lines: data.items.map((item, index) => `**${index + 1}.** ${String(item.explanation).trim()}`),
  }),
  example: ({ params }) => ({
    // Repeated example pairs would not be distinct, so number them past the list.
    items: cycle(EXAMPLE_ITEMS, params.pairs).map((pair, index) => ({
      ...(index < EXAMPLE_ITEMS.length ? pair : { left: `${index + 1}. ${pair.left}`, right: `${pair.right} (${index + 1})` }),
      ...(params.explanations && { explanation: '“Have got” shows what someone has.' }),
    })),
  }),
};
