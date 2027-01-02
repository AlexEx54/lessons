'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CONTROL_CATALOG } = require('../lib/template-controls/index.js');
const { compileTemplate } = require('../lib/lesson-templates/template-engine.js');
const { validateTemplate } = require('../lib/lesson-templates/validate-template.js');
const { TEMPLATE_TWO, templateTwoSkeleton } = require('./helpers/template-two.js');

// A two-stage template around one generated block: the first stage provides a vocabulary
// and guesses, the second binds every input of the block to them. A task gets its key.
// The block has an answer key wherever its control can give one for these params.
function singleBlockTemplate(control, params) {
  const sources = { vocabulary: 'words', statements: 'guesses' };
  const resolved = { ...Object.fromEntries(Object.entries(control.params).map(([name, spec]) => [name, spec.default])), ...params };
  const keyed = typeof control.answerKey === 'function' && !control.answerKeyProblem?.(resolved);
  return {
    schemaVersion: 'lesson-template-v1',
    id: 'catalog-check',
    title: 'Catalog check',
    inputs: { topic: { label: 'Тема' } },
    stages: [
      {
        id: 'sources',
        title: 'Sources',
        blocks: [
          { id: 'source-words', kind: 'generated', control: 'vocabularyList', params: { items: 12 }, exports: { vocabulary: 'words' } },
          { id: 'source-guesses', kind: 'generated', control: 'factOrMyth', exports: { guessStatements: 'guesses' } },
        ],
      },
      {
        id: 'checked',
        title: 'Checked',
        context: { 'Target Vocabulary': '$var.words', Guesses: '$var.guesses' },
        blocks: [{
          id: 'checked-block',
          kind: 'generated',
          control: control.type,
          params,
          inputs: Object.fromEntries(Object.entries(control.inputs).map(([port, spec]) => [port, sources[spec.type]])),
          ...(keyed ? { answerKey: {} } : {}),
        }],
      },
    ],
  };
}

function exampleRun(template) {
  let state = { lesson: template.createSkeleton(), variables: {} };
  for (const step of template.steps) state = template.applyExample(step.key, state, { random: () => 0.5 });
  return state;
}

const extremes = (control, side) => Object.fromEntries(Object.entries(control.params)
  .filter(([, spec]) => spec[side] !== undefined)
  .map(([name, spec]) => [name, spec[side]]));

// Without the flag the template editor does not warn that the stage is not told the grammar.
test('a control whose rules speak of the target grammar says so', () => {
  for (const control of CONTROL_CATALOG.values()) {
    const rules = compileTemplate(singleBlockTemplate(control, {}), CONTROL_CATALOG).blockRules('checked-block');
    assert.equal(Boolean(control.usesGrammar), rules.some(rule => /target grammar/i.test(rule)), control.type);
  }
});

test('every control builds its example with default, smallest and largest parameters', t => {
  t.mock.method(console, 'warn', () => {});
  assert.ok(CONTROL_CATALOG.size > 20);
  for (const control of CONTROL_CATALOG.values()) {
    for (const params of [{}, extremes(control, 'min'), extremes(control, 'max')]) {
      const template = compileTemplate(singleBlockTemplate(control, params), CONTROL_CATALOG);
      assert.doesNotThrow(() => exampleRun(template), `${control.type} ${JSON.stringify(params)}`);
      const { schema } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
      assert.ok(Object.keys(schema.properties).length > 0, control.type);
    }
  }
});

// Synthetic lessons are made of these examples, so they must pass the controls' own checks.
const silentWarnings = t => t.mock.method(console, 'warn', () => {});
const warnings = mock => mock.mock.calls.map(call => call.arguments[0]);

test('Template 2 builds a whole lesson from control examples without warnings', t => {
  const warn = silentWarnings(t);
  const state = exampleRun(TEMPLATE_TWO);
  assert.deepEqual(warnings(warn), []);
  const skeleton = templateTwoSkeleton('Topic');
  assert.deepEqual(state.lesson.stages.map(stage => stage.id), skeleton.stages.map(stage => stage.id));
  assert.ok(state.lesson.stages.every(stage => stage.content.length > 0));
  assert.deepEqual(Object.keys(state.variables).sort(), ['leadInGuesses', 'targetVocabulary']);
});

test('Template 1 builds a whole lesson from control examples without warnings', t => {
  const warn = silentWarnings(t);
  const definition = require('../lib/templates/template-1.json');
  const state = exampleRun(compileTemplate(definition, CONTROL_CATALOG));
  assert.deepEqual(warnings(warn), []);
  assert.deepEqual(state.lesson.stages.map(stage => stage.id), definition.stages.map(stage => stage.id));
  assert.ok(state.lesson.stages.every(stage => stage.content.length > 0));
  assert.deepEqual(Object.keys(state.variables), ['targetVocabulary']);
});

// The key of the block in a single-block template, built from the control's example.
function exampleKey(type, answerKey, params = {}) {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get(type), params);
  definition.stages[1].blocks[0].answerKey = answerKey;
  const [, checked] = exampleRun(compileTemplate(definition, CONTROL_CATALOG)).lesson.stages;
  assert.deepEqual(checked.content.map(component => component.id), ['checked-block', 'checked-block-answer-key']);
  return checked.content[1];
}

