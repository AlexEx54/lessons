'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createControlCatalog } = require('../lib/lesson-templates/control-catalog.js');
const { flag, integer } = require('../lib/template-controls/helpers.js');
const { recoverLessonGeneration } = require('../lib/lesson-generation-recovery.js');
const { compileTemplate } = require('../lib/lesson-templates/template-engine.js');
const { TemplateValidationError, validateTemplate } = require('../lib/lesson-templates/validate-template.js');

const stringArray = count => ({ type: 'array', minItems: count, maxItems: count, items: { type: 'string', minLength: 1 } });

// Small stand-ins for real controls: enough behaviour to exercise every engine path.
const CONTROLS = [
  {
    type: 'guessGame',
    fields: ['checks', 'guesses'],
    params: { checks: integer('Проверок', 1, 4, 2), guesses: integer('Догадок', 1, 3, 1) },
    chrome: ['title'],
    outputs: { guesses: 'statements' },
    schema: ({ params }) => ({ checks: stringArray(params.checks), guesses: stringArray(params.guesses) }),
    rules: ({ params, f }) => [`${f.checks}: exactly ${params.checks} statements.`, `${f.guesses}: exactly ${params.guesses} statements.`],
    defaultInstructions: 'Statements must be short.',
    build: (data, { id, chrome }) => ({ type: 'factOrMyth', id, title: chrome.title, items: [...data.checks, ...data.guesses] }),
    exports: (component, { params }) => ({
      guesses: component.items.slice(-params.guesses).map((text, index) => ({ number: params.checks + index + 1, text })),
    }),
    answerKey: ({ component }) => ({ list: true, lines: component.items.map((text, index) => `${index + 1}. ${text}`) }),
    example: ({ params }) => ({
      checks: Array.from({ length: params.checks }, (_, index) => `Check ${index + 1}.`),
      guesses: Array.from({ length: params.guesses }, (_, index) => `Guess ${index + 1}.`),
    }),
  },
  {
    type: 'wordList',
    fields: ['words'],
    params: { count: integer('Слов', 2, 10, 3) },
    outputs: { vocabulary: 'vocabulary' },
    schema: ({ params }) => ({ words: { type: 'array', minItems: params.count, maxItems: params.count, items: { type: 'object' } } }),
    rules: ({ params, f }) => [`${f.words}: exactly ${params.count} items.`],
    defaultInstructions: 'Useful words for the topic.',
    build: (data, { id }) => ({ type: 'markdownCard', id, items: data.words }),
    exports: component => ({ vocabulary: component.items }),
    example: ({ params }) => ({
      words: Array.from({ length: params.count }, (_, index) => ({ term: `word${index + 1}`, definition: `meaning ${index + 1}` })),
    }),
  },
  {
    type: 'stories',
    fields: ['stories'],
    params: { count: integer('Историй', 1, 6, 2) },
    inputs: { guesses: 'statements' },
    schema: ({ params }) => ({ stories: stringArray(params.count) }),
    rules: ({ params, links, f }) => [`${f.stories}: exactly ${params.count} stories that answer ${links.guesses.label}.`],
    build: (data, { id, links }) => {
      data.stories.forEach((story, index) => {
        if (!story.trim()) throw new Error(`Story ${index + 1} is empty.`);
      });
      return { type: 'storyCards', id, stories: data.stories, guesses: links.guesses.value.map(guess => guess.number) };
    },
    example: ({ params }) => ({ stories: Array.from({ length: params.count }, (_, index) => `Story ${index + 1}.`) }),
  },
  {
    type: 'meaningsQuiz',
    fields: ['title'],
    inputs: { vocabulary: 'vocabulary' },
    schema: () => ({ title: { type: 'string', minLength: 1 } }),
    rules: ({ links, f }) => [`${f.title}: a title for a quiz on ${links.vocabulary.label}.`],
    build: (data, { id, links }) => ({ type: 'multipleChoice', id, title: data.title, items: links.vocabulary.value.map(item => item.term) }),
    example: () => ({ title: 'Quiz' }),
  },
  {
    type: 'bullets',
    fields: ['items'],
    params: { count: integer('Строк', 1, 5, 2) },
    schema: ({ params }) => ({ items: stringArray(params.count) }),
    rules: ({ params, f }) => [`${f.items}: exactly ${params.count} items.`, 'Write list items without Markdown.'],
    build: (data, { id }) => ({ type: 'markdownCard', id, text: data.items.join('\n') }),
    example: ({ params }) => ({ items: Array.from({ length: params.count }, (_, index) => `Item ${index + 1}`) }),
  },
];

const catalog = createControlCatalog(CONTROLS);

