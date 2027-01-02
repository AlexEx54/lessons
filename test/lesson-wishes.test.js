'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createGenerationPlan } = require('../lib/lesson-generation-plan.js');
const { compileTemplate } = require('../lib/lesson-templates/template-engine.js');
const { SYSTEM_TEMPLATES, findSystemTemplate } = require('../lib/lesson-templates/system-templates.js');
const { MAX_WISHES_LENGTH, normalizeWishes } = require('../lib/lesson-wishes.js');
const { CONTROL_CATALOG } = require('../lib/template-controls/index.js');

const TOPIC = { topic: 'Travel', grammarTopic: 'Past Simple' };

function compile(id) {
  return compileTemplate(findSystemTemplate(id).definition, CONTROL_CATALOG);
}

test('wishes are optional text of a limited length', () => {
  assert.equal(normalizeWishes(undefined), '');
  assert.equal(normalizeWishes('  Слова: kettle\r\nАниме \n'), 'Слова: kettle\nАниме');
  assert.equal(normalizeWishes('а'.repeat(MAX_WISHES_LENGTH)).length, MAX_WISHES_LENGTH);
  for (const wrong of ['а'.repeat(MAX_WISHES_LENGTH + 1), 7, null, ['слова'], 'Слова: kettle\0Аниме']) {
    assert.throws(() => normalizeWishes(wrong), error => error.statusCode === 400);
  }
});

test('the first stage of every template gets the wishes, its own name and the names of all stages', () => {
  for (const { id } of SYSTEM_TEMPLATES) {
    const plan = compile(id);
    const step = plan.steps.find(candidate => candidate.needsModel);
    const inputs = plan.resolveInputs(TOPIC);
    const plain = plan.request(step.key, { inputs });
    const request = plan.request(step.key, { inputs, wishes: 'Слова: kettle\nКартинки в стиле аниме' });

    const titles = plan.template.stages.map(stage => stage.title).join(', ');
    assert.ok(request.messages[0].content.includes(`only the stage “${step.name}”. The stages of the lesson: ${titles}.`), id);
    assert.equal(
      request.messages[1].content,
      `${plain.messages[1].content}\n\nTeacher’s wishes for the whole lesson:\nСлова: kettle\nКартинки в стиле аниме`,
    );
    // The rules come after the template's own ones, which they override, and change nothing else.
    const [before, after] = [plain, request].map(({ messages }) => messages[0].content.split('\n'));
    assert.deepEqual(after.slice(0, before.length - 1), before.slice(0, -1));
    assert.equal(after.at(-1), before.at(-1));
    assert.deepEqual(request.schema, plain.schema);
  }
});

// Template 5 spells every word of its story in an anagram game, which takes 3 to 12 letters.
test('the limits of the exercises outrank the words the teacher asks for', () => {
  const plan = compile('template-5');
  const { content } = plan.request('reading', {
    inputs: plan.resolveInputs(TOPIC),
    variables: { pictureScene: 'A kitchen', leadInQuestions: '1. Who is it?', tongueTwister: 'Busy Olly bakes' },
    wishes: 'Слова: microwave oven',
  }).messages[0];
  const limit = content.indexOf('has 3 to 12 letters');
  const priority = content.indexOf('The limits stated above always outrank the wishes');
  assert.ok(limit > 0 && priority > limit);
  assert.match(content, /does not fit a limit, use a shorter natural form of it that fits, or leave it out/);
});

test('without wishes the requests stay as they were', () => {
  const plan = compile('template-1');
  const inputs = plan.resolveInputs(TOPIC);
  assert.deepEqual(plan.request('warm-up', { inputs, wishes: '' }), plan.request('warm-up', { inputs }));
  assert.doesNotMatch(JSON.stringify(plan.request('warm-up', { inputs }).messages), /wishes/);
});

test('the cover follows the wishes about pictures, and only the topic when there are none', async () => {
  const coverMessages = async wishes => {
    const plan = createGenerationPlan(findSystemTemplate('template-1').definition, { inputs: TOPIC, wishes });
    let messages;
    await assert.rejects(plan.generate('lessonMetadata', plan.start({}), {
      apiKey: 'key',
      model: 'google/gemini-3.7-flash',
      fetchImpl: async (_url, { body }) => {
        ({ messages } = JSON.parse(body));
        return new Response('{}', { status: 500 });
      },
    }));
    return messages;
  };
  const [system, user] = await coverMessages('Картинки в стиле аниме');
  assert.match(system.content, /based only on the supplied Lesson topic and the teacher’s wishes\./);
  assert.match(system.content, /they override the style described above/);
  assert.equal(user.content, 'Lesson topic: Travel\n\nTeacher’s wishes for the whole lesson:\nКартинки в стиле аниме');

  const plain = await coverMessages('');
  assert.match(plain[0].content, /based only on the supplied Lesson topic\./);
  assert.doesNotMatch(JSON.stringify(plain), /wishes/);
});
