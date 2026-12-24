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