// Display order differs from data-flow order: Recap is shown second but needs Vocabulary.
function definition() {
  return {
    schemaVersion: 'lesson-template-v1',
    id: 'test-template',
    title: 'Test template',
    inputs: {
      topic: { label: 'Тема урока' },
      warmUpTopic: { label: 'Тема разминки', optional: true, fallback: 'topic' },
    },
    stages: [
      {
        id: 'intro', title: 'Intro', durationMinutes: 2, icon: 'video',
        blocks: [{ id: 'intro-video', kind: 'static', component: { type: 'videoPlayer', title: 'Watch' } }],
      },
      {
        id: 'recap', title: 'Recap', durationMinutes: 3,
        context: { 'Target Vocabulary': '$var.lessonWords' },
        blocks: [
          { id: 'recap-quiz', kind: 'generated', control: 'meaningsQuiz', inputs: { vocabulary: 'lessonWords' } },
        ],
      },
      {
        id: 'guess', title: 'Guess', durationMinutes: 5,
        context: { 'Lesson topic': '$input.warmUpTopic' },
        instructions: 'Generate a Fact or Myth warm-up.',
        blocks: [
          { id: 'guess-note', kind: 'static', component: { type: 'teacherNote', text: 'Say "{{firstCheck}}" first. Success: {{success}}' },
            slots: { firstCheck: { from: 'guess-game.items[0]' }, success: { rule: 'One measurable sentence.' } } },
          { id: 'guess-game', kind: 'generated', control: 'guessGame', params: { checks: 2 }, chrome: { title: 'Fact or Myth?' },
            exports: { guesses: 'guesses' }, answerKey: { title: 'Answers' } },
        ],
      },
      {
        id: 'vocabulary', title: 'Vocabulary', durationMinutes: 8,
        context: { 'Lesson topic': '$input.topic', 'Guess statements': '$var.guesses' },
        blocks: [
          { id: 'vocabulary-stories', kind: 'generated', control: 'stories', inputs: { guesses: 'guesses' } },
          { id: 'vocabulary-list', kind: 'generated', control: 'wordList',
            fields: { words: 'vocabularyItems' }, exports: { vocabulary: 'lessonWords' }, instructions: 'Words about the topic.' },
          { id: 'vocabulary-support', kind: 'row', blocks: [
            { id: 'vocabulary-starters', kind: 'generated', control: 'bullets', fields: { items: 'sentenceStarters' } },
            { id: 'vocabulary-challenge', kind: 'generated', control: 'bullets', fields: { items: 'challengeItems' } },
          ] },
        ],
      },
    ],
  };
}

const GUESS_ANSWER = {
  checks: ['Cats can swim.', 'Dogs fly.'],
  guesses: ['Somebody in our stories has a red hat.'],
  success: 'The student explains two answers.',
};
const VOCABULARY_ANSWER = {
  stories: ['I have a **hat** and a **scarf**.', 'My **boots** are new.'],
  vocabularyItems: [
    { term: 'hat', definition: 'You wear it on your head.' },
    { term: 'scarf', definition: 'You wear it round your neck.' },
    { term: 'boots', definition: 'Strong shoes.' },
  ],
  sentenceStarters: ['I like…', 'My favourite…'],
  challengeItems: ['Use a negative.', 'Ask a question.'],
};
const RECAP_ANSWER = { title: 'Word quiz' };
const ANSWERS = { guess: GUESS_ANSWER, vocabulary: VOCABULARY_ANSWER, recap: RECAP_ANSWER };

function runAll(plan, answers) {
  const inputs = plan.resolveInputs({ topic: 'Clothes' });
  let state = { lesson: plan.createSkeleton({ topic: 'Clothes', title: 'Clothes' }), variables: {} };
  for (const step of plan.steps) {
    const request = step.needsModel ? plan.request(step.key, { inputs, variables: state.variables, preamble: 'Target learner: A2' }) : null;
    state = plan.apply(step.key, state, answers[step.key]);
    if (request) state.requests = { ...state.requests, [step.key]: request };
  }
  return state;
}

test('steps follow data flow while the skeleton keeps display order', () => {
  const plan = compileTemplate(definition(), catalog);
  assert.deepEqual(plan.steps.map(step => [step.key, step.needsModel]), [
    ['guess', true], ['vocabulary', true], ['recap', true],
  ]);

  const skeleton = plan.createSkeleton({ topic: 'Clothes' });
  assert.equal(skeleton.schemaVersion, 'lesson-draft-v1');
  assert.deepEqual(skeleton.meta, { lessonNumber: 1, durationMinutes: 18, topic: 'Clothes' });
  assert.deepEqual(skeleton.stages.map(stage => [stage.id, stage.number, stage.content.length]), [
    ['intro', 1, 1], ['recap', 2, 0], ['guess', 3, 0], ['vocabulary', 4, 0],
  ]);
  assert.deepEqual(skeleton.stages[0], {
    id: 'intro', title: 'Intro', durationMinutes: 2, icon: 'video', number: 1,
    content: [{ type: 'videoPlayer', title: 'Watch', id: 'intro-video' }],
  });
});

