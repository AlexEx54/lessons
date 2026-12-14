'use strict';

const { LABEL_LENGTH, MAX_SECTORS, MIN_SECTORS, TASK_LENGTH, normalizeSpinWheel } = require('../../assets/components/spin-wheel-model.js');
const {
  assertUnique, blockName, countWord, cycle, exactList, fail, integer, listSchema, oneLine, plainTextRule, requiredText,
  stripMarkdown, warnCyrillic,
} = require('./helpers.js');

// Spin the wheel: each sector has a short label on the wheel and a speaking task shown
// where it stops. What the tasks are about — the picture of the lesson, its vocabulary
// or the topic of the stage — is in the instructions.

const EXAMPLE_SECTORS = Object.freeze([
  { label: 'Describe it', task: 'Describe the picture in three sentences.' },
  { label: 'Colours', task: 'Name five colours you can see in the picture.' },
  { label: 'Use a new word', task: 'Make a sentence about your home with one of the new words.' },
  { label: 'Where is it?', task: 'Choose a thing in the picture and say where it is.' },
  { label: 'My favourite', task: 'Which thing in the picture do you like most? Say why.' },
  { label: 'Spell it', task: 'Spell two of the new words without looking.' },
  { label: 'Opposites', task: 'Choose a new word and say its opposite.' },
  { label: 'Story time', task: 'Tell a short story about the people in the picture.' },
]);

function shortText(value, max, what, where, context) {
  const text = requiredText(oneLine(stripMarkdown(value, where, context)), what, context);
  if (text.length > max) fail(`${blockName(context)}: ${what} длиннее ${max} символов: «${text}».`);
  return text;
}

module.exports = {
  type: 'spinWheel',
  label: 'Колесо',
  group: 'speaking',
  description: 'Колесо с устными заданиями: где остановится, то и делаем. О чём задания, говорят указания.',
  params: { sectors: integer('Секторов', MIN_SECTORS, MAX_SECTORS, 6) },
  chrome: ['title', 'instruction'],
  fields: ['items'],
  schema: ({ params }) => ({
    items: listSchema(params.sectors, {
      type: 'object',
      additionalProperties: false,
      required: ['label', 'task'],
      properties: {
        label: { type: 'string', minLength: 1 },
        task: { type: 'string', minLength: 1 },
      },
    }),
  }),
  rules: ({ params, f }) => [
    `${f.items}: exactly ${countWord(params.sectors)} sectors of a spin-the-wheel game: the wheel stops on one sector and the learner does its task out loud. label is the name of the sector on the wheel, one to three words and at most ${LABEL_LENGTH} characters; task is one or two sentences to the learner, at most ${TASK_LENGTH} characters.`,
    'The sectors come up in random order, so every task stands on its own and takes a minute or two. All labels are different, and every task is different in kind, not only in its words.',
    plainTextRule([f.items]),
  ],
  defaultInstructions: 'Mix short speaking tasks about the picture of the stage, if there is one, with tasks that use the lesson vocabulary.',
  build({ items }, context) {
    const { id, params, chrome } = context;
    warnCyrillic(items, context);
    const sectors = exactList(items, params.sectors, 'секторов', context).map((item, index) => {
      const where = `секторе ${index + 1}`;
      return {
        // Neutral ids: a label may hold characters an id cannot.
        id: `option-${index + 1}`,
        label: shortText(item?.label, LABEL_LENGTH, `подпись сектора ${index + 1}`, where, context),
        task: shortText(item?.task, TASK_LENGTH, `задание сектора ${index + 1}`, where, context),
      };
    });
    // Two equal labels would look like one sector coming up twice.
    assertUnique(sectors.map(sector => sector.label), 'подписи секторов', context);
    try {
      return normalizeSpinWheel({
        type: 'spinWheel',
        id,
        title: chrome.title ?? 'Spin the wheel',
        instruction: chrome.instruction ?? 'Spin the wheel and do the task it stops on.',
        items: sectors,
      });
    } catch (error) {
      // The model's errors do not say which block they come from.
      return fail(`${blockName(context)}: ${error.message}`);
    }
  },
  example: ({ params }) => ({ items: cycle(EXAMPLE_SECTORS, params.sectors) }),
};
