'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { runInContext } = require('node:vm');
const { JSDOM } = require('jsdom');
const { PUBLIC_PAGES, SITE_URL } = require('../lib/public-pages.js');

const root = path.join(__dirname, '..');
const PAST_SIMPLE = '/trenazhery/past-simple';
const TO_BE = '/trenazhery/to-be';

function readPage(pathname) {
  const html = fs.readFileSync(path.join(root, PUBLIC_PAGES.get(pathname)), 'utf8');
  const { document } = new JSDOM(html).window;
  return { html, document, items: [...document.querySelectorAll('.sentence-set li')] };
}
// The sentence with its answer, without the bracket and the explanation.
const sentenceOf = item => item.textContent.replace(/ \(.*$/, '') + item.querySelector('i').nextSibling.textContent.trimEnd();

function openTrainer(t, search = '', pathname = PAST_SIMPLE) {
  const { html, items } = readPage(pathname);
  const dom = new JSDOM(html, { url: `${SITE_URL}${pathname}${search}`, runScripts: 'outside-only' });
  const { window } = dom;
  t.after(() => window.close());
  const { document: page } = window;
  const copied = [];
  window.matchMedia = () => ({ matches: true });
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async text => { copied.push(text); } } });
  for (const script of page.querySelectorAll('script[src]')) {
    runInContext(fs.readFileSync(path.join(root, script.getAttribute('src')), 'utf8'), dom.getInternalVMContext());
  }
  const text = id => page.getElementById(id).textContent;
  const click = id => page.getElementById(id).click();
  const current = () => items.find(item => {
    const [answer, bracket] = item.querySelectorAll('b, i');
    return (answer.previousSibling?.textContent || '') === text('sentence-before')
      && bracket.nextSibling.textContent.trimEnd() === text('sentence-after');
  });
  // Without an argument answers right.
  const answer = (value = current().querySelector('b').textContent) => {
    page.getElementById('sentence-answer').value = value;
    click('trainer-submit');
  };
  const pressed = () => page.querySelector('[data-sentence-set][aria-pressed="true"]').textContent;
  return { page, window, copied, text, click, current, answer, pressed };
}

for (const pathname of [PAST_SIMPLE, TO_BE]) {
  test(`${pathname} has four sets of ten sentences, each with an answer, a bracket and an explanation`, () => {
    const { document, items } = readPage(pathname);
    const lists = [...document.querySelectorAll('.sentence-set')];
    assert.deepEqual(lists.map(list => list.querySelectorAll('li').length), [10, 10, 10, 10]);
    assert.deepEqual(
      [...document.querySelectorAll('[data-sentence-set]')].map(button => [button.dataset.sentenceSet, button.textContent]),
      lists.map(list => [list.id, list.querySelector('summary').textContent]),
    );
    for (const item of items) {
      const [answer, bracket, why] = item.children;
      assert.deepEqual([answer.tagName, bracket.tagName, why.tagName, item.children.length], ['B', 'I', 'SMALL', 3], item.textContent);
      assert.match(bracket.textContent, /^\([A-Za-z ]+( \/ [a-z]+)?\)$/);
      assert.match(item.textContent, /^[“A-Z].*[.?!]”? \S/);
      assert.ok(why.textContent.trim());
    }
    assert.equal(new Set(items.map(item => item.textContent)).size, 40);
  });
}

test('a mistake shows the right answer with the reason, the sentence comes back, and the result offers to repeat it', t => {
  const { page, text, click, current, answer } = openTrainer(t, '?set=negative');
  assert.equal(text('trainer-done'), '0 из 10');
  assert.equal(page.getElementById('sentence-fix').hidden, true);

  const missed = current();
  const [right, , why] = missed.children;
  answer('didn’t went');
  assert.equal(page.getElementById('sentence-answer').dataset.state, 'wrong');
  assert.equal(page.getElementById('sentence-fix').hidden, false);
  assert.equal(text('sentence-right'), right.textContent);
  assert.equal(text('sentence-why'), why.textContent);
  assert.equal(text('trainer-note'), 'Это предложение скоро вернётся');
  click('trainer-submit');
  assert.equal(page.getElementById('sentence-fix').hidden, true);

  let cameBack = 0;
  while (!page.getElementById('trainer-form').hidden) {
    if (current() === missed) cameBack += 1;
    answer();
    click('trainer-submit');
  }
  assert.equal(cameBack, 1);
  assert.equal(text('trainer-result-score'), '9 из 10');
  assert.equal(page.querySelectorAll('#trainer-missed-list li').length, 1);
  assert.equal(page.querySelector('#trainer-missed-list b').textContent, right.textContent);
  assert.equal(text('trainer-missed-list'), sentenceOf(missed));

  click('trainer-repeat');
  assert.equal(text('trainer-done'), '0 из 1');
  assert.equal(current(), missed);
});

