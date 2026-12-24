'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../assets/components/task-cards-model.js');
const { renderTaskCards } = require('../assets/components/task-cards.js');
const { createDocument } = require('./helpers/lesson-dom.js');

const HELP = { vocabulary: ['alarm clock', 'puddle'], phrases: ['I woke up late'], sentenceStarters: ['On my way, I saw…'] };
const source = (count = 9, help = HELP) => ({ type: 'taskCards', id: 'cards', instruction: 'Choose a card and do the task.',
  items: Array.from({ length: count }, (_, i) => ({ id: `card-${i + 1}`, task: `Task number ${i + 1}.` })), ...(help ? { help } : {}) });
const cardsOf = node => node.querySelectorAll('.task-cards__card');
const openOf = node => cardsOf(node).flatMap((card, i) => (card.classList.contains('task-cards__card--open') ? [i + 1] : []));

test('the cards are numbered, closed at first, and Student Help stands under them', () => {
  const node = renderTaskCards(source(), {}, createDocument());
  assert.equal(node.querySelector('.task-cards__instruction').textContent, 'Choose a card and do the task.');
  assert.deepEqual(node.querySelectorAll('.task-cards__number').map(side => side.textContent), ['1', '2', '3', '4', '5', '6', '7', '8', '9']);
  assert.deepEqual(openOf(node), []);
  assert.equal(cardsOf(node)[6].getAttribute('aria-label'), 'Card 7');
  assert.deepEqual(node.querySelectorAll('.student-help__column-title').map(title => title.textContent),
    ['Useful vocab', 'Useful phrases', 'Sentence starters']);
  assert.deepEqual(node.querySelectorAll('.student-help__list').map(list => list.children.length), [2, 1, 1]);
  assert.equal(renderTaskCards(source(3, null), {}, createDocument()).querySelector('.student-help'), null);
});

test('neighbouring cards never share a colour, three or two in a row', () => {
  const colors = cardsOf(renderTaskCards(source(12), {}, createDocument())).map(card => card.style['--tc-color']);
  for (const columns of [2, 3]) colors.forEach((color, i) => {
    if ((i + 1) % columns) assert.notEqual(color, colors[i + 1]);
    assert.notEqual(color, colors[i + columns]);
  });
});

test('the draft turns cards on its own: each stays open until it is clicked again', () => {
  const node = renderTaskCards(source(), {}, createDocument());
  const cards = cardsOf(node);
  cards[6].click(); cards[1].click();
  assert.deepEqual(openOf(node), [2, 7]);
  assert.equal(cards[6].getAttribute('aria-expanded'), 'true');
  assert.equal(cards[6].getAttribute('aria-label'), 'Card 7: Task number 7.');
  cards[6].click();
  assert.deepEqual(openOf(node), [2]);
  assert.equal(cards[6].getAttribute('aria-label'), 'Card 7');
});

test('in class a click is sent, the shared state turns the card, and a reset closes all', () => {
  const sent = [];
  const presentation = model.normalizeTaskCards(source());
  const node = renderTaskCards({ type: 'taskCards', id: 'cards' }, { presentation, onAction: action => sent.push(action),
    exerciseState: { opened: { 'card-4': true } } }, createDocument());
  assert.deepEqual(openOf(node), [4]);
  cardsOf(node)[0].click(); cardsOf(node)[3].click();
  assert.deepEqual(sent, [
    { type: 'set-card-open', componentId: 'cards', itemId: 'card-1', open: true },
    { type: 'set-card-open', componentId: 'cards', itemId: 'card-4', open: false },
  ]);
  assert.deepEqual(openOf(node), [4], 'the page waits for the class state');
  node.updateState(sent.reduce((state, action) => model.apply(presentation, state, action), { opened: { 'card-4': true } }));
  assert.deepEqual(openOf(node), [1]);
  node.updateState();
  assert.deepEqual(openOf(node), []);
  node.setInteractive(false);
  cardsOf(node)[0].click();
  assert.equal(sent.length, 2);
  assert.equal(cardsOf(node)[0].getAttribute('aria-disabled'), 'true');
});