test('stage request assembles the prompt, the flat schema and the context', () => {
  const plan = compileTemplate(definition(), catalog);
  const guess = plan.request('guess', { inputs: plan.resolveInputs({ topic: 'Clothes' }), preamble: 'Target learner: A2' });
  assert.equal(guess.messages[0].content, [
    'Target learner: A2',
    'You design one-to-one English lessons.',
    'Generate a Fact or Myth warm-up.',
    'checks: exactly 2 statements.',
    'guesses: exactly 1 statements.',
    'Statements must be short.',
    'success: One measurable sentence.',
    'Return JSON matching the supplied schema and nothing else.',
  ].join('\n'));
  // warmUpTopic falls back to topic.
  assert.equal(guess.messages[1].content, 'Lesson topic: Clothes');
  // Answer fields follow display order: the note with the slot comes before the game.
  assert.deepEqual(guess.schema.required, ['success', 'checks', 'guesses']);
  assert.equal(guess.schema.additionalProperties, false);
  assert.equal(guess.schemaName, 'easyclass_guess');

  const vocabulary = plan.request('vocabulary', {
    inputs: plan.resolveInputs({ topic: 'Clothes' }),
    variables: { guesses: [{ number: 3, text: 'Somebody has a hat.' }, { number: 4, text: 'Somebody is cold.' }] },
  });
  assert.equal(vocabulary.messages[0].content, [
    'You design one-to-one English lessons.',
    'stories: exactly 2 stories that answer Guess statements.',
    'vocabularyItems: exactly 3 items.',
    'Words about the topic.',
    'sentenceStarters: exactly 2 items.',
    // Both lists share this rule; the prompt keeps it once.
    'Write list items without Markdown.',
    'challengeItems: exactly 2 items.',
    'Return JSON matching the supplied schema and nothing else.',
  ].join('\n'));
  assert.equal(vocabulary.messages[1].content, [
    'Lesson topic: Clothes',
    'Guess statements:',
    '1. Somebody has a hat.',
    '2. Somebody is cold.',
  ].join('\n'));
  assert.deepEqual(vocabulary.schema.required, ['stories', 'vocabularyItems', 'sentenceStarters', 'challengeItems']);

  // A variable of an earlier stage reaches the model by its context label.
  const recap = plan.request('recap', { inputs: plan.resolveInputs({ topic: 'Clothes' }), variables: { lessonWords: VOCABULARY_ANSWER.vocabularyItems } });
  assert.match(recap.messages[0].content, /^title: a title for a quiz on Target Vocabulary\.$/m);
  assert.equal(recap.messages[1].content, 'Target Vocabulary: ["hat","scarf","boots"]');
});

test('apply builds stages in display order, fills slots and passes variables on', () => {
  const plan = compileTemplate(definition(), catalog);
  const state = runAll(plan, ANSWERS);
  const [, recap, guess, vocabulary] = state.lesson.stages;

  assert.deepEqual(guess.content.map(component => component.id), ['guess-note', 'guess-game', 'guess-game-answer-key']);
  assert.equal(guess.content[0].text, 'Say "Cats can swim." first. Success: The student explains two answers.');
  assert.deepEqual(guess.content[2], {
    type: 'markdownCard', id: 'guess-game-answer-key', title: 'Answers',
    text: '1. Cats can swim.\n2. Dogs fly.\n3. Somebody in our stories has a red hat.',
    icon: 'check', accentColor: '#20A85B', studentVisibility: 'teacherOnly',
  });

  assert.deepEqual(vocabulary.content.map(component => component.id), ['vocabulary-stories', 'vocabulary-list', 'vocabulary-support']);
  assert.deepEqual(vocabulary.content[0].guesses, [3]);
  assert.deepEqual(vocabulary.content[2], {
    type: 'cardRow',
    id: 'vocabulary-support',
    items: [
      { type: 'markdownCard', id: 'vocabulary-starters', text: 'I like…\nMy favourite…' },
      { type: 'markdownCard', id: 'vocabulary-challenge', text: 'Use a negative.\nAsk a question.' },
    ],
  });
  assert.deepEqual(recap.content, [{ type: 'multipleChoice', id: 'recap-quiz', title: 'Word quiz', items: ['hat', 'scarf', 'boots'] }]);
  assert.deepEqual(Object.keys(state.variables), ['guesses', 'lessonWords']);
  assert.deepEqual(state.variables.guesses, [{ number: 3, text: 'Somebody in our stories has a red hat.' }]);
});

test('a static block may use a field another static block of its stage describes', () => {
  const shared = definition();
  stage(shared, 'guess').blocks.push(
    { id: 'guess-recap-note', kind: 'static', component: { type: 'teacherNote', text: 'Again: {{success}} Start with "{{firstCheck}}".' } },
  );
  const plan = compileTemplate(shared, catalog);
  const guess = runAll(plan, ANSWERS).lesson.stages[2];
  assert.equal(guess.content.at(-1).text, 'Again: The student explains two answers. Start with "Cats can swim.".');
  // The model writes a shared field once.
  assert.deepEqual(plan.request('guess', { inputs: plan.resolveInputs({ topic: 'Clothes' }) }).schema.required.filter(key => key === 'success'), ['success']);

  // A field of another stage is not shared, and a copied field is described once.
  const broken = definition();
  stage(broken, 'vocabulary').blocks.push({ id: 'vocabulary-note', kind: 'static', component: { type: 'teacherNote', text: '{{success}}' } });
  stage(broken, 'guess').blocks.push({ id: 'guess-copy', kind: 'static', component: { type: 'teacherNote', text: '{{firstCheck}}' },
    slots: { firstCheck: { from: 'guess-game.items[1]' } } });
  assert.deepEqual(validateTemplate(broken, catalog).errors.map(({ block: id, slot, message }) => [id, slot, message]), [
    ['guess-copy', 'firstCheck', 'Поле firstCheck описано дважды в этапе guess: в guess-note и в guess-copy.'],
    ['vocabulary-note', undefined, 'В блоке vocabulary-note поле {{success}} не описано ни в нём, ни в другом блоке этапа, и в context этапа нет такой переменной.'],
  ]);
});

