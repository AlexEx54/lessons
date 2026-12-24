'use strict';

const { createControlCatalog } = require('../lesson-templates/control-catalog.js');

// Every control a lesson template can use.
const CONTROL_CATALOG = createControlCatalog([
  require('./anagrams.js'),
  require('./category-sort.js'),
  require('./choice-questions.js'),
  require('./communication-cards.js'),
  require('./context-dropdown.js'),
  require('./cue-gaps.js'),
  require('./describe-and-guess.js'),
  require('./drag-sentences.js'),
  require('./fact-or-myth.js'),
  require('./fast-words.js'),
  require('./fill-in-blanks.js'),
  require('./line-order.js'),
  require('./match-pictures.js'),
  require('./message-thread.js'),
  require('./mini-situation.js'),
  require('./odd-one-out.js'),
  require('./personalized-questions.js'),
  require('./quick-rule.js'),
  require('./reading-text.js'),
  require('./role-cards.js'),
  require('./sentence-builder.js'),
  require('./sentence-correction.js'),
  require('./sentence-halves.js'),
  require('./speaking-support.js'),
  require('./spin-wheel.js'),
  require('./story-cards.js'),
  require('./task-cards.js'),
  require('./this-or-that.js'),
  require('./three-two-one.js'),
  require('./translation-hints.js'),
  require('./translation-sentences.js'),
  require('./vocabulary-list.js'),
]);

module.exports = { CONTROL_CATALOG };
