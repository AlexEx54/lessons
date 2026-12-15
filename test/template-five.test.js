'use strict';

// Template 5 runs from lib/templates/template-5.json. Its synthetic lesson is built from
// the template's own examples on one picture, so it must not fall back to control examples.

const assert = require('node:assert/strict');
const test = require('node:test');
const { createExampleLesson } = require('../lib/lesson-generation-plan.js');
const { findSystemTemplate } = require('../lib/lesson-templates/system-templates.js');
const { imageSlots } = require('../lib/lesson-image-slots.js');
const { compileTemplate } = require('../lib/lesson-templates/template-engine.js');
const { CONTROL_CATALOG } = require('../lib/template-controls/index.js');

const DEFINITION = findSystemTemplate('template-5').definition;
const TEMPLATE = compileTemplate(DEFINITION, CONTROL_CATALOG);
const TOPIC = 'A happy octopus cooking breakfast in a family kitchen';
const blocks = () => DEFINITION.stages.flatMap(stage => stage.blocks.flatMap(block => [block, ...(block.blocks || [])]));
const byId = (items, id) => items.find(item => item.id === id);

function exampleRun() {
  let state = { lesson: TEMPLATE.createSkeleton(), variables: {} };
  for (const step of TEMPLATE.steps) state = TEMPLATE.applyExample(step.key, state, { random: () => 0.5 });
  return state;
}

test('every generated block and model-written slot of Template 5 has its own example', () => {
  const generated = blocks().filter(block => block.kind === 'generated');
  assert.deepEqual(generated.filter(block => !block.example).map(block => block.id), []);
  const slots = blocks().flatMap(block => Object.entries(block.slots || {}));
  assert.deepEqual(slots.filter(([, slot]) => !slot.example).map(([name]) => name), []);
  assert.equal(DEFINITION.stages.reduce((sum, stage) => sum + stage.durationMinutes, 0), DEFINITION.lesson.durationMinutes);
});

test('Template 5 builds its synthetic lesson from its examples without warnings', t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const lesson = createExampleLesson(DEFINITION, TOPIC);
  assert.deepEqual(warn.mock.calls.map(call => call.arguments[0]), []);
  assert.deepEqual(lesson.stages.map(stage => stage.id), DEFINITION.stages.map(stage => stage.id));
  const stage = id => byId(lesson.stages, id).content;

  // One picture for the whole lesson: the Lead-In, the story and the description show it.
  const picture = byId(stage('lead-in'), 'lead-in-picture').leadingPicture.imagePrompt;
  assert.match(picture, /^A cheerful purple octopus cooks breakfast/);
  assert.equal(byId(stage('reading'), 'reading-text').textImage.imagePrompt, picture);
  assert.equal(byId(stage('picture-description'), 'picture-description-picture').leadingPicture.imagePrompt, picture);
  // Where the student looks at the Picture and talks about it, it is big, above the text.
  assert.deepEqual(['lead-in-picture', 'picture-description-picture']
    .map(id => byId(stage(id.replace(/-picture$/, '')), id).layout), ['poster', 'poster']);
  // So the Picture is drawn at 1024 px; every other picture stays at 512.
  const slots = imageSlots(lesson);
  assert.deepEqual([...new Set(slots.filter(slot => slot.size === 1024).map(slot => slot.prompt))], [picture]);
  assert.deepEqual([...new Set(slots.filter(slot => slot.prompt !== picture).map(slot => slot.size))], [512]);

  // The Warm Up has a picture of its own: the tongue twister's hero, not the Picture it would give away.
  const twister = byId(stage('warm-up'), 'warm-up-tongue-twister');
  assert.equal(twister.text, '{l}**Busy Olly bakes big brown buns, but the bubbling butter burns the buns!**{/l}\n\n{s}Read it three times. Each time, read faster!{/s}');
  assert.match(twister.leadingPicture.imagePrompt, /^A cheerful purple octopus in a white chef’s hat/);
  assert.notEqual(twister.leadingPicture.imagePrompt, picture);

  const focus = stage('vocabulary-focus');
  const listen = byId(focus, 'vocabulary-focus-listen');
  assert.equal(listen.type, 'checkboxChoice');
  assert.equal(listen.variant, 'compact');
  assert.equal(listen.items[0].options.length, 10);
  assert.equal(byId(focus, 'vocabulary-focus-listen-answer-key'), undefined);

  // The anagrams spell all ten words of the lesson in two rounds of five, with the
  // pictures of the matching task, so no new picture is drawn.
  const match = byId(focus, 'vocabulary-focus-match').items;
  const anagrams = byId(focus, 'vocabulary-focus-anagrams');
  assert.equal(anagrams.roundSize, 5);
  assert.deepEqual(anagrams.items.map(item => [item.word, item.imagePrompt]), match.map(item => [item.term, item.imagePrompt]));

  const practice = stage('vocabulary-practice');
  assert.equal(byId(practice, 'vocabulary-practice-post').type, 'dragWordsInText');
  // The post reads as one text, not a sentence per line.
  assert.doesNotMatch(byId(practice, 'vocabulary-practice-post').text, /\n/);
  // The post task already shows the teacher the right words, so it has no key.
  assert.equal(byId(practice, 'vocabulary-practice-post-answer-key'), undefined);
  assert.equal(byId(stage('wrap-up'), 'wrap-up-wheel').items.length, 6);
});