test('an answer key follows its task: a list, two columns, or a section per part', () => {
  const list = exampleKey('oddOneOut', {});
  assert.deepEqual([list.title, list.studentVisibility, list.sections], ['Answer key', 'teacherOnly', undefined]);
  assert.match(list.text, /^1\. \*\*/);
  const columns = exampleKey('choiceQuestions', { title: 'Answer Key' });
  assert.deepEqual([columns.title, columns.layout, columns.sections.map(section => section.id)], ['Answer Key', 'columns', ['answers-left', 'answers-right']]);

  const explained = { explanations: true };
  const parts = exampleKey('contextDropdown', { layout: 'stacked', partTitles: { answers: 'Task 2' } }, explained);
  assert.equal(parts.layout, 'stacked');
  assert.deepEqual(parts.sections.map(section => [section.id, section.title]), [['answers', 'Task 2'], ['explanations', 'Short explanations']]);
  assert.match(parts.sections[0].text, /^1\. \*\*/);
  const text = exampleKey('contextDropdown', { format: 'paragraphs' }, explained);
  assert.match(text.text, /^\*\*Answers\*\*\n\n1\. \*\*.+\n[^]*\n\n\*\*Short explanations\*\*\n\n1\. /);
});


test('a key in several parts takes titles only for its own parts', () => {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get('contextDropdown'), { explanations: true });
  definition.stages[1].blocks[0].answerKey = { partTitles: { hints: 'Hints', explanations: ' ' } };
  const problems = validateTemplate(definition, CONTROL_CATALOG).errors.map(({ answerKey, part, detail }) => [answerKey, part, detail]);
  assert.deepEqual(problems, [
    ['partTitles', 'hints', 'у ключа нет части hints'],
    ['partTitles', 'explanations', 'Пояснения: нужен непустой текст'],
  ]);
});

// The rules carry only the shape of the answer; what the pairs are about is in the
// instructions, so the same block serves a topic warm-up and a vocabulary drill.
test('two This or That blocks in one stage keep their own rules and instructions', () => {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get('thisOrThat'), { pairs: 3 });
  definition.stages[1].blocks.push({
    id: 'checked-words', kind: 'generated', control: 'thisOrThat', fields: { choices: 'wordChoices' },
    instructions: 'Make each pair from two words of the Target Vocabulary.',
  });
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const { messages, schema } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  const lines = messages[0].content.split('\n');
  const topicPairs = lines.indexOf('Create exactly three This or That pairs in choices: in each pair the learner picks one of exactly two options.');
  const wordPairs = lines.indexOf('Create exactly four This or That pairs in wordChoices: in each pair the learner picks one of exactly two options.');
  assert.ok(topicPairs >= 0 && wordPairs > topicPairs);
  assert.equal(lines[topicPairs + 2], 'Make the two options in each pair clearly contrasting and engaging: things the learner can easily have an opinion about.');
  assert.equal(lines[wordPairs + 1], 'Make each pair from two words of the Target Vocabulary.');
  assert.deepEqual(Object.keys(schema.properties), ['choices', 'wordChoices']);
});

// Where the words of a matching task come from is up to its instructions: the lesson
// vocabulary or a list the teacher typed in.
test('two Match the Words blocks in one stage take their words from their own instructions', () => {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get('matchPictures'), { items: 4 });
  definition.stages[1].blocks[0].instructions = 'Use four terms of the Target Vocabulary, copied exactly.';
  definition.stages[1].blocks.push({
    id: 'own-words', kind: 'generated', control: 'matchPictures', params: { items: 5 }, fields: { items: 'ownWords' },
    instructions: 'Use these words: kite, tent, compass, ladder, camera.',
  });
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const { messages, schema } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  const lines = messages[0].content.split('\n');
  const vocabularyPictures = lines.indexOf('items: exactly four items for a word-to-picture matching task. term is the word or short phrase the learner sees; imagePrompt describes the picture that shows it.');
  const ownPictures = lines.indexOf('ownWords: exactly five items for a word-to-picture matching task. term is the word or short phrase the learner sees; imagePrompt describes the picture that shows it.');
  assert.ok(vocabularyPictures >= 0 && ownPictures > vocabularyPictures);
  assert.equal(lines[vocabularyPictures + 2], 'Use four terms of the Target Vocabulary, copied exactly.');
  assert.equal(lines[ownPictures + 1], 'Use these words: kite, tent, compass, ladder, camera.');
  assert.deepEqual(Object.keys(schema.properties), ['items', 'ownWords']);
});

