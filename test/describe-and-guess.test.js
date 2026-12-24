'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { normalizeDescribeAndGuess, renderDescribeAndGuess } = require('../assets/components/describe-and-guess.js');
const { CONTROL_CATALOG } = require('../lib/template-controls/index.js');
const { createDocument } = require('./helpers/lesson-dom.js');

function component(overrides = {}) {
  return {
    type: 'describeAndGuess',
    id: 'target-vocabulary-describe-and-guess',
    title: ' Extra Task · Describe and Guess ',
    instruction: ' Take turns and describe the word. ',
    items: [{ id: 'word-one', text: ' level up ' }],
    howToPlay: {
      title: ' How to Play ',
      steps: [' Choose a word. ', ' Describe it. '],
      tip: ' Use examples. ',
    },
    ...overrides,
  };
}

test('normalizes editable Describe and Guess copy, words, and rules', () => {
  assert.deepEqual(normalizeDescribeAndGuess(component()), {
    type: 'describeAndGuess',
    id: 'target-vocabulary-describe-and-guess',
    title: 'Extra Task · Describe and Guess',
    instruction: 'Take turns and describe the word.',
    items: [{ id: 'word-one', text: 'level up' }],
    howToPlay: {
      title: 'How to Play',
      steps: ['Choose a word.', 'Describe it.'],
      tip: 'Use examples.',
    },
  });
});

test('accepts up to twelve words and eight editable rule steps', () => {
  const items = Array.from({ length: 12 }, (_, index) => ({ id: `word-${index + 1}`, text: `Word ${index + 1}` }));
  const steps = Array.from({ length: 8 }, (_, index) => `Step ${index + 1}`);
  const normalized = normalizeDescribeAndGuess(component({ items, howToPlay: { title: 'How', steps, tip: 'Tip' } }));
  assert.equal(normalized.items.length, 12);
  assert.equal(normalized.howToPlay.steps.length, 8);
});

test('rejects invalid Describe and Guess data', () => {
  assert.throws(() => normalizeDescribeAndGuess(component({ type: 'other' })), /type.*kebab-case/);
  assert.throws(() => normalizeDescribeAndGuess(component({ items: [] })), /between 1 and 12/);
  assert.throws(() => normalizeDescribeAndGuess(component({ extra: true })), /unsupported fields/);
  assert.throws(() => normalizeDescribeAndGuess(component({ items: [
    { id: 'same-word', text: 'One' }, { id: 'same-word', text: 'Two' },
  ] })), /unique kebab-case/);
  assert.throws(() => normalizeDescribeAndGuess(component({ title: '**Title**' })), /HTML or Markdown/);
  assert.throws(() => normalizeDescribeAndGuess(component({ howToPlay: { title: 'How', steps: [], tip: 'Tip' } })), /between 1 and 8/);
  assert.throws(() => normalizeDescribeAndGuess(component({ howToPlay: { title: 'How', steps: ['Step'], tip: '<b>Tip</b>' } })), /HTML or Markdown/);
});

test('component exposes strike interaction and a reserved student visibility control', () => {
  const script = fs.readFileSync(path.join(__dirname, '..', 'assets', 'components', 'describe-and-guess.js'), 'utf8');
  const styles = fs.readFileSync(path.join(__dirname, '..', 'assets', 'components', 'describe-and-guess.css'), 'utf8');
  assert.match(script, /describe-and-guess__word--crossed/);
  assert.match(script, /aria-pressed/);
  assert.match(script, /studentVisibilityControl/);
  assert.match(styles, /text-decoration:\s*line-through/);
  assert.match(script, /howToPlay:\s*normalized\.howToPlay/);
});

// The component rendered with the minimal DOM and opened in its editor.
function openEditor(options) {
  const document = createDocument();
  const section = renderDescribeAndGuess(component(), options, document);
  section.querySelector('.describe-and-guess__edit').click();
  const input = (label, value) => {
    const field = section.querySelectorAll('INPUT').find(node => node.getAttribute('aria-label') === label);
    field.value = value;
    field.listeners.input.forEach(listener => listener({}));
  };
  const save = async () => {
    section.querySelector('.describe-and-guess__save').click();
    await new Promise(resolve => setImmediate(resolve));
  };
  const cancel = () => section.querySelectorAll('BUTTON').find(node => node.textContent === 'Отмена').click();
  return { section, input, save, cancel };
}

test('the editor changes words and rules', async () => {
  const saved = [];
  const { input, save } = openEditor({ onSave: async changes => { saved.push(changes); } });
  input('Слово 1', 'hang out');
  input('Правило 2', 'Mime it.');
  await save();
  assert.deepEqual(saved, [{
    title: 'Extra Task · Describe and Guess',
    instruction: 'Take turns and describe the word.',
    items: [{ id: 'word-one', text: 'hang out' }],
    howToPlay: { title: 'How to Play', steps: ['Choose a word.', 'Mime it.'], tip: 'Use examples.' },
  }]);
});

test('the component tells when its editor opens and closes', async () => {
  const calls = [];
  const options = { onEditingChange: editing => calls.push(editing), onSave: async () => {} };
  openEditor(options).cancel();
  assert.deepEqual(calls.splice(0), [true, false]);

  const { input, save } = openEditor(options);
  input('Правило 1', '');
  await save();
  assert.deepEqual(calls, [true], 'an editor with an empty step stays open');
  input('Правило 1', 'Pick a card.');
  await save();
  assert.deepEqual(calls, [true, false]);
});

test('with editGenerated off the editor leaves the words to the AI and does not send them', async () => {
  const saved = [];
  const dirty = [];
  const { section, input, save } = openEditor({
    editGenerated: false,
    onDirtyChange: value => dirty.push(value),
    onSave: async changes => { saved.push(changes); return { ...component(), ...changes }; },
  });
  assert.match(section.querySelector('.describe-and-guess__editor-note').textContent, /ИИ подберёт/);
  assert.equal(section.querySelectorAll('INPUT').some(node => node.getAttribute('aria-label') === 'Слово 1'), false);

  input('Правило 1', 'Pick a card.');
  assert.equal(dirty.at(-1), true);
  await save();
  assert.equal(dirty.at(-1), false);
  assert.deepEqual(saved, [{
    title: 'Extra Task · Describe and Guess',
    instruction: 'Take turns and describe the word.',
    howToPlay: { title: 'How to Play', steps: ['Pick a card.', 'Describe it.'], tip: 'Use examples.' },
  }]);
  // What `editInBlock` promises the template editor: the chrome of the control, no more.
  assert.deepEqual(Object.keys(saved[0]), CONTROL_CATALOG.get('describeAndGuess').chrome);
  assert.deepEqual(section.querySelectorAll('.describe-and-guess__word').map(node => node.textContent), ['level up']);
  assert.equal(section.querySelector('.describe-and-guess__steps').children[0].textContent, 'Pick a card.');
});
