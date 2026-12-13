'use strict';

const { normalizeMessageThread, messageThreadText } = require('../../assets/components/message-thread.js');
const { blockName, choice, countWord, exactList, fail, integer, listSchema, plainTextRule, warnCyrillic } = require('./helpers.js');

// A chat the student reads. Voice messages come as scripts: the teacher records them in the draft.

const STRING = { type: 'string', minLength: 1 };
const NAMES = ['Alex', 'Sam', 'Lou', 'Jo'];
const EXAMPLE = [
  ['Fri, 3 May', '18:40', 'Are we still going to the lake tomorrow?'],
  ['Fri, 3 May', '18:42', 'Yes! Where shall we meet?'],
  ['Fri, 3 May', '18:45', 'At the station, the train leaves at nine.'],
  ['Fri, 3 May', '19:02', 'Do we need tickets?'],
  ['Fri, 3 May', '19:05', 'I bought them online, don’t worry.'],
  ['Sat, 4 May', '08:31', 'I’m on the bus, I’ll be about ten minutes late. Can you wait for me at the entrance?'],
  ['Sat, 4 May', '08:33', 'No problem, we’re by the ticket machines.'],
  ['Sat, 4 May', '08:44', 'I can see you!'],
  ['Sat, 4 May', '08:45', 'Great, the train is already here.'],
  ['Sat, 4 May', '08:46', 'Run!'],
  ['Sat, 4 May', '08:47', 'Made it. See you in the second carriage.'],
  ['Sat, 4 May', '08:47', 'Coming!'],
];

const object = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

module.exports = {
  type: 'messageThread',
  label: 'Переписка',
  group: 'comprehension',
  description: 'Чат двух–четырёх человек с временем, днями и голосовыми сообщениями.',
  params: {
    people: integer('Участников', 2, 4, 2, { atMost: 'messages' }),
    messages: integer('Сообщений', 3, 12, 6),
    stamps: choice('Отметки', { none: 'Без времени', time: 'Время', day: 'День и время' }, 'time'),
    voices: integer('Голосовых', 0, 3, 0, { atMost: 'messages' }),
  },
  chrome: ['title'],
  fields: ['thread'],
  outputs: { text: 'text' },
  schema: ({ params }) => ({
    thread: object({
      people: listSchema(params.people),
      messages: listSchema(params.messages, object({
        speaker: { type: 'integer', minimum: 0, maximum: params.people - 1 },
        ...(params.stamps === 'day' && { day: STRING }),
        ...(params.stamps !== 'none' && { time: STRING }),
        ...(params.voices > 0 && { voice: { type: 'boolean' } }),
        text: STRING,
      })),
    }),
  }),
  rules: ({ params, f }) => [
    `${f.thread}: a chat between exactly ${countWord(params.people)} people with distinct short first names (people), and exactly ${countWord(params.messages)} messages in the order they were sent. speaker is a zero-based index into people; every person writes at least one message.`,
    params.stamps !== 'none' && 'time is when the message was sent, in 24-hour HH:MM format.',
    params.stamps === 'day' && 'day is a short date label such as "Fri, 3 May"; messages sent on the same day repeat the same label.',
    params.voices > 0 && `Exactly ${countWord(params.voices)} of the messages have voice: true; their text is what the person says aloud in a voice message, natural and spoken. All other messages have voice: false.`,
    plainTextRule([f.thread]),
  ],
  defaultInstructions: 'Write a natural chat connected to the topic. Give the people a reason to write to each other.',
  build({ thread }, context) {
    const { id, params, chrome } = context;
    warnCyrillic(thread, context);
    const messages = exactList(thread?.messages, params.messages, 'сообщений', context);
    const voices = messages.filter(message => message?.voice === true).length;
    if (voices !== params.voices) fail(`${blockName(context)}: нужно ровно ${params.voices} голосовых, получено ${voices}.`);
    return normalizeMessageThread({
      type: 'messageThread',
      id,
      title: chrome.title ?? 'Read the chat.',
      people: exactList(thread.people, params.people, 'участников', context),
      messages: messages.map(({ speaker, day, time, voice, text }, index) => ({
        speaker,
        ...(params.stamps === 'day' && { day }),
        ...(params.stamps !== 'none' && { time }),
        ...(voice ? { audio: { type: 'audioPlayer', id: `${id}-voice-${index + 1}`, title: 'Voice message', script: text } } : { text }),
      })),
    });
  },
  exports: component => ({ text: messageThreadText(component) }),
  // The voice messages fall on the longer lines, wherever they are in the chat.
  example: ({ params }) => {
    const lines = EXAMPLE.slice(0, params.messages);
    const voiced = lines.map((line, index) => index).sort((a, b) => lines[b][2].length - lines[a][2].length).slice(0, params.voices);
    return {
      thread: {
        people: NAMES.slice(0, params.people),
        messages: lines.map(([day, time, text], index) => ({
          speaker: index % params.people,
          ...(params.stamps === 'day' && { day }),
          ...(params.stamps !== 'none' && { time }),
          ...(params.voices > 0 && { voice: voiced.includes(index) }),
          text,
        })),
      },
    };
  },
};