test('apply rejects an answer without a required field and control validation errors', () => {
  const plan = compileTemplate(definition(), catalog);
  const state = { lesson: plan.createSkeleton(), variables: {} };
  assert.throws(() => plan.apply('guess', state, { checks: ['A.', 'B.'], guesses: ['C.'] }), /нет поля success/);

  const guessed = plan.apply('guess', state, GUESS_ANSWER);
  assert.throws(
    () => plan.apply('vocabulary', guessed, { ...VOCABULARY_ANSWER, stories: ['A hat.', ' '] }),
    /Story 2 is empty/,
  );
  assert.throws(() => plan.apply('recap', state, RECAP_ANSWER), /lessonWords ещё не готова/);
});

test('apply turns a straight apostrophe between letters curly and leaves quotes as written', () => {
  const plan = compileTemplate(definition(), catalog);
  const state = { lesson: plan.createSkeleton(), variables: {} };
  const { lesson } = plan.apply('guess', state, {
    checks: ["Rosie's cat can't swim.", 'Dogs fly.'],
    guesses: ["Somebody says 'hello' to Tom’s dog."],
    success: "The student doesn't read the answers.",
  });
  const text = JSON.stringify(lesson.stages.find(stage => stage.id === 'guess').content);
  for (const expected of ['Rosie’s cat can’t swim.', "says 'hello' to Tom’s dog.", 'doesn’t read']) assert.ok(text.includes(expected), expected);
  assert.equal(text.match(/\p{L}'\p{L}/gu), null);
});

test('example run builds every stage without the model', () => {
  const plan = compileTemplate(definition(), catalog);
  let state = { lesson: plan.createSkeleton(), variables: {} };
  for (const step of plan.steps) state = plan.applyExample(step.key, state, { random: () => 0 });
  const guess = state.lesson.stages.find(stage => stage.id === 'guess');
  assert.equal(guess.content[0].text, 'Say "Check 1." first. Success: One measurable sentence.');
  assert.deepEqual(state.lesson.stages[1].content[0].items, ['word1', 'word2', 'word3']);
});

test('an example run takes the template examples and falls back when one no longer fits', t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const withExamples = definition();
  block(withExamples, 'guess', 'guess-note').slots.success.example = ' The student explains both answers. ';
  block(withExamples, 'guess', 'guess-game').example = { checks: ['Cats can swim.', 'Dogs fly.'], guesses: ['Somebody has a red hat.'] };
  block(withExamples, 'vocabulary', 'vocabulary-list').example = {
    words: ['hat', 'scarf', 'boots'].map(term => ({ term, definition: `A ${term}.` })),
  };
  // A story is empty, so the block falls back to the control's sample.
  block(withExamples, 'vocabulary', 'vocabulary-stories').example = { stories: ['A hat.', ' '] };

  const plan = compileTemplate(withExamples, catalog);
  let state = { lesson: plan.createSkeleton(), variables: {} };
  for (const step of plan.steps) state = plan.applyExample(step.key, state, { random: () => 0 });
  const content = id => state.lesson.stages.find(stage => stage.id === id).content;

  assert.equal(content('guess')[0].text, 'Say "Cats can swim." first. Success: The student explains both answers.');
  assert.deepEqual(content('guess')[1].items, ['Cats can swim.', 'Dogs fly.', 'Somebody has a red hat.']);
  assert.deepEqual(state.variables.guesses, [{ number: 3, text: 'Somebody has a red hat.' }]);
  assert.deepEqual(content('recap')[0].items, ['hat', 'scarf', 'boots']);
  assert.deepEqual(content('vocabulary')[0].stories, ['Story 1.', 'Story 2.']);
  assert.deepEqual(content('vocabulary')[2].items.map(item => item.text), ['Item 1\nItem 2', 'Item 1\nItem 2']);
  assert.deepEqual(warn.mock.calls.map(call => call.arguments[0]), [
    'Пример блока vocabulary-stories не подошёл, взят пример контрола: Story 2 is empty.',
  ]);
});

test('example problems name the slot or the block', () => {
  const messages = errorsAfter(template => {
    const note = block(template, 'guess', 'guess-note');
    note.slots.success.example = 7;
    note.slots.firstCheck.example = 'A check.';
    block(template, 'guess', 'guess-game').example = ['Cats can swim.'];
    block(template, 'recap', 'recap-quiz').example = { text: 'Checks' };
    block(template, 'vocabulary', 'vocabulary-list').example = { words: [], terms: [] };
  }).join('\n');
  assert.match(messages, /Пример слота success блока guess-note должен быть текстом рядом с rule/);
  assert.match(messages, /Пример слота firstCheck блока guess-note должен быть текстом рядом с rule/);
  assert.match(messages, /Пример блока guess-game должен быть объектом с полями контрола/);
  assert.match(messages, /В примере блока recap-quiz лишнее поле text/);
  assert.match(messages, /В примере блока vocabulary-list лишнее поле terms/);
});

test('inputs are trimmed, fall back, and required ones must be filled', () => {
  const plan = compileTemplate(definition(), catalog);
  assert.deepEqual(plan.resolveInputs({ topic: ' Clothes ', warmUpTopic: ' Hats ' }), { topic: 'Clothes', warmUpTopic: 'Hats' });
  assert.deepEqual(plan.resolveInputs({ topic: 'Clothes', warmUpTopic: '  ' }), { topic: 'Clothes', warmUpTopic: 'Clothes' });
  assert.throws(() => plan.resolveInputs({}), error => error.statusCode === 400 && /«Тема урока»/.test(error.message));
  assert.throws(() => plan.resolveInputs({ topic: 7 }), error => error.statusCode === 400 && /«Тема урока» должно быть строкой/.test(error.message));
  assert.throws(
    () => plan.resolveInputs({ topic: 'Clothes', warmUpTopic: 'x'.repeat(121) }),
    error => error.statusCode === 400 && /не более 120/.test(error.message),
  );
  assert.deepEqual(plan.resolveInputs({ topic: 'Clothes', unknown: 'skipped' }), { topic: 'Clothes', warmUpTopic: 'Clothes' });
});

test('every template asks for a required topic; a placeholder is optional text', () => {
  assert.deepEqual(errorsAfter(template => { template.inputs.topic.placeholder = 'Напр. Clothes'; }), []);
  assert.match(errorsAfter(template => { template.inputs.topic.placeholder = ' '; }).join('\n'), /Подсказка поля ввода topic/);
  const topicProblem = /обязательное поле ввода topic/;
  assert.match(errorsAfter(template => { template.inputs.topic.optional = true; }).join('\n'), topicProblem);
  assert.match(errorsAfter(template => {
    template.inputs = { theme: { label: 'Тема' } };
  }).join('\n'), topicProblem);
});

test('a problem of an input names the input', () => {
  const broken = definition();
  broken.inputs.warmUpTopic.label = ' ';
  broken.inputs.warmUpTopic.fallback = 'missing';
  broken.inputs.topic.optional = true;
  assert.deepEqual(validateTemplate(broken, catalog).errors.map(error => error.input), ['warmUpTopic', 'topic', 'warmUpTopic']);
});

function errorsAfter(change) {
  const broken = definition();
  change(broken);
  return validateTemplate(broken, catalog).errors.map(error => error.message);
}

const stage = (template, id) => template.stages.find(candidate => candidate.id === id);
const block = (template, stageId, blockId) => stage(template, stageId).blocks.find(candidate => candidate.id === blockId);

test('validation reports broken links between blocks', () => {
  assert.match(
    errorsAfter(template => { block(template, 'recap', 'recap-quiz').inputs.vocabulary = 'missingWords'; }).join('\n'),
    /читает переменную missingWords, которую никто не отдаёт/,
  );
  assert.match(
    errorsAfter(template => { block(template, 'recap', 'recap-quiz').inputs.vocabulary = 'guesses'; }).join('\n'),
    /ждёт словарь, а guesses — утверждения/,
  );
  assert.match(
    errorsAfter(template => { delete stage(template, 'vocabulary').context['Guess statements']; }).join('\n'),
    /читает guesses из этапа guess: добавьте её в context этапа vocabulary/,
  );
  assert.match(
    errorsAfter(template => { block(template, 'guess', 'guess-game').exports.guesses = 'lessonWords'; }).join('\n'),
    /lessonWords отдают два блока/,
  );
  assert.match(
    errorsAfter(template => { delete block(template, 'vocabulary', 'vocabulary-stories').inputs; }).join('\n'),
    /нужен вход guesses \(утверждения\)/,
  );
});

test('validation reports cycles, variables of the own stage and answer field collisions', () => {
  assert.match(
    errorsAfter(template => {
      stage(template, 'guess').context.Words = '$var.lessonWords';
    }).join('\n'),
    /Этапы зависят друг от друга по кругу: guess, vocabulary/,
  );
  assert.match(
    errorsAfter(template => {
      const vocabulary = stage(template, 'vocabulary');
      vocabulary.blocks.push({ id: 'vocabulary-game', kind: 'generated', control: 'guessGame', exports: { guesses: 'moreGuesses' } });
      vocabulary.blocks.push({ id: 'vocabulary-more', kind: 'generated', control: 'stories', fields: { stories: 'moreStories' }, inputs: { guesses: 'moreGuesses' } });
    }).join('\n'),
    /vocabulary-more читает moreGuesses своего этапа: этап пишется одним ответом, перенесите блок в следующий этап/,
  );
  assert.match(
    errorsAfter(template => {
      stage(template, 'vocabulary').blocks.push({ id: 'vocabulary-quiz', kind: 'generated', control: 'meaningsQuiz', inputs: { vocabulary: 'lessonWords' } });
    }).join('\n'),
    /vocabulary-quiz читает lessonWords своего этапа/,
  );
  assert.match(
    errorsAfter(template => { block(template, 'vocabulary', 'vocabulary-list').fields = { words: 'stories' }; }).join('\n'),
    /поле ответа stories занято дважды/,
  );
  assert.match(
    errorsAfter(template => { stage(template, 'vocabulary').blocks[2].blocks[1].fields = {}; stage(template, 'vocabulary').blocks[2].blocks[0].fields = {}; }).join('\n'),
    /поле ответа items занято дважды/,
  );
});

test('validation reports block-level mistakes', () => {
  const messages = errorsAfter(template => {
    const guess = stage(template, 'guess');
    block(template, 'guess', 'guess-game').params.checks = 9;
    block(template, 'guess', 'guess-game').params.colour = 'red';
    block(template, 'guess', 'guess-game').chrome.accentColor = '#fff';
    block(template, 'guess', 'guess-note').component.text += ' {{unknown}}';
    block(template, 'guess', 'guess-note').slots.unused = { rule: 'Never used.' };
    guess.blocks.push({ id: 'guess-starters', kind: 'generated', control: 'bullets', answerKey: {} });
    guess.blocks.push({ id: 'guess-mystery', kind: 'generated', control: 'mystery' });
    guess.blocks.push({ id: 'guess-game', kind: 'static', component: { type: 'teacherNote' } });
    guess.blocks.push({ id: 'guess-empty-note', kind: 'static', component: { type: 'teacherNote', text: ' ' } });
    guess.blocks.push({ id: 'guess-quiz', kind: 'static', component: { type: 'oddOneOut', items: [] } });
  }).join('\n');
  assert.match(messages, /Блок guess-game, «Проверок»: не больше 4/);
  assert.match(messages, /нет параметра colour/);
  assert.match(messages, /не поддерживает оформление accentColor/);
  assert.match(messages, /поле \{\{unknown\}\} не описано ни в нём, ни в другом блоке этапа/);
  assert.match(messages, /Слот unused блока guess-note не используется/);
  assert.match(messages, /Блок guess-starters, ключ ответов: bullets не даёт ключ ответов\./);
  assert.match(messages, /неизвестный контрол mystery/);
  assert.match(messages, /Блок guess-game повторяется/);
  assert.match(messages, /Блок guess-empty-note: содержимое не подходит компоненту: TeacherNote requires text/);
  assert.match(messages, /Компонент oddOneOut не может быть статичным блоком \(guess-quiz\)/);
});

test('answer key problems name the setting that is wrong', () => {
  const broken = definition();
  block(broken, 'guess', 'guess-game').answerKey = { title: ' ', layout: 'grid', colour: 'red', partTitles: { answers: 'A' } };
  block(broken, 'recap', 'recap-quiz').answerKey = {};
  stage(broken, 'guess').blocks.push({ id: 'guess-game-answer-key', kind: 'static', component: { type: 'teacherNote', text: 'Taken.' } });
  block(broken, 'vocabulary', 'vocabulary-support').blocks.push({ id: 'vocabulary-game', kind: 'generated', control: 'guessGame', answerKey: {} });
  const problems = validateTemplate(broken, catalog).errors
    .filter(error => /ключ/.test(error.message))
    .map(({ block: id, answerKey, detail, message }) => [id, answerKey, detail ?? message]);
  assert.deepEqual(problems, [
    ['recap-quiz', null, 'meaningsQuiz не даёт ключ ответов'],
    ['guess-game', 'title', 'Заголовок: нужен непустой текст'],
    ['guess-game', 'layout', 'Расположение: нужно одно из: Колонками, Друг под другом'],
    ['guess-game', 'colour', 'colour: такой настройки у ключа нет'],
    ['guess-game', 'partTitles', 'заголовки частей задаются только у ключа из нескольких частей'],
    ['vocabulary-game', undefined, 'Задание vocabulary-game с ключом ответов нельзя ставить в ряд.'],
    ['guess-game', undefined, 'Id guess-game-answer-key занят: так называется ключ ответов блока guess-game.'],
  ]);
});

test('slot problems name the slot and say what is wrong under its field', () => {
  const broken = definition();
  const note = block(broken, 'guess', 'guess-note');
  note.component.text += ' {{checks}}';
  note.slots.success = { rule: '  ' };
  note.slots.checks = { rule: 'Clashes with the game.' };
  note.slots.unused = { rule: 'Never used.' };
  const problems = validateTemplate(broken, catalog).errors
    .filter(error => error.slot)
    .map(({ block: id, slot, detail }) => [id, slot, detail]);
  assert.deepEqual(problems, [
    ['guess-note', 'success', 'напишите, что должен вписать ИИ'],
    ['guess-note', 'unused', 'его нет в тексте блока'],
    ['guess-note', 'checks', 'это имя уже занято в этапе: guess-game'],
  ]);
});

test('compileTemplate throws all validation errors at once', () => {
  const broken = definition();
  broken.schemaVersion = 'lesson-template-v0';
  broken.stages[0].id = 'Intro';
  assert.throws(() => compileTemplate(broken, catalog), error => (
    error instanceof TemplateValidationError
      && error.statusCode === 400
      && error.errors.length === 2
  ));
});

test('the catalog rejects incomplete controls', () => {
  assert.throws(() => createControlCatalog([{ type: 'broken', build() {} }]), /нужен список fields/);
  assert.throws(() => createControlCatalog([CONTROLS[0], CONTROLS[0]]), /уже зарегистрирован/);
  assert.throws(
    () => createControlCatalog([{ ...CONTROLS[1], exports: undefined }]),
    /контрол с выходами должен реализовать exports/,
  );
  const withParams = params => () => createControlCatalog([{ ...CONTROLS[1], params }]);
  assert.throws(withParams({ count: { min: 2, max: 10, default: 3 } }), /у параметра count неизвестный тип/);
  assert.throws(withParams({ count: integer('', 2, 10, 3) }), /у параметра count нет подписи/);
  assert.throws(withParams({ count: integer('Слов', 2, 10, 12) }), /должен лежать между min и max/);
  assert.throws(
    withParams({ count: integer('Слов', 2, 10, 3, { atMost: 'distractors' }), distractors: flag('Ещё', false) }),
    /должен связывать два целых/,
  );
  assert.throws(() => createControlCatalog([{ ...CONTROLS[0], chrome: ['sparkle'] }]), /неизвестный ключ оформления sparkle/);
  assert.throws(() => createControlCatalog([{ ...CONTROLS[0], chrome: ['title'], editInBlock: 'yes' }]), /editInBlock — это true/);
  assert.throws(() => createControlCatalog([{ ...CONTROLS[0], chrome: [], editInBlock: true }]), /только у контрола с chrome/);
  assert.throws(() => createControlCatalog([{ ...CONTROLS[1], outputs: { vocabulary: 'wordCloud' } }]), /output vocabulary имеет неизвестный тип wordCloud/);
  assert.throws(() => createControlCatalog([{ ...CONTROLS[0], usesGrammar: 'yes' }]), /usesGrammar — это true/);
  for (const contextTypes of ['vocabulary', ['wordCloud']]) {
    assert.throws(() => createControlCatalog([{ ...CONTROLS[0], contextTypes }]), /contextTypes — список известных типов/);
  }
  const withParts = (control, answerKeyParts) => () => createControlCatalog([{ ...control, answerKeyParts }]);
  const keyed = CONTROLS.find(control => typeof control.answerKey === 'function');
  const answers = { label: 'Ответы', title: 'Answers' };
  const explanations = { label: 'Пояснения', title: 'Short explanations' };
  assert.throws(withParts(keyed, { answers }), /подпись и заголовок хотя бы двух частей/);
  assert.throws(withParts(keyed, { answers, explanations: { label: 'Пояснения' } }), /подпись и заголовок хотя бы двух частей/);
  assert.throws(withParts(keyed, { answers, explanations: 'Пояснения' }), /подпись и заголовок хотя бы двух частей/);
  assert.throws(withParts(CONTROLS.find(control => control.type === 'bullets'), { answers, explanations }), /только вместе с answerKey/);
  assert.doesNotThrow(withParts(keyed, { answers, explanations }));
  assert.throws(() => createControlCatalog([{ ...CONTROLS[0], group: 'misc' }]), /неизвестная группа misc/);
  assert.throws(() => createControlCatalog([{ ...CONTROLS[0], description: ' ' }]), /описание должно быть непустой строкой/);
});

test('a parameter may not exceed the one its atMost names', () => {
  const params = {
    ...CONTROLS[1].params,
    minWords: integer('Слов: от', 1, 10, 2, { atMost: 'maxWords' }),
    maxWords: integer('Слов: до', 1, 10, 4),
  };
  const catalog = createControlCatalog([{ ...CONTROLS[1], params }]);
  const template = {
    schemaVersion: 'lesson-template-v1',
    id: 'order',
    title: 'Order',
    inputs: { topic: { label: 'Тема' } },
    stages: [{
      id: 'words',
      title: 'Words',
      blocks: [{ id: 'word-list', kind: 'generated', control: 'wordList', params: { minWords: 5, maxWords: 3 } }],
    }],
  };
  assert.deepEqual(validateTemplate(template, catalog).errors, [{
    stage: 'words',
    block: 'word-list',
    param: 'minWords',
    detail: 'больше, чем «Слов: до»',
    message: 'Блок word-list: «Слов: от» больше, чем «Слов: до».',
  }]);
  template.stages[0].blocks[0].params.maxWords = 30;
  assert.deepEqual(validateTemplate(template, catalog).errors.map(({ message, detail }) => [message, detail]), [
    ['Блок word-list, «Слов: до»: не больше 10.', 'не больше 10'],
  ]);
});

test('a field the AI writes passes its text on to later stages when it exports it', () => {
  const passing = definition();
  block(passing, 'guess', 'guess-note').slots.success.export = 'successLine';
  stage(passing, 'recap').context['Success line'] = '$var.successLine';
  const plan = compileTemplate(passing, catalog);
  const state = runAll(plan, ANSWERS);
  assert.equal(state.variables.successLine, 'The student explains two answers.');
  assert.equal(state.requests.recap.messages[1].content, [
    'Target Vocabulary: ["hat","scarf","boots"]',
    'Success line: The student explains two answers.',
  ].join('\n'));

  // The stage that reads the field waits for the stage that writes it.
  const early = definition();
  block(early, 'vocabulary', 'vocabulary-list').exports = {};
  delete stage(early, 'recap').context;
  stage(early, 'recap').blocks = [{ id: 'recap-note', kind: 'static', component: { type: 'teacherNote', text: '{{recapNote}}' }, slots: { recapNote: { rule: 'A note.' } } }];
  block(early, 'guess', 'guess-note').slots.success.export = 'successLine';
  stage(early, 'intro').context = { 'Success line': '$var.successLine' };
  stage(early, 'intro').blocks.push({ id: 'intro-note', kind: 'static', component: { type: 'teacherNote', text: '{{introNote}}' }, slots: { introNote: { rule: 'A note.' } } });
  assert.deepEqual(compileTemplate(early, catalog).steps.map(step => step.key), ['recap', 'guess', 'intro', 'vocabulary']);
});

test('only a field the AI writes exports, under a free variable name read by other stages', () => {
  assert.match(
    errorsAfter(template => { block(template, 'guess', 'guess-note').slots.firstCheck.export = 'firstCheck'; }).join('\n'),
    /export слота firstCheck блока guess-note должен быть именем переменной рядом с rule/,
  );
  assert.match(
    errorsAfter(template => { block(template, 'guess', 'guess-note').slots.success.export = 'Success line'; }).join('\n'),
    /export слота success блока guess-note должен быть именем переменной/,
  );
  assert.match(
    errorsAfter(template => { block(template, 'guess', 'guess-note').slots.success.export = 'lessonWords'; }).join('\n'),
    /Переменную lessonWords отдают два блока: guess-note и vocabulary-list/,
  );
  assert.match(
    errorsAfter(template => {
      block(template, 'guess', 'guess-note').slots.success.export = 'successLine';
      stage(template, 'guess').context.Success = '$var.successLine';
    }).join('\n'),
    /context этапа guess не может ссылаться на переменную своего этапа successLine/,
  );
});

// Guess exports the success line; Closing, shown last, repeats it as written.
function withClosing({ ownField = false } = {}) {
  const template = definition();
  block(template, 'guess', 'guess-note').slots.success.export = 'successLine';
  template.stages.push({
    id: 'closing', title: 'Closing',
    context: { 'Success line': '$var.successLine' },
    blocks: [{
      id: 'closing-note', kind: 'static',
      component: { type: 'teacherNote', text: `Remember: {{successLine}}${ownField ? ' Tip: {{tip}}' : ''}` },
      ...(ownField ? { slots: { tip: { rule: 'One tip.' } } } : {}),
    }],
  });
  return template;
}

test('a static block puts a text variable of an earlier stage in its texts', () => {
  const plan = compileTemplate(withClosing(), catalog);
  // The model writes nothing in Closing, yet it waits for Guess.
  assert.deepEqual(plan.steps.map(step => [step.key, step.needsModel]), [
    ['guess', true], ['vocabulary', true], ['recap', true], ['closing', false],
  ]);
  assert.deepEqual(plan.createSkeleton().stages.at(-1).content, []);
  assert.throws(() => plan.request('closing', {}), /собирается без нейросети/);
  assert.throws(
    () => plan.apply('closing', { lesson: plan.createSkeleton(), variables: {} }, {}),
    /Переменная successLine ещё не готова для этапа closing/,
  );

  const state = runAll(plan, ANSWERS);
  assert.deepEqual(state.lesson.stages.at(-1).content, [
    { type: 'teacherNote', id: 'closing-note', text: 'Remember: The student explains two answers.' },
  ]);

  let example = { lesson: plan.createSkeleton(), variables: {} };
  for (const step of plan.steps) example = plan.applyExample(step.key, example, { random: () => 0 });
  assert.equal(example.lesson.stages.at(-1).content[0].text, 'Remember: One measurable sentence.');
});

test('a stage with its own fields shows the variable to the model as well', () => {
  const plan = compileTemplate(withClosing({ ownField: true }), catalog);
  assert.equal(plan.steps.at(-1).needsModel, true);
  const state = runAll(plan, { ...ANSWERS, closing: { tip: 'Speak slowly.' } });
  assert.equal(state.requests.closing.messages[1].content, 'Success line: The student explains two answers.');
  assert.deepEqual(state.requests.closing.schema.required, ['tip']);
  assert.equal(state.lesson.stages.at(-1).content[0].text, 'Remember: The student explains two answers. Tip: Speak slowly.');
});

test('recovery replays a stage the model writes nothing in', () => {
  // Shown second, Closing goes right after Guess: the answers of later stages follow it.
  const template = withClosing();
  template.stages.splice(1, 0, template.stages.pop());
  const plan = compileTemplate(template, catalog);
  assert.deepEqual(plan.steps.map(step => step.key), ['guess', 'closing', 'vocabulary', 'recap']);
  const steps = plan.steps.filter(step => step.needsModel);
  const output = steps.map(step => `=== ${step.name} ===\n${JSON.stringify(ANSWERS[step.key])}`).join('\n\n');
  const replay = { steps: plan.steps, start: lesson => ({ lesson, variables: {} }), apply: plan.apply };
  const recovered = recoverLessonGeneration(output, plan.createSkeleton(), replay);
  assert.equal(recovered.complete, true);
  assert.deepEqual(Object.keys(recovered.recoveredSections), ['guess', 'vocabulary', 'recap']);
});

test('a static block reads only a text variable its stage has in context, under a name of its own', () => {
  const errors = change => {
    const template = withClosing();
    change(template);
    return validateTemplate(template, catalog).errors.map(({ block: id, message }) => [id, message]);
  };
  assert.deepEqual(errors(template => { delete stage(template, 'closing').context; }), [
    ['closing-note', 'В блоке closing-note поле {{successLine}} не описано ни в нём, ни в другом блоке этапа, и в context этапа нет такой переменной.'],
  ]);
  assert.deepEqual(errors(template => {
    stage(template, 'closing').context.Words = '$var.lessonWords';
    block(template, 'closing', 'closing-note').component.text += ' {{lessonWords}}';
  }), [
    ['closing-note', 'В блок closing-note можно подставить только текстовую переменную, а lessonWords — словарь.'],
  ]);
  assert.deepEqual(errors(template => {
    const note = block(template, 'closing', 'closing-note');
    note.slots = { successLine: { rule: 'Clashes with the variable.' } };
  }), [
    ['closing-note', 'В блоке closing-note поле {{successLine}} неоднозначно: так называется и поле этапа, и переменная из context.'],
  ]);
  // A context line nobody feeds is reported once, on the line.
  assert.deepEqual(errors(template => { block(template, 'guess', 'guess-note').slots.success.export = undefined; }), [
    [undefined, 'context этапа closing ссылается на переменную successLine, которую никто не отдаёт.'],
  ]);
});
