'use strict';

// «Пожелания к уроку»: free text typed in «Новый урок» for any template. Code never parses
// it: every model call gets the whole text and the rules for what to take from it.

const MAX_WISHES_LENGTH = 1500;

const WISHES_LABEL = 'Teacher’s wishes for the whole lesson';
const SUPPLIED = `The ${WISHES_LABEL} are supplied in the user message.`;
const LANGUAGE = 'The wishes may be written in Russian or another language; this does not change the language of your answer. Image prompts stay in English.';

function normalizeWishes(raw = '') {
  if (typeof raw !== 'string') throw Object.assign(new Error('Пожелания к уроку должны быть строкой.'), { statusCode: 400 });
  const wishes = raw.replace(/\r\n?/g, '\n').trim();
  if (wishes.length > MAX_WISHES_LENGTH) {
    throw Object.assign(new Error(`Пожелания к уроку должны содержать не более ${MAX_WISHES_LENGTH} символов.`), { statusCode: 400 });
  }
  return wishes;
}

// Stages are written by separate calls: without the names each of them would take on a wish about one.
function stageWishesRules(stage, stages) {
  return [
    SUPPLIED,
    `You are writing only the stage “${stage.title}”. The stages of the lesson: ${stages.map(({ title }) => title).join(', ')}.`,
    'Follow only the wishes that concern the stage you are writing or the lesson as a whole. Ignore a wish about another stage.',
    'Words the teacher asks for belong to the target vocabulary of the lesson. If this stage writes the vocabulary list, put them there first, in the order given: if there are fewer than the list needs, add your own; if there are more, take the first ones. If this stage writes the text or picture the list is later taken from, include them in it. If the list must be taken from supplied material, take it only from there.',
    'The wishes override the content and the picture style described above, in image prompts too. Pictures still contain no text.',
    'The wishes never change the number of items, the format of the answer or the CEFR level, and the content stays appropriate for the age.',
    LANGUAGE,
  ];
}

function coverWishesRules() {
  return [
    SUPPLIED,
    'Follow only the wishes about the theme of the lesson and the style or content of its pictures; they override the style described above. Ignore wishes about words, tasks and separate stages.',
    'The cover still contains no visible text and stays appropriate for the age.',
    LANGUAGE,
  ];
}

function withWishes(message, wishes) {
  return wishes ? `${message}\n\n${WISHES_LABEL}:\n${wishes}` : message;
}

module.exports = { MAX_WISHES_LENGTH, coverWishesRules, normalizeWishes, stageWishesRules, withWishes };