test('the full form, any apostrophe and any case are right, a lost apostrophe is not', t => {
  const { page, text, click, current, answer } = openTrainer(t, '?set=negative');
  const state = () => page.getElementById('sentence-answer').dataset.state;
  const full = () => current().querySelector('b').textContent.replace('n’t', ' not');
  const short = () => current().querySelector('b').textContent;

  for (const make of [full, () => ` ${full().toUpperCase()} `, () => short().replace('’', "'"), () => `${short()}.`]) {
    answer(make());
    assert.equal(state(), 'right');
    click('trainer-submit');
  }
  for (const make of [() => short().replace('’', ''), () => `${short()} ${short()}`]) {
    answer(make());
    assert.equal(state(), 'wrong');
    click('trainer-submit');
  }
  answer('вшвтэе пщ');
  assert.equal(text('trainer-note'), 'Включите английскую раскладку');
  assert.equal(text('trainer-wrong'), '2');
});

test('short forms of "be" are right only where people write them', t => {
  const { page, click, current, answer } = openTrainer(t, '', TO_BE);
  const state = () => page.getElementById('sentence-answer').dataset.state;
  // The first sentence that starts this way, answered with the given words.
  const check = (set, start, value) => {
    page.querySelector(`[data-sentence-set="${set}"]`).click();
    while (!current().textContent.startsWith(start)) { answer(); click('trainer-submit'); }
    answer(value);
    return state();
  };

  const right = [
    ['affirmative', 'I am', '’m'], ['affirmative', 'My sister', '’s'], ['affirmative', 'We are', "'re"],
    ['negative', 'I am not', '’m not'], ['negative', 'She', '’s not'], ['negative', 'We', '’re not'],
    ['questions', 'What', '’s your name'], ['mixed', '“Is Kate', '’s not'], ['mixed', '“Are you', 'am'],
  ];
  const wrong = [
    ['negative', 'I am not', 'amn’t'], ['negative', 'I am not', 'isn’t'], ['affirmative', 'My parents', '’re'],
    ['affirmative', 'I am', 's'], ['questions', 'Where are you', '’re you'], ['questions', 'Are you', '’re you'],
    ['mixed', '“Are you', '’m'], ['mixed', '“Are these', '’re'],
  ];
  for (const example of right) assert.equal(check(...example), 'right', example.join(' '));
  for (const example of wrong) assert.equal(check(...example), 'wrong', example.join(' '));
});

test('a set has its own link, and the result leads to the next set', async t => {
  const { page, window, copied, text, click, answer, pressed } = openTrainer(t);
  assert.equal(pressed(), 'Утверждения');
  page.querySelector('[data-sentence-set="questions"]').click();
  assert.equal(pressed(), 'Вопросы');
  assert.equal(window.location.search, '?set=questions');
  click('trainer-send');
  await new Promise(setImmediate);
  assert.deepEqual(copied, [`${SITE_URL}${PAST_SIMPLE}?set=questions&for=student`]);

  const finish = () => { while (!page.getElementById('trainer-form').hidden) { answer(); click('trainer-submit'); } };
  finish();
  assert.equal(page.getElementById('trainer-praise').hidden, false);
  assert.equal(page.getElementById('trainer-repeat').hidden, true);
  assert.equal(text('sentence-next-set'), 'Дальше: вперемешку');
  click('sentence-next-set');
  assert.equal(pressed(), 'Вперемешку');
  finish();
  assert.equal(text('sentence-next-set'), 'Начать заново');
  click('sentence-next-set');
  assert.equal(pressed(), 'Вперемешку');
  assert.equal(text('trainer-done'), '0 из 10');
});

test('the link for the student hides the answers and the words to tutors, also after a change of the set', t => {
  const shown = page => ['.sentence-sets', '.sentence-tutor', '.trainer-card', '.trainer-rules', '.trainer-lessons']
    .filter(selector => !page.querySelector(selector).closest('[hidden]'));
  const teacher = openTrainer(t, '?set=questions');
  assert.deepEqual(shown(teacher.page), ['.sentence-sets', '.sentence-tutor', '.trainer-card', '.trainer-rules', '.trainer-lessons']);

  const student = openTrainer(t, '?set=questions&for=student');
  assert.equal(student.pressed(), 'Вопросы');
  assert.deepEqual(shown(student.page), ['.trainer-card', '.trainer-rules', '.trainer-lessons']);
  student.page.querySelector('[data-sentence-set="negative"]').click();
  assert.equal(student.window.location.search, '?set=negative&for=student');
});

test('an unknown set in a link opens the first one', t => {
  assert.equal(openTrainer(t, '?set=future').pressed(), 'Утверждения');
});

test('the lists have blanks for a notebook and show the answers on request', t => {
  const { page } = openTrainer(t);
  const list = page.getElementById('negative');
  const button = list.querySelector('.sentence-set__answers');
  assert.match(list.querySelector('li').textContent, /^I _+didn’t watch \(not \/ watch\) TV last night\./);
  button.click();
  assert.equal(list.classList.contains('has-answers'), true);
  assert.equal(button.textContent, 'Скрыть ответы');
  assert.equal(page.getElementById('questions').classList.contains('has-answers'), false);
});
