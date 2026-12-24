(function initFastWordsModel(root) {
  'use strict';
  // Fast words: a word comes up and the learner presses its picture before the time bar runs out.
  // One bar lasts for the whole game: it drains faster and faster, and every answer fills it up a little.
  // The slow game has no bar. Everything on the board follows from the shared state and the clock:
  // `at` of an action is the server's time, and nothing but the actions themselves changes the state.
  const exercises = () => root.ExerciseState || require('./exercise-state.js');
  const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  const MIN_WORDS = 4, MAX_WORDS = 12, WORD_LENGTH = 40;
  const MIN_QUESTIONS = 10, MAX_QUESTIONS = 40;
  const MODES = ['slow', 'fast'];
  // The number of pictures grows from the first to the second during the game.
  const FIRST_PICTURES = 3, LAST_PICTURES = 6;
  // "Get ready" before the first word, and the right picture on show before the next one.
  const READY_MS = 1800, ANSWER_MS = 1000;
  // How long a full bar lasts at the beginning and at the end of the game, at the usual pace.
  const FIRST_BAR_MS = 25000, LAST_BAR_MS = 12000;
  // The part of the bar an answer gives back. After a mistake it is less, so guessing does not pay.
  const REFILL = .2, REFILL_AFTER_MISTAKE = .1;
  // In the fast game a learner who thinks for long loses the wrong pictures one by one.
  const FIRST_HINT_MS = 4000, NEXT_HINT_MS = 2000;
  // The teacher's pace, in percent of the usual one.
  const PACE = Object.freeze({ min: 40, max: 200, step: 20, usual: 100 });
  const POINTS = 100, STREAK_POINTS = 150, STREAK = 5, MISTAKE_POINTS = 50;

  function fail(message) { throw Object.assign(new Error(message), { statusCode: 400 }); }
  // Another participant got there first: the page shows the fresh state instead of an error.
  function conflict(message) { throw Object.assign(new Error(message), { statusCode: 409 }); }
  function keys(value, allowed) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !allowed.includes(key))) fail('Некорректные поля игры «Быстрые слова».');
  }
  function plain(value, maximum, what) {
    if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[<>\r\n]/.test(value)) {
      fail(`${what}: нужен обычный текст длиной до ${maximum} символов.`);
    }
    return value.trim().replace(/\s+/g, ' ');
  }
  function normalizeFastWords(data) {
    keys(data, ['type', 'id', 'title', 'instruction', 'questions', 'items']);
    if (data.type !== 'fastWords' || typeof data.id !== 'string' || !ID.test(data.id)) fail('Некорректный id игры «Быстрые слова».');
    if (!Number.isInteger(data.questions) || data.questions < MIN_QUESTIONS || data.questions > MAX_QUESTIONS) {
      fail(`Вопросов должно быть от ${MIN_QUESTIONS} до ${MAX_QUESTIONS}.`);
    }
    if (!Array.isArray(data.items) || data.items.length < MIN_WORDS || data.items.length > MAX_WORDS) {
      fail(`Слов должно быть от ${MIN_WORDS} до ${MAX_WORDS}.`);
    }
    const ids = new Set(), words = new Set();
    const items = data.items.map((item, index) => {
      keys(item, ['id', 'word', 'imagePrompt', 'imageSrc']);
      if (typeof item.id !== 'string' || !ID.test(item.id) || ids.has(item.id)) fail('Id слов должны быть уникальными.');
      ids.add(item.id);
      const word = plain(item.word, WORD_LENGTH, `Слово ${index + 1}`);
      // Two equal words would show two pictures with one answer.
      if (words.has(word.toLowerCase())) fail(`Слово «${word}» повторяется.`);
      words.add(word.toLowerCase());
      return { id: item.id, word, imagePrompt: plain(item.imagePrompt, 500, `Картинка слова ${index + 1}`),
        ...(item.imageSrc != null ? { imageSrc: plain(item.imageSrc, 500, `Файл картинки ${index + 1}`) } : {}) };
    });
    return { type: data.type, id: data.id, title: plain(data.title, 200, 'Заголовок'),
      instruction: plain(data.instruction, 500, 'Инструкция'), questions: data.questions, items };
  }

  // A class shares one seed, so every page works out the same questions and answers a press at once.
  function createLayout() { return { seed: Math.floor(Math.random() * 2 ** 32) }; }
  const taskWithLayout = (component, layout) => (layout ? { ...component, seed: layout.seed } : component);
  function presentation(component, layout) {
    const { type, id, title, instruction, questions, seed, items } = taskWithLayout(component, layout);
    return { type, id, title, instruction, questions, seed,
      items: items.map(({ id: itemId, word, imageSrc }) => ({ id: itemId, word, ...(imageSrc ? { imageSrc } : {}) })) };
  }
  // The mulberry32 generator: numbers from 0 to 1 that depend on the seed alone.
  function randomFrom(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
    };
  }
  // The questions of one game: `{ itemId, optionIds }` in order. The words go round in shuffled passes,
  // so each comes up equally often and never twice in a row.
  function gameQuestions(task, game) {
    const random = randomFrom(task.seed + game), { shuffle } = exercises();
    const ids = task.items.map(item => item.id);
    const last = Math.min(LAST_PICTURES, ids.length);
    const order = [];
    while (order.length < task.questions) {
      const pass = shuffle(ids, random);
      if (pass[0] === order.at(-1)) pass.push(pass.shift());
      order.push(...pass);
    }
    return order.slice(0, task.questions).map((itemId, index) => {
      const count = FIRST_PICTURES + Math.floor(index * (last - FIRST_PICTURES + 1) / task.questions);
      const others = shuffle(ids.filter(id => id !== itemId), random).slice(0, count - 1);
      return { itemId, optionIds: shuffle([itemId, ...others], random) };
    });
  }

  // How long a full bar lasts on the current question.
  function barDuration(task, state) {
    const progress = Math.min(1, state.index / (task.questions - 1));
    return (FIRST_BAR_MS + (LAST_BAR_MS - FIRST_BAR_MS) * progress) * PACE.usual / paceOf(state);
  }
  const paceOf = state => state.pace || PACE.usual;
  // What is left in the bar, from 0 to 1; null in the slow game. The bar stands still until its `at`.
  function barLevel(task, state, now) {
    if (!state.bar) return null;
    return Math.max(0, state.bar.level - Math.max(0, now - state.bar.at) / barDuration(task, state));
  }
  // idle: nothing started yet; ready: the first word is about to come; question: a word waits for its picture;
  // answered: the right picture is on show; over: the game has ended.
  function phase(task, state, now) {
    if (!state.mode) return 'idle';
    if (state.timeUp) return 'over';
    if (now < state.askedAt) return state.index === 0 ? 'ready' : 'answered';
    return state.index === task.questions ? 'over' : 'question';
  }
  // The pictures of the question that are gone by now: the ones tried in vain, then the hints.
  function goneOptions(question, state, now) {
    const wrong = state.wrong || [];
    const waited = now - state.askedAt;
    if (!state.bar || waited < FIRST_HINT_MS) return wrong;
    const hints = 1 + Math.floor((waited - FIRST_HINT_MS) / NEXT_HINT_MS);
    return [...wrong, ...question.optionIds.filter(id => id !== question.itemId && !wrong.includes(id)).slice(0, hints)];
  }

  function startGame(task, previous, action) {
    if (!MODES.includes(action.mode)) fail('Неизвестный режим игры.');
    if (action.game !== (previous.game || 0) + 1 || !['idle', 'over'].includes(phase(task, previous, action.at))) conflict('Игра уже началась.');
    const askedAt = action.at + READY_MS;
    return { game: action.game, pace: paceOf(previous), mode: action.mode, index: 0, askedAt, wrong: [], score: 0, streak: 0, clean: 0,
      ...(action.mode === 'fast' ? { bar: { level: 1, at: askedAt } } : {}) };
  }
  function pickPicture(task, state, action) {
    if (action.index !== state.index || phase(task, state, action.at) !== 'question') conflict('Вопрос уже сменился.');
    const question = gameQuestions(task, state.game)[state.index];
    if (!question.optionIds.includes(action.itemId)) fail('Картинка не найдена.');
    if (state.wrong.includes(action.itemId)) conflict('Эту картинку уже выбирали.');
    if (action.itemId !== question.itemId) {
      return { ...state, wrong: [...state.wrong, action.itemId], streak: 0, score: Math.max(0, state.score - MISTAKE_POINTS) };
    }
    const mistaken = state.wrong.length > 0, streak = mistaken ? 0 : state.streak + 1;
    const askedAt = action.at + ANSWER_MS;
    const level = barLevel(task, state, action.at);
    return { ...state, index: state.index + 1, askedAt, wrong: [], streak, clean: state.clean + (mistaken ? 0 : 1),
      score: state.score + (streak >= STREAK ? STREAK_POINTS : POINTS),
      ...(state.bar ? { bar: { level: Math.min(1, level + (mistaken ? REFILL_AFTER_MISTAKE : REFILL)), at: askedAt } } : {}) };
  }
  // Every page reports the empty bar; the server's clock decides, and the first report ends the game.
  function endTime(task, state, action) {
    if (action.index !== state.index || phase(task, state, action.at) !== 'question' || barLevel(task, state, action.at) !== 0) conflict('Время ещё не вышло.');
    return { ...state, timeUp: true };
  }
  function setPace(task, state, action) {
    const { pace } = action;
    if (!Number.isInteger(pace) || pace < PACE.min || pace > PACE.max || pace % PACE.step) fail('Недопустимый темп игры.');
    // The time already gone was counted at the old pace.
    return { ...state, pace, ...(state.bar ? { bar: { level: barLevel(task, state, action.at), at: Math.max(state.bar.at, action.at) } } : {}) };
  }
  function apply(component, previous = {}, action, layout) {
    const task = taskWithLayout(component, layout);
    if (!Number.isFinite(action.at)) fail('У действия нет времени.');
    if (action.type === 'start-game') return startGame(task, previous, action);
    if (action.type === 'set-pace') return setPace(task, previous, action);
    if (!['pick-picture', 'end-time', 'leave-game'].includes(action.type)) fail('Неизвестное действие игры «Быстрые слова».');
    if (!previous.mode || action.game !== previous.game) conflict('Эта игра уже закончилась.');
    if (action.type === 'pick-picture') return pickPicture(task, previous, action);
    if (action.type === 'end-time') return endTime(task, previous, action);
    // Back to the choice of the game; the count of games goes on, so the next one has other questions.
    return { game: previous.game, pace: paceOf(previous) };
  }

  const api = { MIN_WORDS, MAX_WORDS, WORD_LENGTH, MIN_QUESTIONS, MAX_QUESTIONS, PACE, normalizeFastWords, createLayout, presentation,
    gameQuestions, paceOf, barLevel, phase, goneOptions, apply };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FastWordsModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