const field = (node, label) => node.querySelectorAll('label').find(item => item.textContent === label).children[0];
const type = (input, value) => { input.value = value; input.listeners.input[0](); };
const button = (node, name) => node.querySelector(`.task-cards__${name}`);
const submit = node => node.querySelector('.task-cards__form').listeners.submit[0]({ preventDefault() {} });

test('only a draft that can be saved has the form', () => {
  const onSave = () => assert.fail();
  assert.equal(button(renderTaskCards(source(), {}, createDocument()), 'edit'), null);
  assert.equal(button(renderTaskCards(source(), { presentation: model.normalizeTaskCards(source()), onSave }, createDocument()), 'edit'), null);
  assert.ok(button(renderTaskCards(source(), { onSave }, createDocument()), 'edit'));
});

test('the draft form edits the tasks and the help together, and keeps the text when saving fails', async () => {
  let offline = true;
  const saved = [], dirty = [];
  const node = renderTaskCards(source(3), { onDirtyChange: (value, id) => dirty.push([value, id]), onSave: async (changes, id) => {
    if (offline) throw new Error('offline');
    saved.push([id, changes]);
    return { type: 'taskCards', id, ...changes };
  } }, createDocument());
  cardsOf(node)[0].click();
  button(node, 'edit').click();
  assert.equal(cardsOf(node).length, 0);
  type(field(node, 'Карточка 2'), 'Describe\n the storm.');
  type(field(node, 'Useful phrases'), 'I woke up late\n\n I ran to school ');
  assert.deepEqual(dirty.at(-1), [true, 'cards']);
  await submit(node);
  assert.equal(button(node, 'form-error').textContent, 'offline');
  assert.equal(field(node, 'Карточка 2').value, 'Describe\n the storm.');
  offline = false;
  await submit(node);
  const { type: _type, id, ...before } = source(3);
  assert.deepEqual(saved, [[id, { ...before, items: before.items.map((item, i) => (i === 1 ? { ...item, task: 'Describe the storm.' } : item)),
    help: { ...HELP, phrases: ['I woke up late', 'I ran to school'] } }]]);
  assert.deepEqual(dirty.at(-1), [false, 'cards']);
  assert.deepEqual(openOf(node), [], 'the saved cards start closed');
  assert.equal(node.querySelectorAll('.task-cards__task')[1].textContent, 'Describe the storm.');
});

test('cards are added and removed within the limits, and cancel drops the changes', async () => {
  const saved = [];
  const node = renderTaskCards(source(4), { onSave: async (changes, id) => { saved.push(changes); return { type: 'taskCards', id, ...changes }; } }, createDocument());
  button(node, 'edit').click();
  button(node, 'form-remove').click();
  assert.ok(node.querySelectorAll('.task-cards__form-remove').every(item => item.disabled), 'three cards are the least');
  button(node, 'form-add').click();
  await submit(node);
  assert.match(button(node, 'form-error').textContent, /Карточка 4: нужен обычный текст/);
  assert.equal(saved.length, 0);
  type(field(node, 'Карточка 4'), 'Ask a question.');
  await submit(node);
  assert.deepEqual(saved[0].items.map(item => [item.id, item.task]), [['card-2', 'Task number 2.'], ['card-3', 'Task number 3.'],
    ['card-4', 'Task number 4.'], ['card-1', 'Ask a question.']]);
  button(node, 'edit').click();
  for (let count = 4; count < model.MAX_CARDS; count += 1) button(node, 'form-add').click();
  assert.equal(button(node, 'form-add').disabled, true);
  button(node, 'form-cancel').click();
  assert.equal(cardsOf(node).length, 4);
});

test('Student Help goes away when all its columns are empty, not when one is', async () => {
  const saved = [];
  const node = renderTaskCards(source(3), { onSave: async (changes, id) => { saved.push(changes); return { type: 'taskCards', id, ...changes }; } }, createDocument());
  button(node, 'edit').click();
  type(field(node, 'Useful vocab'), ''); type(field(node, 'Useful phrases'), ' \n');
  await submit(node);
  assert.match(button(node, 'form-error').textContent, /каждой колонке Student Help/);
  type(field(node, 'Sentence starters'), '');
  await submit(node);
  assert.equal('help' in saved[0], false);
  assert.equal(node.querySelector('.student-help'), null);
});
