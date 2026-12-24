'use strict';

const {
  HELP_LINE_LENGTH, HELP_LISTS, MAX_CARDS, MAX_HELP_LINES, MIN_CARDS, TASK_LENGTH, normalizeTaskCards,
} = require('../../assets/components/task-cards-model.js');
const {
  blockName, countWord, cycle, exactList, fail, flag, integer, listSchema, plainTextRule, shortText, warnCyrillic,
} = require('./helpers.js');

// Numbered cards with a speaking task on the back of each, and one Student Help under all
// of them. What the tasks are about and where the words of the help come from — the picture
// of the lesson, its story, its vocabulary — is in the instructions.

const EXAMPLE_TASKS = Object.freeze([
  'What woke the girl up in the morning?',
  'Describe the weather in three sentences.',
  'Tell what she saw on her way to school.',
  'She lost her wallet. What did she do next?',
  'What did she find in the street?',
  'How did she feel at the bus stop? Why?',
  'What would you do in a power cut?',
  'Tell the story from the end to the beginning.',
  'Ask your teacher two questions about the story.',
  'Give the story a new title and say why it fits.',
  'What was the best moment of her day?',
  'Say what will happen to the girl tomorrow.',
]);

const EXAMPLE_HELP = Object.freeze({
  vocabulary: ['alarm clock', 'puddle', 'wallet', 'bus stop', 'storm', 'key', 'power cut'],
  phrases: ['I woke up late', 'I ran to school', 'I saw a big puddle', 'I found a silver key', 'I felt very surprised'],
  sentenceStarters: ['First, my alarm clock…', 'On my way, I saw…', 'Suddenly, a big storm…', 'In the street, I found…', 'In the end, I went…'],
});

// How many lines each column of the help has.
const helpCounts = params => ({ vocabulary: params.words, phrases: params.phrases, sentenceStarters: params.starters });

module.exports = {
  type: 'taskCards',
  label: 'Карточки с заданиями',
  group: 'speaking',
  description: 'Карточки с устными заданиями и общая помощь под ними. О чём задания, говорят указания.',
  params: {
    cards: integer('Карточек', MIN_CARDS, MAX_CARDS, 9),
    help: flag('Student Help под карточками', true),
    words: integer('Слов в помощи', 2, MAX_HELP_LINES, 7),
    phrases: integer('Фраз в помощи', 2, MAX_HELP_LINES, 5),
    starters: integer('Начал предложений в помощи', 2, MAX_HELP_LINES, 5),
  },
  chrome: ['instruction'],
  fields: ['tasks', 'help'],
  schema: ({ params }) => ({
    tasks: listSchema(params.cards),
    ...(params.help && {
      help: {
        type: 'object',
        additionalProperties: false,
        required: [...HELP_LISTS],
        properties: Object.fromEntries(HELP_LISTS.map(name => [name, listSchema(helpCounts(params)[name])])),
      },
    }),
  }),
  rules: ({ params, f }) => [
    `${f.tasks}: exactly ${countWord(params.cards)} short speaking tasks, one for each numbered card. The learner picks a number, turns the card over and does its task out loud. A task is one or two short sentences to the learner, at most ${TASK_LENGTH} characters together.`,
    'The learner turns the cards in any order, so every task stands on its own, does not mention other cards and takes a minute or two. Every task is different in kind, not only in its words.',
    ...(params.help ? [
      `${f.help} stays on the screen for all the cards together: vocabulary is exactly ${countWord(params.words)} useful words, phrases is exactly ${countWord(params.phrases)} short ready-made phrases, sentenceStarters is exactly ${countWord(params.starters)} beginnings of a sentence, each ending with "…". One line is at most ${HELP_LINE_LENGTH} characters. The help supports the tasks but never gives the answer to one of them.`,
    ] : []),
    plainTextRule([f.tasks, ...(params.help ? [f.help] : [])]),
  ],
  defaultInstructions: 'Mix questions, descriptions and short stories about the topic of the stage. Take the words of the help from the lesson vocabulary.',
  build({ tasks, help }, context) {
    const { id, params, chrome } = context;
    warnCyrillic({ tasks, help }, context);
    const items = exactList(tasks, params.cards, 'карточек', context).map((task, index) => ({
      id: `card-${index + 1}`,
      task: shortText(task, TASK_LENGTH, `задание карточки ${index + 1}`, `карточке ${index + 1}`, context),
    }));
    const helpLines = name => exactList(help?.[name], helpCounts(params)[name], `строк помощи ${name}`, context)
      .map((line, index) => shortText(line, HELP_LINE_LENGTH, `строка ${index + 1} помощи ${name}`, `помощи ${name}`, context));
    try {
      return normalizeTaskCards({
        type: 'taskCards',
        id,
        instruction: chrome.instruction ?? 'Choose a card and do the task.',
        items,
        ...(params.help && { help: Object.fromEntries(HELP_LISTS.map(name => [name, helpLines(name)])) }),
      });
    } catch (error) {
      // The model's errors do not say which block they come from.
      return fail(`${blockName(context)}: ${error.message}`);
    }
  },
  example: ({ params }) => ({
    tasks: cycle(EXAMPLE_TASKS, params.cards),
    ...(params.help && {
      help: Object.fromEntries(HELP_LISTS.map(name => [name, cycle(EXAMPLE_HELP[name], helpCounts(params)[name])])),
    }),
  }),
};