// The learner's page must not name the words: ids are neutral, the words stay with the game.
test('an anagrams block tidies the words, numbers them neutrally and names the block in its errors', () => {
  const control = CONTROL_CATALOG.get('anagrams');
  const context = { id: 'room', params: { words: 3, roundSize: 10 }, chrome: { title: 'Room words' } };
  const items = [
    { word: ' Shelf ', imagePrompt: 'A shelf\non a wall.' },
    { word: 'SOFA', imagePrompt: 'A sofa.' },
    { word: 'clock', imagePrompt: 'A clock.' },
  ];
  const component = control.build({ items }, context);
  assert.equal(component.title, 'Room words');
  assert.deepEqual(component.items.map(({ id, word }) => [id, word]), [['word-1', 'shelf'], ['word-2', 'sofa'], ['word-3', 'clock']]);
  assert.equal(component.items[0].imagePrompt, 'A shelf on a wall.');
  for (const [word, message] of [
    ['check-in', /«Room words»: Слово «check-in» не подходит/],
    ['Sofa', /«Room words»: слова не должны повторяться/],
    ['aaa', /«Room words»: Слово «aaa» нельзя перемешать/],
  ]) assert.throws(() => control.build({ items: [{ ...items[0], word }, ...items.slice(1)] }, context), message);
  assert.throws(() => control.build({ items: items.slice(1) }, context), /нужно ровно 3/);
  // By default all the words make one round.
  assert.equal(control.params.roundSize.default, control.params.words.max);
  assert.equal(control.build({ items }, { ...context, params: { words: 3, roundSize: 2 } }).roundSize, 2);

  const template = compileTemplate(singleBlockTemplate(control, { words: 4 }), CONTROL_CATALOG);
  const { messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  const lines = messages[0].content.split('\n');
  const rule = lines.indexOf('items: exactly four different words for an anagram game: the learner sees the letters of each word shuffled and puts them in order. word is one English word or a phrase of up to three words, 3 to 12 letters in all, with no hyphens, apostrophes or digits; imagePrompt describes the picture that shows it.');
  assert.ok(rule >= 0);
  assert.match(lines[rule + 1], /listen and silent/);
  assert.match(lines[rule + 2], /no text, letters or numbers/);
});

test('a fast words block takes the lesson vocabulary by default, keeps phrases as written and names the block in its errors', () => {
  const control = CONTROL_CATALOG.get('fastWords');
  const context = { id: 'quick', params: { words: 4, questions: 15 }, chrome: { title: 'Quick words' } };
  const items = [' Alarm\n clock ', 'check-in', 'New York', 'don’t walk'].map(word => ({ word, imagePrompt: `A picture\nof ${word.trim()}.` }));
  const component = control.build({ items }, context);
  assert.deepEqual([component.title, component.questions], ['Quick words', 15]);
  assert.deepEqual(component.items[0], { id: 'word-1', word: 'Alarm clock', imagePrompt: 'A picture of Alarm clock.' });
  assert.deepEqual(component.items.slice(1).map(item => item.word), ['check-in', 'New York', 'don’t walk']);
  for (const [word, message] of [
    ['New york', /«Quick words»: слова не должны повторяться/],
    ['x'.repeat(41), /«Quick words»: Слово 1: нужен обычный текст длиной до 40/],
    [' ', /«Quick words»: не заполнено: слово 1/],
  ]) assert.throws(() => control.build({ items: [{ ...items[0], word }, ...items.slice(1)] }, context), message);
  assert.throws(() => control.build({ items: items.slice(1) }, context), /нужно ровно 4/);

  const template = compileTemplate(singleBlockTemplate(control), CONTROL_CATALOG);
  const { messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  assert.match(messages[0].content, /items: exactly ten different words for a quick game/);
  assert.match(messages[0].content, /Take the words from the Target Vocabulary of the lesson/);
});

// The order of the sectors is dealt by id on the server; the ids say nothing about the tasks.
test('a spin-the-wheel block tidies the sectors, numbers them neutrally and names the block in its errors', () => {
  const control = CONTROL_CATALOG.get('spinWheel');
  const context = { id: 'try-again', params: { sectors: 4 }, chrome: { title: 'Try again' } };
  const items = [
    { label: ' The **cat** ', task: 'Describe the cat\nin the picture.' },
    { label: 'Colours', task: 'Name five colours you can see.' },
    { label: 'Use "cosy"', task: 'Make a sentence with the word "cosy".' },
    { label: 'Spelling', task: 'Spell two new words without looking.' },
  ];
  const component = control.build({ items }, context);
  assert.equal(component.title, 'Try again');
  assert.deepEqual(component.items.map(({ id, label }) => [id, label]),
    [['option-1', 'The cat'], ['option-2', 'Colours'], ['option-3', 'Use "cosy"'], ['option-4', 'Spelling']]);
  assert.equal(component.items[0].task, 'Describe the cat in the picture.');
  for (const [sector, message] of [
    [{ label: 'A label that is far too long', task: 'Talk.' }, /«Try again»: подпись сектора 1 длиннее 24 символов/],
    [{ label: 'Colours', task: 'Talk.' }, /«Try again»: подписи секторов не должны повторяться/],
    [{ label: 'Draw', task: 'Draw <b>it</b>.' }, /«Try again»: Нужен обычный текст/],
  ]) assert.throws(() => control.build({ items: [sector, ...items.slice(1)] }, context), message);
  assert.throws(() => control.build({ items: items.slice(1) }, context), /нужно ровно 4/);

  const template = compileTemplate(singleBlockTemplate(control, { sectors: 8 }), CONTROL_CATALOG);
  const { messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  assert.match(messages[0].content, /items: exactly eight sectors of a spin-the-wheel game.*at most 24 characters.*at most 200 characters\./);
});

test('a task cards block numbers the cards, tidies the help and leaves it out when the flag is off', t => {
  silentWarnings(t);
  const control = CONTROL_CATALOG.get('taskCards');
  const params = { cards: 3, help: true, words: 2, phrases: 2, starters: 2 };
  const context = { id: 'story-cards', params, chrome: {} };
  const data = { tasks: [' Describe the\n**weather**. ', 'Who is she?', 'Tell the story.'],
    help: { vocabulary: ['*puddle*', 'storm'], phrases: ['I saw  it', 'I ran'], sentenceStarters: ['First, …', 'In the end, …'] } };
  assert.deepEqual(control.build(data, context), {
    type: 'taskCards', id: 'story-cards', instruction: 'Choose a card and do the task.',
    items: [{ id: 'card-1', task: 'Describe the weather.' }, { id: 'card-2', task: 'Who is she?' }, { id: 'card-3', task: 'Tell the story.' }],
    help: { ...data.help, vocabulary: ['puddle', 'storm'], phrases: ['I saw it', 'I ran'] },
  });
  for (const [patch, message] of [
    [{ tasks: data.tasks.slice(1) }, /story-cards: нужно ровно 3 \(карточек\)/],
    [{ tasks: ['x'.repeat(121), ...data.tasks.slice(1)] }, /story-cards: задание карточки 1 длиннее 120 символов/],
    [{ tasks: ['<b>Talk</b>', ...data.tasks.slice(1)] }, /story-cards: Карточка 1: нужен обычный текст/],
    [{ help: { ...data.help, phrases: ['I ran'] } }, /story-cards: нужно ровно 2 \(строк помощи phrases\)/],
    [{ help: undefined }, /story-cards: нужно ровно 2/],
  ]) assert.throws(() => control.build({ ...data, ...patch }, context), message);

  const request = help => {
    const template = compileTemplate(singleBlockTemplate(control, { help }), CONTROL_CATALOG);
    const { schema, messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
    return { fields: Object.keys(schema.properties), prompt: messages[0].content };
  };
  const withHelp = request(true), alone = request(false);
  assert.deepEqual([withHelp.fields, alone.fields], [['tasks', 'help'], ['tasks']]);
  assert.match(withHelp.prompt, /tasks: exactly nine short speaking tasks.*at most 120 characters/);
  assert.match(withHelp.prompt, /help stays on the screen.*exactly seven useful words.*exactly five short ready-made phrases/);
  assert.doesNotMatch(alone.prompt, /help stays on the screen/);
  assert.equal('help' in control.build({ tasks: data.tasks }, { ...context, params: { ...params, help: false } }), false);
});

// The words of the gaps come from the instructions too: the lesson vocabulary or any
// other words the teacher names.
test('a Vocabulary in Context block takes the words of its gaps from its instructions', () => {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get('contextDropdown'), { gaps: 4, options: 3 });
  definition.stages[1].blocks[0].instructions = 'Every answer and every option is a term of the Target Vocabulary.';
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const { messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  const lines = messages[0].content.split('\n');
  const gaps = lines.indexOf('choices: one choice per gap, in the same order. options are three different words or short phrases, each in the form that fits the gap; answer is one of them, copied exactly. Every wrong option must clearly not fit its gap, so that only the answer is correct.');
  assert.ok(gaps >= 0);
  assert.equal(lines[gaps + 1], 'Every answer and every option is a term of the Target Vocabulary.');
});

// Numbered sentences with explanations, as in the grammar stages, are the same control: the
// look of the text is in the instructions, the explanations are a flag.
test('a dropdown block with explanations asks for them and keys them in a second part', () => {
  const control = CONTROL_CATALOG.get('contextDropdown');
  const run = params => {
    const template = compileTemplate(singleBlockTemplate(control, { gaps: 3, options: 2, ...params }), CONTROL_CATALOG);
    const { schema } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
    const key = exampleRun(template).lesson.stages[1].content.find(item => item.id === 'checked-block-answer-key');
    return { schema, key };
  };
  const explained = run({ explanations: true });
  assert.deepEqual(explained.schema.properties.choices.items.required, ['options', 'answer', 'explanation']);
  assert.deepEqual(explained.key.sections.map(section => section.title), ['Answers', 'Short explanations']);
  assert.match(explained.key.sections[1].text, /^1\. Star Kid needs a umbrella\.\n2\. /);

  const plain = run({});
  assert.deepEqual(plain.schema.properties.choices.items.required, ['options', 'answer']);
  assert.equal(plain.key.sections, undefined);
  assert.match(plain.key.text, /^1\. \*\*umbrella\*\*\n/);

  const context = { id: 'check', params: { gaps: 1, options: 2, explanations: true }, chrome: {}, random: () => 0 };
  const choice = { options: ['has got', 'have got'], answer: 'has got', explanation: ' ' };
  assert.throws(() => control.build({ text: '**1.** He [[1]] a cape.', choices: [choice] }, context), /не заполнено: пояснение в пропуске 1/);
});

// The task highlights the correct options for the teacher, so the key of a choice
// questions block is its explanations, numbered when there are several questions.
// Questions on the words of the lesson have no explanations and so no key.
test('a choice questions block keys only its explanations and has no key without them', () => {
  const control = CONTROL_CATALOG.get('choiceQuestions');
  // `answerKey` null: the block asks for no key.
  const definitionFor = (params, chrome, answerKey = {}) => {
    const definition = singleBlockTemplate(control, { questions: 2, options: 2, ...params });
    Object.assign(definition.stages[1].blocks[0], { chrome, ...(answerKey && { answerKey }) });
    return definition;
  };
  const run = (params, chrome, answerKey) => {
    const template = compileTemplate(definitionFor(params, chrome, answerKey), CONTROL_CATALOG);
    const { schema, messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
    const [task, key] = exampleRun(template).lesson.stages[1].content;
    return { schema, system: messages[0].content, task, key };
  };
  const plain = run({ explanations: false }, { variant: 'compact' }, null);
  assert.deepEqual(plain.schema.properties.questions.items.required, ['question', 'options', 'answer']);
  assert.doesNotMatch(plain.system, /explanation/);
  assert.equal(plain.task.variant, 'compact');
  assert.equal(plain.task.items.some(item => Object.hasOwn(item, 'explanation')), false);
  assert.equal(plain.key, undefined);
  const refused = validateTemplate(definitionFor({ explanations: false }, {}), CONTROL_CATALOG).errors;
  assert.deepEqual(refused.map(({ block, answerKey, detail }) => [block, answerKey, detail]),
    [['checked-block', null, 'без пояснений ключ не нужен: верные ответы подсвечены в задании']]);

  const explained = run({}, {});
  assert.deepEqual(explained.schema.properties.questions.items.required, ['question', 'options', 'answer', 'explanation']);
  assert.equal(explained.task.variant, undefined);
  assert.deepEqual(explained.key.sections.map(section => section.text),
    ['**1.** The text says so in the first paragraph.', '**2.** The text says so in the first paragraph.']);

  const checkboxes = run({ questions: 1, options: 3, maxAnswers: 2 }, {});
  assert.equal(checkboxes.task.type, 'checkboxChoice');
  assert.equal(Object.hasOwn(checkboxes.task, 'variant'), false);
  assert.deepEqual(checkboxes.key.sections.map(section => section.text), ['The text says so in the first paragraph.']);

  // "Tick the words you hear": one question, twelve words, the compact grid.
  const heard = run({ questions: 1, options: 12, maxAnswers: 10, explanations: false }, { variant: 'compact' }, null);
  assert.equal(heard.task.type, 'checkboxChoice');
  assert.equal(heard.task.variant, 'compact');
  assert.equal(heard.task.items[0].options.length, 12);
  assert.equal(heard.key, undefined);
});

// The task shows the teacher the letter of each ending, so the key holds only explanations.
test('a sentence halves block keys only its explanations and has no key without them', () => {
  const control = CONTROL_CATALOG.get('sentenceHalves');
  const definitionFor = (params, answerKey) => {
    const definition = singleBlockTemplate(control, { pairs: 2, ...params });
    if (answerKey) definition.stages[1].blocks[0].answerKey = answerKey;
    return definition;
  };
  const run = params => {
    const template = compileTemplate(definitionFor(params), CONTROL_CATALOG);
    const { schema, messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
    const [task, key] = exampleRun(template).lesson.stages[1].content;
    return { schema, system: messages[0].content, task, key };
  };
  const plain = run({});
  assert.deepEqual(plain.schema.properties.items.items.required, ['left', 'right']);
  assert.doesNotMatch(plain.system, /explanation/);
  assert.equal(plain.key, undefined);
  const refused = validateTemplate(definitionFor({}, {}), CONTROL_CATALOG).errors;
  assert.deepEqual(refused.map(({ block, answerKey, detail }) => [block, answerKey, detail]),
    [['checked-block', null, 'без пояснений ключ не нужен: учитель видит верные буквы в задании']]);

  const explained = run({ explanations: true });
  assert.deepEqual(explained.schema.properties.items.items.required, ['left', 'right', 'explanation']);
  assert.match(explained.system, /explanation is one short sentence/);
  // The task keeps its shape; the explanations go only to the key, by start number.
  assert.deepEqual(Object.keys(explained.task.items[0]), ['id', 'left', 'right']);
  assert.deepEqual(explained.key.sections.map(section => section.text),
    ['**1.** “Have got” shows what someone has.', '**2.** “Have got” shows what someone has.']);
});

// A dialogue and numbered sentences are the same control: the look of the text is in the
// instructions, the cues are a flag.
test('a typed-gaps block numbers its gaps in the text and shows cues only when they are on', () => {
  const control = CONTROL_CATALOG.get('cueGaps');
  const context = cues => ({ id: 'gaps', params: { gaps: 2, cues }, chrome: {} });
  const text = '**Mia:** Where [[1]] you?\n**Leo:** I [[2]] to the sea.';
  const task = control.build({ text, gaps: [{ answer: 'were', cue: 'be' }, { answer: 'went', cue: '' }] }, context(true));
  assert.equal(task.text, '**Mia:** Where [[gap-1]] you?\n**Leo:** I [[gap-2]] to the sea.');
  assert.deepEqual(task.gaps, [{ id: 'gap-1', answer: 'were', example: 'be' }, { id: 'gap-2', answer: 'went' }]);
  assert.deepEqual(control.answerKey({ component: task }).lines, ['**1.** were', '**2.** went']);

  const plain = control.build({ text, gaps: [{ answer: 'were', cue: 'be' }, { answer: 'went' }] }, context(false));
  assert.deepEqual(plain.gaps, [{ id: 'gap-1', answer: 'were' }, { id: 'gap-2', answer: 'went' }]);
  assert.deepEqual(control.schema({ params: { gaps: 2, cues: false } }).gaps.items.required, ['answer']);

  for (const broken of ['Where [[2]] you? I [[1]] to the sea.', 'Where [[1]] you?', 'Where [[1]] you? I [[x]] to the sea.']) {
    assert.throws(() => control.build({ text: broken, gaps: [{ answer: 'were' }, { answer: 'went' }] }, context(false)),
      /в тексте должны быть пропуски \[\[1\]\]–\[\[2\]\] по порядку/);
  }
});

test('a Fill in the Blanks block takes its answers from its instructions and needs no vocabulary', () => {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get('fillInBlanks'), { items: 4 });
  definition.stages[1].blocks[0].instructions = 'Every answer is a term of the Target Vocabulary.';
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const run = exampleRun(template);
  const { messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: run.variables });
  const lines = messages[0].content.split('\n');
  const items = lines.indexOf('Create exactly four sentences in items, each with one gap: before + answer + after form the sentence; answer is the word or short phrase the learner types into the gap, in the form that fits the sentence. Use four different answers.');
  assert.ok(items >= 0);
  assert.equal(lines[items + 1], 'Every answer is a term of the Target Vocabulary.');
  assert.deepEqual(CONTROL_CATALOG.get('fillInBlanks').inputs, {});
});

test('a Personalised Questions block takes the lesson words from its instructions and needs no vocabulary', () => {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get('personalizedQuestions'), { items: 3 });
  definition.stages[1].blocks[0].instructions = 'Each question contains a term of the Target Vocabulary in **bold**.';
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const { messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  const lines = messages[0].content.split('\n');
  const questions = lines.indexOf('questions: exactly three questions. followUp is a short extra question.');
  assert.ok(questions >= 0);
  assert.equal(lines[questions + 1], 'Each question contains a term of the Target Vocabulary in **bold**.');
  assert.deepEqual(CONTROL_CATALOG.get('personalizedQuestions').inputs, {});
});

test('a Describe and Guess block takes its words from its instructions and needs no vocabulary', () => {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get('describeAndGuess'), { items: 5 });
  definition.stages[1].blocks[0].instructions = 'Every item is a term of the Target Vocabulary.';
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const { messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  const lines = messages[0].content.split('\n');
  const terms = lines.indexOf('terms: exactly five different words or short phrases for the learner to describe.');
  assert.ok(terms >= 0);
  assert.equal(lines[terms + 1], 'Every item is a term of the Target Vocabulary.');
  assert.deepEqual(CONTROL_CATALOG.get('describeAndGuess').inputs, {});
});

test('a reading text takes its lesson words from its instructions and needs no vocabulary', () => {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get('readingText'), { minWords: 60, maxWords: 80 });
  definition.stages[1].blocks[0].instructions = 'Use 3 to 4 terms of the Target Vocabulary.';
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const { messages, schema } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  const lines = messages[0].content.split('\n');
  const images = lines.findIndex(line => line.startsWith('Both image prompts must be in English'));
  assert.ok(images >= 0);
  assert.equal(lines[images + 1], 'Use 3 to 4 terms of the Target Vocabulary.');
  assert.equal(schema.properties.usedVocabularyTerms, undefined);
  assert.deepEqual(CONTROL_CATALOG.get('readingText').inputs, {});
});

test('a role-play is only its role cards and takes its lesson words from its instructions', () => {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get('roleCards'), {});
  definition.stages[1].blocks[0].instructions = 'Use 2 to 3 terms of the Target Vocabulary.';
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const { messages, schema } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  const lines = messages[0].content.split('\n');
  const roles = lines.findIndex(line => line.startsWith('Create complementary Student and Teacher role cards.'));
  assert.ok(roles >= 0);
  assert.equal(lines[roles + 1], 'Use 2 to 3 terms of the Target Vocabulary.');
  // The example dialogue is a card of its own: a static block with a model-filled slot.
  assert.deepEqual(Object.keys(schema.properties), ['roles']);
  assert.deepEqual(CONTROL_CATALOG.get('roleCards').inputs, {});
});

test('Drag Sentences and Type the Words blocks take their words from their instructions and need no vocabulary', () => {
  const definition = singleBlockTemplate(CONTROL_CATALOG.get('dragSentences'), { sentences: 4 });
  definition.stages[1].blocks[0].instructions = 'Every gap is a term of the Target Vocabulary.';
  definition.stages[1].blocks.push({
    id: 'typed-words', kind: 'generated', control: 'translationHints', params: { items: 5 }, fields: { sentences: 'typedSentences' },
    instructions: 'One sentence for each term of the Target Vocabulary.',
  });
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const { messages, schema } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  const lines = messages[0].content.split('\n');
  const dragged = lines.indexOf('sentences: exactly four short sentences, each with exactly one gap written as the missing word or short phrase in double square brackets, for example "I put on my [[sunglasses]]." Use four different answers, each in the form that fits the sentence. No Markdown or HTML.');
  const typed = lines.indexOf('typedSentences: exactly five sentences. The missing word or short phrase is always the last words of the sentence. before is the English text before it; hint is its Russian translation; answer is the English word or phrase exactly as the learner should type it. Use five different answers.');
  assert.ok(dragged >= 0 && typed > dragged);
  assert.equal(lines[dragged + 1], 'Every gap is a term of the Target Vocabulary.');
  assert.equal(lines[typed + 1], 'One sentence for each term of the Target Vocabulary.');
  assert.deepEqual([schema.properties.sentences.maxItems, schema.properties.typedSentences.maxItems], [4, 5]);
  assert.deepEqual([CONTROL_CATALOG.get('dragSentences').inputs, CONTROL_CATALOG.get('translationHints').inputs], [{}, {}]);
});

test('a Translation Hints block puts the gap in the sentence and keeps the Russian hint with the gap', t => {
  const warn = silentWarnings(t);
  const control = CONTROL_CATALOG.get('translationHints');
  const context = { id: 'typed', params: { items: 2 }, chrome: {} };
  const sentences = [
    { before: 'We found the way with a', hint: '**бумажная карта**', answer: 'paper map' },
    { before: 'I packed my', hint: 'ручная кладь', answer: 'hand luggage' },
  ];
  const task = control.build({ sentences }, context);
  assert.equal(task.text, '**1.** We found the way with a [[extra-1]]\n**2.** I packed my [[extra-2]]');
  assert.deepEqual(task.gaps, [
    { id: 'extra-1', answer: 'paper map', hint: 'бумажная карта' },
    { id: 'extra-2', answer: 'hand luggage', hint: 'ручная кладь' },
  ]);
  assert.equal(warn.mock.callCount(), 1);
  assert.throws(
    () => control.build({ sentences: [sentences[0], { ...sentences[1], hint: ' ' }] }, context),
    /не заполнено: подсказка в предложении 2/,
  );
});

test('a Drag Sentences block with distractors asks for them, adds them to the word bank and keys only the gaps', () => {
  const control = CONTROL_CATALOG.get('dragSentences');
  const definition = singleBlockTemplate(control, { sentences: 2, distractors: 1 });
  Object.assign(definition.stages[1].blocks[0], { fields: { sentences: 'ruleSentences', distractors: 'ruleDistractors' }, answerKey: {} });
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const { messages, schema } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  assert.ok(messages[0].content.includes('ruleDistractors: exactly one plausible but wrong words or short phrases for the word bank, different from each other and from every answer.'));
  assert.equal(schema.properties.ruleDistractors.maxItems, 1);
  const context = { id: 'rule', params: { sentences: 2, distractors: 1 }, chrome: {} };
  const sentences = ['We use [[has]] with he.', 'We use [[have]] with they.'];
  const task = control.build({ sentences, distractors: ['had'] }, context);
  assert.deepEqual(task.words, ['had', 'has', 'have']);
  assert.equal(task.text, 'We use [[has]] with he.\n\nWe use [[have]] with they.');
  assert.deepEqual(control.answerKey({ component: task }).lines, ['1 has, 2 have.']);
  assert.throws(() => control.build({ sentences, distractors: ['has'] }, context), /слова в пропусках и лишние варианты не должны повторяться/);

  const plain = compileTemplate(singleBlockTemplate(control, { sentences: 2 }), CONTROL_CATALOG);
  assert.equal(plain.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(plain).variables }).schema.properties.distractors, undefined);
});

