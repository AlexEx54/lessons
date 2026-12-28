(function initVerbRun(root) {
  'use strict';

  // One pass through a list of verbs. A verb leaves the queue only after a right answer,
  // so a verb with a mistake keeps coming back a few verbs later.
  // A verb is { base, past, participle, translation }; a form may hold variants: "learnt / learned".
  const REPEAT_AFTER = 3;
  const SETS = [25, 50, 100];

  const wordsOf = text => text.toLowerCase().split(/[\s/,]+/).filter(Boolean);

  // One variant is enough, and all of them written together are right as well, but each only once.
  function isRight(answer, form) {
    const words = wordsOf(answer);
    const variants = wordsOf(form);
    return words.length > 0
      && new Set(words).size === words.length
      && words.every(word => variants.includes(word));
  }

  function shuffle(list, random) {
    const shuffled = [...list];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  function createRun(verbs, random = Math.random) {
    const queue = shuffle(verbs, random);
    // Which forms of a verb were wrong at least once.
    const missed = new Map();
    let firstTry = 0;

    function answer(past, participle) {
      const verb = queue.shift();
      const right = { past: isRight(past, verb.past), participle: isRight(participle, verb.participle) };
      const before = missed.get(verb);
      if (right.past && right.participle) {
        if (!before) firstTry += 1;
      } else {
        missed.set(verb, {
          past: Boolean(before?.past) || !right.past,
          participle: Boolean(before?.participle) || !right.participle,
        });
        queue.splice(REPEAT_AFTER, 0, verb);
      }
      return right;
    }

    return {
      answer,
      missed,
      total: verbs.length,
      get verb() { return queue[0] || null; },
      get done() { return verbs.length - queue.length; },
      get firstTry() { return firstTry; },
    };
  }

  // The `verbs` parameter of a link holds the size of a ready set or the chosen verbs: "50" or "buy,bring".
  function chooseVerbs(value, verbs) {
    const size = SETS.find(set => String(set) === value);
    if (size) return { size, verbs: verbs.slice(0, size) };
    const names = (value || '').split(',');
    const chosen = verbs.filter(verb => names.includes(verb.base));
    return chosen.length ? { size: null, verbs: chosen } : { size: SETS[0], verbs: verbs.slice(0, SETS[0]) };
  }

  function linkValue({ size, verbs }) {
    return size ? String(size) : verbs.map(verb => verb.base).join(',');
  }

  const api = { chooseVerbs, createRun, isRight, linkValue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.VerbRun = api;
})(typeof window !== 'undefined' ? window : globalThis);
