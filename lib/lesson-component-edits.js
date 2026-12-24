'use strict';

// What a teacher may change in each block of a lesson draft, and the check the result must pass.
// The form of a block sends all of its fields: one that is missing has been cleared.
//
// fields      what the form changes; the rest of the block stays as it is
// normalize   checks the whole block and returns it clean
// merge       (component, changes) → the block with the changes, where fields alone are not enough
// fixedItems  items keep their number, ids and order
// edit        (component, changes) changes the block itself, instead of all of the above
// answerKey   builds the block's teacher-only key card, which is saved together with the block
const { normalizeAudioPlayer } = require('../assets/components/audio-player.js');
const { normalizeCategorySort } = require('../assets/components/category-sort.js');
const { normalizeCheckboxChoice } = require('../assets/components/checkbox-choice.js');
const { normalizeDescribeAndGuess } = require('../assets/components/describe-and-guess.js');
const { normalizeDragWordsInText } = require('../assets/components/drag-words-in-text.js');
const { normalizeDropdownChoice } = require('../assets/components/dropdown-choice.js');
const { normalizeEmbeddedActivity } = require('../assets/components/embedded-activity.js');
const { createFactOrMythAnswerKey, normalizeFactOrMyth } = require('../assets/components/fact-or-myth.js');
const { normalizeFillInBlanks } = require('../assets/components/fill-in-blanks.js');
const { normalizeGapFill } = require('../assets/components/gap-fill.js');
const { normalizeGuidedCommunicationCards } = require('../assets/components/guided-communication-cards.js');
const { normalizeGuidedRoleCards } = require('../assets/components/guided-role-cards.js');
const { normalizeHomeworkWriting } = require('../assets/components/homework-writing.js');
const { normalizeHowToPlay } = require('../assets/components/how-to-play.js');
const { normalizeLineOrder } = require('../assets/components/line-order.js');
const { mergeMessageThread, normalizeMessageThread } = require('../assets/components/message-thread.js');
const { normalizeMiniSituation } = require('../assets/components/mini-situation.js');
const { normalizeMultipleChoice } = require('../assets/components/multiple-choice.js');
const { createOddOneOutAnswerKey, normalizeOddOneOut } = require('../assets/components/odd-one-out.js');
const { normalizePersonalizedQuestions } = require('../assets/components/personalized-questions.js');
const { normalizeSelfAssessment } = require('../assets/components/self-assessment.js');
const { normalizeSentenceBuilder } = require('../assets/components/sentence-builder-model.js');
const { createSentenceCorrectionAnswerKey, normalizeSentenceCorrection } = require('../assets/components/sentence-correction.js');
const { normalizeSentenceMatching } = require('../assets/components/sentence-matching.js');
const { normalizeSpeakingSupport } = require('../assets/components/speaking-support.js');
const { normalizeStoryCards } = require('../assets/components/story-cards.js');
const { normalizeTaskCards } = require('../assets/components/task-cards-model.js');
const { normalizeTextReading } = require('../assets/components/text-reading.js');
const { normalizeThreeTwoOne } = require('../assets/components/three-two-one.js');
const {
  editIllustratedTextPanel, editMarkdownCard, editTaskPrompt, editTeacherNote, editTextPanel,
} = require('./lesson-special-edits.js');