test('a Drag Sentences block with the paragraph flag asks for one connected text and shows it as one paragraph', () => {
  const control = CONTROL_CATALOG.get('dragSentences');
  const params = { sentences: 2, distractors: 0, paragraph: true };
  const template = compileTemplate(singleBlockTemplate(control, params), CONTROL_CATALOG);
  const { messages } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  assert.ok(messages[0].content.includes('Use two different answers, each in the form that fits the sentence. The sentences come in reading order and together read as one connected text. No Markdown or HTML.'));
  const task = control.build({ sentences: ['We got a [[puppy]] today!', 'He loves his new [[leash]].'] }, { id: 'post', params, chrome: {} });
  assert.equal(task.text, 'We got a [[puppy]] today! He loves his new [[leash]].');
  assert.deepEqual(control.answerKey({ component: task }).lines, ['1 puppy, 2 leash.']);
});

test('a Sentence Builder block keeps bracketed phrases on one card and drops orders made of other cards', t => {
  const warn = silentWarnings(t);
  const control = CONTROL_CATALOG.get('sentenceBuilder');
  const params = { sentences: 2, hints: false, completionText: 'Well done!' };
  const context = { id: 'builder', params, chrome: {} };
  const component = control.build({ items: [
    {
      sentence: 'You should take [your phone] and [your keys] with you.',
      otherOrders: ['You should take [your keys] and [your phone] with you.', 'You should take your keys and your phone with you.'],
    },
    { sentence: 'Phones are bad.', otherOrders: ['Phones are bad.'] },
  ] }, context);
  assert.deepEqual(component.items[0].tokens.map(token => token.text),
    ['You', 'should', 'take', 'your phone', 'and', 'your keys', 'with', 'you.']);
  assert.equal(component.items[0].acceptedOrders.length, 2);
  assert.equal(component.items[1].acceptedOrders.length, 1);
  assert.deepEqual([component.hintsEnabled, component.completionText], [false, 'Well done!']);
  assert.deepEqual(warnings(warn), [
    'builder: в предложении 1 другой порядок не из тех же карточек, убран: You should take your keys and your phone with you.',
  ]);
  const items = [{ sentence: 'Phones are bad.', otherOrders: [] }, { sentence: 'Phones are bad.', otherOrders: [] }];
  assert.throws(() => control.build({ items }, context), /не должны повторяться/);
  assert.throws(() => control.build({ items: [items[0], { sentence: 'Phones [are bad.', otherOrders: [] }] }, context),
    /builder: предложении 2: Проверьте квадратные скобки/);
});

