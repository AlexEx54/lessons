'use strict';

// What a teacher may change in each block of a lesson draft, and the check the result must pass.
// The form of a block sends all of its fields: one that is missing has been cleared.
const { normalizeCategorySort } = require('../assets/components/category-sort.js');
const { normalizeCheckboxChoice } = require('../assets/components/checkbox-choice.js');
const { normalizeDescribeAndGuess } = require('../assets/components/describe-and-guess.js');
const { normalizeDragWordsInText } = require('../assets/components/drag-words-in-text.js');
const { normalizeDropdownChoice } = require('../assets/components/dropdown-choice.js');
const { normalizeEmbeddedActivity } = require('../assets/components/embedded-activity.js');
const { normalizeFillInBlanks } = require('../assets/components/fill-in-blanks.js');
const { normalizeGapFill } = require('../assets/components/gap-fill.js');
const { normalizeGuidedRoleCards } = require('../assets/components/guided-role-cards.js');
const { normalizeHomeworkWriting } = require('../assets/components/homework-writing.js');
const { normalizeHowToPlay } = require('../assets/components/how-to-play.js');
const { normalizeLineOrder } = require('../assets/components/line-order.js');
const { normalizeMultipleChoice } = require('../assets/components/multiple-choice.js');
const { normalizePersonalizedQuestions } = require('../assets/components/personalized-questions.js');
const { normalizeSelfAssessment } = require('../assets/components/self-assessment.js');
const { normalizeSentenceBuilder } = require('../assets/components/sentence-builder-model.js');
const { normalizeSpeakingSupport } = require('../assets/components/speaking-support.js');
const { normalizeStoryCards } = require('../assets/components/story-cards.js');
const { normalizeTaskCards } = require('../assets/components/task-cards-model.js');
const { normalizeTextReading } = require('../assets/components/text-reading.js');
const { normalizeThreeTwoOne } = require('../assets/components/three-two-one.js');

const EDITS = new Map(Object.entries({
  categorySort: { fields: ['title', 'instruction', 'categories', 'items'], normalize: normalizeCategorySort },
  checkboxChoice: { fields: ['title', 'instruction', 'items'], normalize: normalizeCheckboxChoice },
  describeAndGuess: { fields: ['title', 'instruction', 'items', 'howToPlay'], normalize: normalizeDescribeAndGuess },
  dragWordsInText: { fields: ['title', 'instruction', 'words', 'text'], normalize: normalizeDragWordsInText },
  dropdownChoice: { fields: ['title', 'instruction', 'text', 'choices'], normalize: normalizeDropdownChoice },
  embeddedActivity: { fields: ['title', 'instruction', 'src', 'aspectRatio'], normalize: normalizeEmbeddedActivity },
  fillInBlanks: { fields: ['items'], normalize: normalizeFillInBlanks },
  gapFill: { fields: ['title', 'instruction', 'text', 'gaps'], normalize: normalizeGapFill },
  guidedRoleCards: { fields: ['roles'], normalize: normalizeGuidedRoleCards },
  homeworkWriting: { fields: ['title', 'instruction', 'task', 'minWords', 'maxWords'], normalize: normalizeHomeworkWriting },
  howToPlay: { fields: ['title', 'steps', 'tip'], normalize: normalizeHowToPlay },
  lineOrder: { fields: ['title', 'instruction', 'speakers', 'lines'], normalize: normalizeLineOrder },
  multipleChoice: { fields: ['title', 'instruction', 'items'], normalize: normalizeMultipleChoice },
  personalizedQuestions: { fields: ['title', 'instruction', 'items'], normalize: normalizePersonalizedQuestions },
  selfAssessment: { fields: ['title'], normalize: normalizeSelfAssessment },
  sentenceBuilder: { fields: ['title', 'instruction', 'items', 'hintsEnabled', 'completionText'], normalize: normalizeSentenceBuilder },
  speakingSupport: { fields: ['title', 'sections'], normalize: normalizeSpeakingSupport },
  storyCards: { fields: ['title', 'items'], normalize: normalizeStoryCards },
  taskCards: { fields: ['instruction', 'items', 'help'], normalize: normalizeTaskCards },
  textReading: { fields: ['title', 'subtitle', 'text'], normalize: normalizeTextReading },
  threeTwoOne: { fields: ['steps'], normalize: normalizeThreeTwoOne },
}));

function copyFields(target, source, fields) {
  for (const field of fields) {
    if (source[field] === undefined) delete target[field];
    else target[field] = source[field];
  }
  return target;
}

function isEditableType(type) {
  return EDITS.has(type);
}

// Changes the component in place, and only when the whole result is valid.
function applyComponentEdit(component, changes) {
  const { fields, normalize } = EDITS.get(component.type);
  const candidate = copyFields({ ...component }, changes, fields);
  let normalized;
  try {
    normalized = normalize(candidate);
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
  copyFields(component, normalized, fields);
}

module.exports = { applyComponentEdit, isEditableType };
