(function initStashRules(root) {
  'use strict';
  // The rules of «Копилка» for the server and the pages: how a text becomes words, which cards are asked and when a word
  // comes back. Days are strings YYYY-MM-DD of the student's own calendar.

  const MAX_TEXT = 1000;
  // More than anyone saves from a board at once.
  const MAX_BATCH = 200;
  // A word comes back after so many days, each time it was remembered later. After the last step it is learned.
  const STEPS = Object.freeze([1, 3, 7, 14, 30, 60]);
  // A longer text is a rule or a story rather than a word to choose from four.
  const MAX_WORD = 80;

  // «umbrella — зонт» on one line is a word with its translation.
  function splitWords(value) {
    const text = value.trim();
    const [, word, note] = text.match(/^([^\n]+?)\s+[—–=-]\s+([^\n]+)$/) ?? [];
    return word ? { text: word, note } : { text, note: '' };
  }
  const isMultiline = text => text.trim().includes('\n');
  // Every line of a list as a card of its own.
  const splitLines = text => text.split('\n').filter(line => line.trim()).map(splitWords);

  // Two cards are the same when they differ only in case, spaces or «ё». A picture without words is known by its file.
  const wordKey = text => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru').replaceAll('ё', 'е');
  const cardKey = ({ text, picture }) => wordKey(text) || picture;

  const isWord = text => !isMultiline(text) && text.length <= MAX_WORD;

  // What the review does with the card:
  //   text     — nothing, it is not a word;
  //   off      — nothing, the teacher turned it off;
  //   missing  — nothing until it has both a word and something to ask it by;
  //   learning — asks it when its day comes;
  //   learned  — nothing more.
  // `progress` is one student's: { step, dueOn, isNew }.
  function stateOf({ text, note, picture, repeats, progress }) {
    if (!isWord(text)) return 'text';
    if (!repeats) return 'off';
    if (!text || !(note || picture)) return 'missing';
    return progress?.step >= STEPS.length ? 'learned' : 'learning';
  }

  function addDays(day, count) {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + count);
    return date.toISOString().slice(0, 10);
  }
  const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

  // A new word is asked from the next day on. `isNew` stays until the first answer.
  const firstProgress = createdAt => ({ step: 0, dueOn: addDays(createdAt.slice(0, 10), STEPS[0]), isNew: true });
  // A forgotten word starts over.
  function nextProgress({ step }, remembered, day) {
    const next = remembered ? step + 1 : 0;
    return { step: next, dueOn: next < STEPS.length ? addDays(day, STEPS[next]) : null };
  }
  const isDue = (card, day) => stateOf(card) === 'learning' && card.progress.dueOn <= day;

  const api = { MAX_TEXT, MAX_BATCH, STEPS, splitWords, isMultiline, splitLines, wordKey, cardKey, isWord, stateOf,
    addDays, daysBetween, firstProgress, nextProgress, isDue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.StashRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