test('a Category Sort block asks for equal groups, numbers its groups and cards and keys each group', t => {
  const warn = silentWarnings(t);
  const control = CONTROL_CATALOG.get('categorySort');
  const definition = singleBlockTemplate(control, { groups: 2, cardsPerGroup: 3 });
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const { schema } = template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables });
  const groups = schema.properties.groups;
  assert.deepEqual([groups.minItems, groups.maxItems, groups.items.properties.cards.minItems, groups.items.properties.cards.maxItems], [2, 2, 3, 3]);
  const [, checked] = exampleRun(template).lesson.stages;
  const [component, key] = checked.content;
  assert.deepEqual(component.categories, [{ id: 'group-1', title: 'Fruit' }, { id: 'group-2', title: 'Vegetables' }]);
  assert.deepEqual(component.items.map(item => [item.id, item.categoryId]), [
    ['card-1', 'group-1'], ['card-2', 'group-1'], ['card-3', 'group-1'], ['card-4', 'group-2'], ['card-5', 'group-2'], ['card-6', 'group-2'],
  ]);
  assert.deepEqual([component.title, component.instruction], ['Sort the cards into groups.', 'Put each card into the right basket.']);
  assert.deepEqual(key.sections.map(section => section.text), ['**Fruit:** apple, banana, cherry.', '**Vegetables:** carrot, potato, onion.']);

  const context = { id: 'sort', params: { groups: 2, cardsPerGroup: 2 }, chrome: { title: 'Food' } };
  const built = control.build({ groups: [
    { title: ' *Fruit* ', cards: ['an   apple', 'a pear'] }, { title: 'Drinks', cards: ['tea', 'milk'] },
  ] }, context);
  assert.deepEqual([built.title, built.categories[0].title, built.items[0].text], ['Food', 'Fruit', 'an apple']);
  assert.deepEqual(warnings(warn), ['«Food»: убрана Markdown-разметка в группе 1.']);
  const fruit = { title: 'Fruit', cards: ['apple', 'pear'] };
  for (const [groups, message] of [
    [[fruit], /нужно ровно 2 \(групп\), получено 1/],
    [[fruit, { title: 'Drinks', cards: ['tea'] }], /нужно ровно 2 \(карточек в группе 2\), получено 1/],
    [[fruit, { title: 'fruit', cards: ['tea', 'milk'] }], /названия групп не должны повторяться/],
    [[fruit, { title: 'Drinks', cards: ['tea', 'Apple'] }], /карточки не должны повторяться/],
    [[fruit, { title: 'Drinks', cards: ['tea', ' '] }], /не заполнено: карточка в группе 2/],
    [[fruit, { title: 'D'.repeat(41), cards: ['tea', 'milk'] }], /название группы 2 длиннее 40 символов/],
    [[fruit, { title: 'Drinks', cards: ['tea', 'm'.repeat(81)] }], /карточка в группе 2 длиннее 80 символов/],
    [[fruit, { title: 'Drinks', cards: ['tea', '<b>milk</b>'] }], /Карточка в группе «Drinks»: уберите HTML-разметку/],
  ]) assert.throws(() => control.build({ groups }, context), message);
});