test('later stages work from the tongue twister, the picture, the Lead-In questions, the story and its words', () => {
  const { variables } = exampleRun();
  // Every link points down the stages, as the editor keeps them.
  assert.deepEqual(TEMPLATE.steps.map(step => step.key), DEFINITION.stages.map(stage => stage.id));
  assert.deepEqual(Object.keys(variables), ['tongueTwister', 'twisterPicture', 'pictureScene', 'leadInQuestions', 'pictureStory', 'targetVocabulary']);
  assert.equal(variables.targetVocabulary.length, 10);

  const readers = DEFINITION.stages.filter(stage => Object.values(stage.context).includes('$var.pictureScene'));
  assert.deepEqual(readers.map(stage => stage.id), ['reading', 'vocabulary-focus', 'vocabulary-practice', 'picture-description']);

  const inputs = TEMPLATE.resolveInputs({ topic: TOPIC });
  // Whoever the tongue twister is about looks the same in the Picture and keeps its name in the story.
  const leadIn = TEMPLATE.request('lead-in', { inputs, variables }).messages[1];
  assert.equal(leadIn.content, `Picture topic: ${TOPIC}\nTongue twister: ${variables.tongueTwister}\nTongue twister picture: ${variables.twisterPicture}`);
  const reading = TEMPLATE.request('reading', { inputs, variables }).messages[1];
  assert.equal(reading.content, `Picture: ${variables.pictureScene}\nLead-In questions:\n${variables.leadInQuestions}\nTongue twister: ${variables.tongueTwister}`);
  // The ten words in bold of the story are the words of the lesson.
  const bold = [...variables.pictureStory.matchAll(/\*\*(.+?)\*\*/g)].map(match => match[1]);
  assert.equal(bold.length, variables.targetVocabulary.length);
  const practice = TEMPLATE.request('vocabulary-practice', { inputs, variables }).messages[1];
  assert.match(practice.content, /\nTarget Vocabulary: \["pancake","frying pan",/);
  // The wheel stands on its own: the topic and the words, not the picture or the story.
  const wrapUp = TEMPLATE.request('wrap-up', { inputs, variables }).messages[1];
  const terms = variables.targetVocabulary.map(item => item.term);
  assert.equal(wrapUp.content, `Lesson topic: ${TOPIC}\nTarget Vocabulary: ${JSON.stringify(terms)}`);
});

test('the teacher’s words are optional: given, they reach the picture and the story', () => {
  assert.deepEqual(TEMPLATE.resolveInputs({ topic: TOPIC }), { topic: TOPIC, vocabulary: '' });
  assert.throws(() => TEMPLATE.resolveInputs({ vocabulary: 'kettle' }), error => error.statusCode === 400 && /«Картинка»/.test(error.message));

  const { variables } = exampleRun();
  const without = TEMPLATE.request('lead-in', { inputs: TEMPLATE.resolveInputs({ topic: TOPIC }), variables });
  assert.doesNotMatch(without.messages[1].content, /Teacher’s words/);

  const words = 'kettle, frying pan, pour';
  const withWords = TEMPLATE.request('lead-in', { inputs: TEMPLATE.resolveInputs({ topic: TOPIC, vocabulary: words }), variables });
  assert.match(withWords.messages[1].content, new RegExp(`^Picture topic: ${TOPIC}\nTeacher’s words: ${words}\n`));
  assert.match(withWords.messages[0].content, /If Teacher’s words are supplied, they are authoritative/);
  const story = TEMPLATE.request('reading', { inputs: TEMPLATE.resolveInputs({ topic: TOPIC, vocabulary: words }), variables });
  assert.match(story.messages[1].content, /\nTeacher’s words: kettle, frying pan, pour$/);
});