const EDITS = new Map(Object.entries({
  audioPlayer: {
    fields: ['title', 'script'], normalize: normalizeAudioPlayer,
    // One of the two may be saved alone.
    merge: (player, { title = player.title, script = player.script }) => ({ ...player, title, script }),
  },
  categorySort: { fields: ['title', 'instruction', 'categories', 'items'], normalize: normalizeCategorySort },
  checkboxChoice: { fields: ['title', 'instruction', 'items'], normalize: normalizeCheckboxChoice },
  describeAndGuess: { fields: ['title', 'instruction', 'items', 'howToPlay'], normalize: normalizeDescribeAndGuess },
  dragWordsInText: { fields: ['title', 'instruction', 'words', 'text'], normalize: normalizeDragWordsInText },
  dropdownChoice: { fields: ['title', 'instruction', 'text', 'choices'], normalize: normalizeDropdownChoice },
  embeddedActivity: { fields: ['title', 'instruction', 'src', 'aspectRatio'], normalize: normalizeEmbeddedActivity },
  factOrMyth: { fields: ['title', 'instruction', 'items'], normalize: normalizeFactOrMyth, answerKey: createFactOrMythAnswerKey },
  fillInBlanks: { fields: ['items'], normalize: normalizeFillInBlanks },
  gapFill: { fields: ['title', 'instruction', 'text', 'gaps'], normalize: normalizeGapFill },
  guidedCommunicationCards: { fields: ['items'], normalize: normalizeGuidedCommunicationCards, fixedItems: true },
  guidedRoleCards: { fields: ['roles'], normalize: normalizeGuidedRoleCards },
  homeworkWriting: { fields: ['title', 'instruction', 'task', 'minWords', 'maxWords'], normalize: normalizeHomeworkWriting },
  howToPlay: { fields: ['title', 'steps', 'tip'], normalize: normalizeHowToPlay },
  illustratedTextPanel: { edit: editIllustratedTextPanel },
  lineOrder: { fields: ['title', 'instruction', 'speakers', 'lines'], normalize: normalizeLineOrder },
  markdownCard: { edit: editMarkdownCard },
  messageThread: { fields: ['title', 'people', 'messages'], normalize: normalizeMessageThread, merge: mergeMessageThread },
  miniSituation: { fields: ['title', 'instruction', 'sentenceCount'], normalize: normalizeMiniSituation },
  multipleChoice: { fields: ['title', 'instruction', 'items'], normalize: normalizeMultipleChoice },
  oddOneOut: { fields: ['title', 'instruction', 'items'], normalize: normalizeOddOneOut, answerKey: createOddOneOutAnswerKey },
  personalizedQuestions: { fields: ['title', 'instruction', 'items'], normalize: normalizePersonalizedQuestions },
  selfAssessment: { fields: ['title'], normalize: normalizeSelfAssessment },
  sentenceBuilder: { fields: ['title', 'instruction', 'items', 'hintsEnabled', 'completionText'], normalize: normalizeSentenceBuilder },
  sentenceCorrection: {
    fields: ['title', 'instruction', 'items'], normalize: normalizeSentenceCorrection, fixedItems: true, answerKey: createSentenceCorrectionAnswerKey,
  },
  sentenceMatching: { fields: ['title', 'instruction', 'items'], normalize: normalizeSentenceMatching, fixedItems: true },
  speakingSupport: { fields: ['title', 'sections'], normalize: normalizeSpeakingSupport },
  storyCards: { fields: ['title', 'items'], normalize: normalizeStoryCards },
  taskCards: { fields: ['instruction', 'items', 'help'], normalize: normalizeTaskCards },
  taskPrompt: { edit: editTaskPrompt },
  teacherNote: { edit: editTeacherNote },
  textPanel: { edit: editTextPanel },
  textReading: { fields: ['title', 'subtitle', 'text'], normalize: normalizeTextReading },
  threeTwoOne: { fields: ['steps'], normalize: normalizeThreeTwoOne },
}));

// Exercises whose key card is edited only through the exercise.
const ANSWER_KEY_TYPES = [...EDITS].filter(([, edit]) => edit.answerKey).map(([type]) => type);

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

function sameItems(before, after) {
  return before.length === after.length && before.every((item, index) => item.id === after[index].id);
}

// Changes the component in place, and only when the whole result is valid.
function applyComponentEdit(component, changes) {
  const { edit, fields, normalize, merge, fixedItems } = EDITS.get(component.type);
  if (edit) {
    edit(component, changes);
    return;
  }
  let normalized;
  try {
    normalized = normalize(merge ? merge(component, changes) : copyFields({ ...component }, changes, fields));
    if (fixedItems && !sameItems(component.items, normalized.items)) {
      throw new Error('В этом блоке нельзя добавлять, удалять и переставлять элементы.');
    }
  } catch (error) {
    error.statusCode = 400;
    throw error;
  }
  copyFields(component, normalized, fields);
}

// The key card of an exercise that has one, or null.
function componentAnswerKey(component) {
  return EDITS.get(component.type)?.answerKey?.(component) || null;
}

module.exports = { ANSWER_KEY_TYPES, applyComponentEdit, componentAnswerKey, isEditableType };