test('a Line Order block asks for the lines in order, finds its two speakers and keys the order', t => {
  const warn = silentWarnings(t);
  const control = CONTROL_CATALOG.get('lineOrder');
  const request = params => {
    const template = compileTemplate(singleBlockTemplate(control, params), CONTROL_CATALOG);
    return { template, schema: template.request('checked', { inputs: { topic: 'Topic' }, variables: exampleRun(template).variables }).schema };
  };
  const { template, schema } = request({ lines: 4 });
  const lines = schema.properties.lines;
  assert.deepEqual([lines.minItems, lines.maxItems, lines.items.required], [4, 4, ['speaker', 'text']]);
  const story = request({ lines: 3, look: 'story' }).schema.properties.lines;
  assert.deepEqual([story.minItems, story.items.required, Object.keys(story.items.properties)], [3, ['text'], ['text']]);
  const [, checked] = exampleRun(template).lesson.stages;
  const [component, key] = checked.content;
  assert.deepEqual(component.speakers, [{ id: 'speaker-1', name: 'Waiter' }, { id: 'speaker-2', name: 'Customer' }]);
  assert.deepEqual(component.lines.map(line => [line.id, line.speakerId]), [
    ['line-1', 'speaker-1'], ['line-2', 'speaker-2'], ['line-3', 'speaker-1'], ['line-4', 'speaker-2'],
  ]);
  assert.deepEqual([component.title, component.instruction], ['Put the dialogue in order.', 'Drag a line by the handle or use the arrows, then press Check.']);
  assert.match(key.sections.map(section => section.text).join('\n\n'),
    /^\*\*1\.\*\* Waiter: Good evening! Are you ready to order\?\n\n\*\*2\.\*\* Customer: Yes, I’d like the chicken soup, please\./);
  for (const look of ['dialogue', 'story', 'timeline']) {
    for (let count = 3; count <= 8; count++) {
      const built = control.build(control.example({ params: { lines: count, look } }), { id: 'order', params: { lines: count, look }, chrome: {} });
      assert.equal(built.lines.length, count, `${look} ${count}`);
    }
  }

  const context = { id: 'order', params: { lines: 3, look: 'dialogue' }, chrome: { title: 'Café' } };
  // The speaker who talks first is on the left; a name differing only in case is the same person.
  const built = control.build({ lines: [
    { speaker: 'Customer', text: ' Can I   have the *menu*, please? ' }, { speaker: 'Waiter', text: 'Of course. Here you are.' },
    { speaker: 'customer', text: 'Thank you!' },
  ] }, context);
  assert.deepEqual([built.title, built.speakers.map(speaker => speaker.name), built.lines[0].text, built.lines[2].speakerId],
    ['Café', ['Customer', 'Waiter'], 'Can I have the menu, please?', 'speaker-1']);
  assert.deepEqual(warnings(warn), ['«Café»: убрана Markdown-разметка в строке 1.']);
  const told = control.build({ lines: [{ text: 'Anna woke up.' }, { text: 'She had breakfast.' }, { text: 'She went to school.' }] },
    { ...context, params: { lines: 3, look: 'story' }, chrome: {} });
  assert.deepEqual([told.title, told.speakers, Object.keys(told.lines[0])], ['Put the story in order.', undefined, ['id', 'text']]);
  const timeline = control.build({ lines: told.lines }, { ...context, params: { lines: 3, look: 'timeline' }, chrome: {} });
  assert.deepEqual([timeline.title, timeline.look, timeline.lines], ['Build the timeline.', 'timeline', told.lines]);
  const line = (speaker, text) => ({ speaker, text });
  const two = [line('Customer', 'Hello!'), line('Waiter', 'Good evening.')];
  for (const [lines, message] of [
    [two, /нужно ровно 3 \(строк\), получено 2/],
    [[...two, line('Cook', 'Soup is ready.')], /в диалоге нужно ровно два собеседника, получено 3: Customer, Waiter, Cook/],
    [[line('Customer', 'Hello!'), line('Customer', 'Anyone here?'), line('Customer', 'Hmm.')], /ровно два собеседника, получено 1/],
    [[...two, line('Customer', 'hello!')], /строки не должны повторяться/],
    [[...two, line('Customer', 'x'.repeat(161))], /строка 3 длиннее 160 символов/],
    [[...two, line('C'.repeat(25), 'Bye.')], /говорящий в строке 3 длиннее 24 символов/],
    [[...two, line('Customer', ' ')], /не заполнено: строка 3/],
    [[...two, line('', 'Bye.')], /не заполнено: говорящий в строке 3/],
    [[...two, line('Customer', '<b>Bye.</b>')], /Строка 3: уберите HTML-разметку/],
  ]) assert.throws(() => control.build({ lines }, context), message);
});
