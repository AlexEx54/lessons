(function initTrainerRun(root) {
  'use strict';

  // One pass through a list of questions. A question leaves the queue only after a right answer,
  // so a question with a mistake keeps coming back a few questions later.
  const REPEAT_AFTER = 3;

  function shuffle(list, random) {
    const shuffled = [...list];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  function createRun(questions, random = Math.random) {
    const queue = shuffle(questions, random);
    // Which fields of a question were wrong at least once: question -> [true, false].
    const missed = new Map();
    let firstTry = 0;

    // Takes one result per field of the question: [true, false] is a mistake in the second one.
    function answer(right) {
      const question = queue.shift();
      const before = missed.get(question);
      if (right.every(Boolean)) {
        if (!before) firstTry += 1;
        return;
      }
      missed.set(question, right.map((isRight, field) => !isRight || Boolean(before?.[field])));
      queue.splice(REPEAT_AFTER, 0, question);
    }

    return {
      answer,
      missed,
      total: questions.length,
      get question() { return queue[0] || null; },
      get done() { return questions.length - queue.length; },
      get firstTry() { return firstTry; },
    };
  }

  const api = { createRun };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TrainerRun = api;
})(typeof window !== 'undefined' ? window : globalThis);
