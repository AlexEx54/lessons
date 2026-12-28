(function initVerbRules(root) {
  'use strict';

  // What counts as a right form and which verbs a link holds.
  // A verb is { base, past, participle, translation }; a form may hold variants: "learnt / learned".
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

  const api = { chooseVerbs, isRight, linkValue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.VerbRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
