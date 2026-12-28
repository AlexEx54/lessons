'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { runInContext } = require('node:vm');
const { JSDOM } = require('jsdom');
const { TRIAL_DAYS, formatDays } = require('../assets/tariff.js');
const { SITE_URL } = require('../lib/public-pages.js');

const root = path.join(__dirname, '..');
const pathname = '/trenazhery/nepravilnye-glagoly';
const html = fs.readFileSync(path.join(root, 'assets/trainers/irregular-verbs/index.html'), 'utf8');
const { document } = new JSDOM(html).window;
// The form without its pronunciation: "read /red/" is "read".
const formOf = cell => cell.textContent.replace(/\/\S+\/$/, '').trim();

function openTrainer(t, search = '') {
  const dom = new JSDOM(html, { url: `${SITE_URL}${pathname}${search}`, runScripts: 'outside-only' });
  const { window } = dom;
  t.after(() => window.close());
  const { document: page } = window;
  const copied = [];
  window.matchMedia = () => ({ matches: true });
  window.Element.prototype.scrollIntoView = () => {};
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async text => { copied.push(text); } } });
  for (const script of page.querySelectorAll('script[src]')) {
    runInContext(fs.readFileSync(path.join(root, script.getAttribute('src')), 'utf8'), dom.getInternalVMContext());
  }
  const text = id => page.getElementById(id).textContent;
  const click = id => page.getElementById(id).click();
  const rowOf = base => [...page.querySelectorAll('.verb-group tbody tr')].find(row => formOf(row.cells[0]) === base);
  // Fills both fields and presses Enter; without arguments answers right.
  const answer = (past = formOf(rowOf(text('verb-base')).cells[1]), participle = formOf(rowOf(text('verb-base')).cells[2])) => {
    page.getElementById('verb-past').value = past;
    page.getElementById('verb-participle').value = participle;
    click('verb-submit');
  };
  return { page, window, copied, text, click, rowOf, answer };
}

test('the page has one address, and all its files are in place', () => {
  const address = `${SITE_URL}${pathname}`;
  assert.equal(document.querySelector('link[rel="canonical"]').href, address);
  assert.equal(document.querySelector('meta[property="og:url"]').content, address);

  const files = [
    new URL(document.querySelector('meta[property="og:image"]').content).pathname,
    ...[...document.querySelectorAll('img')].map(image => image.getAttribute('src')),
    ...[...document.querySelectorAll('link[rel="icon"], link[rel="stylesheet"]')].map(link => link.getAttribute('href')),
    ...[...document.querySelectorAll('script[src]')].map(script => script.getAttribute('src')),
  ];
  for (const file of files) assert.ok(fs.existsSync(path.join(root, file)), file);
});

test('links to the home page tell where the teacher came from', () => {
  const links = [...document.querySelectorAll('a[href^="/"]')].map(link => new URL(link.getAttribute('href'), SITE_URL));
  const toHome = links.filter(link => link.pathname === '/');
  assert.equal(toHome.length, 5);
  for (const link of toHome) assert.equal(link.searchParams.get('from'), pathname);
});

test('the table lists a hundred different verbs with every form and a translation', () => {
  const groups = [...document.querySelectorAll('.verb-group')];
  assert.deepEqual(groups.map(group => group.querySelectorAll('tbody tr').length), [25, 25, 25, 25]);

  const rows = groups.flatMap(group => [...group.querySelectorAll('tbody tr')])
    .map(row => [...row.cells].map(formOf));
  assert.equal(new Set(rows.map(([base]) => base)).size, 100);
  for (const [base, past, participle, translation] of rows) {
    for (const form of [base, past, participle]) assert.match(form, /^[a-z]+( \/ [a-z]+)?$/, base);
    assert.match(translation, /^[а-яё]+(,? [а-яё-]+)*$/, base);
  }
});

test('the trial promised to tutors matches the tariff', () => {
  assert.match(document.querySelector('.trainer-lessons__note').textContent, new RegExp(`^${formatDays(TRIAL_DAYS)} полного доступа`));
});

test('a mistake shows the right form, the verb comes back, and the result offers to repeat it', t => {
  const { page, text, click, rowOf, answer } = openTrainer(t, '?verbs=write,buy');
  assert.equal(text('verb-own-set'), 'Свой список: 2');
  assert.equal(text('verb-done'), '0 из 2');

  const missed = text('verb-base');
  const [, past, participle] = [...rowOf(missed).cells].map(cell => cell.textContent);
  answer(past, 'wrong');
  assert.equal(text('verb-past-fix'), '');
  assert.equal(text('verb-participle-fix'), participle);
  assert.equal(page.getElementById('verb-participle').closest('.verb-field').dataset.state, 'wrong');
  assert.equal(text('verb-wrong'), '1');

  click('verb-submit');
  assert.notEqual(text('verb-base'), missed);
  answer();
  click('verb-submit');
  assert.equal(text('verb-base'), missed);
  answer();
  click('verb-submit');

  assert.equal(page.getElementById('verb-form').hidden, true);
  assert.equal(text('verb-result-score'), '1 из 2');
  assert.equal(text('verb-missed-list'), `${missed} — ${past} — ${participle}`);
  assert.equal(page.querySelector('#verb-missed-list b').textContent, participle);

  click('verb-repeat');
  assert.equal(text('verb-base'), missed);
  assert.equal(text('verb-done'), '0 из 1');
  answer();
  click('verb-submit');
  assert.equal(page.getElementById('verb-repeat').hidden, true);
  assert.equal(page.getElementById('verb-praise').hidden, false);
});

test('a right answer shows the other variants and the pronunciation under the fields', t => {
  const wake = openTrainer(t, '?verbs=wake');
  wake.answer('waked', 'woken');
  assert.equal(wake.page.getElementById('verb-past').value, 'waked');
  assert.equal(wake.text('verb-past-fix'), 'woke / waked');
  assert.equal(wake.text('verb-participle-fix'), 'woken / waked');
  assert.equal(wake.text('verb-right'), '1');

  const read = openTrainer(t, '?verbs=read');
  assert.equal(read.text('verb-base'), 'read');
  assert.equal(read.text('verb-sound'), '/riːd/');
  read.answer('read', 'read');
  assert.equal(read.text('verb-past-fix'), 'read /red/');
  assert.equal(read.text('verb-right'), '1');

  const go = openTrainer(t, '?verbs=go');
  go.answer('Went', 'gone');
  assert.equal(go.text('verb-past-fix'), '');
});

test('an empty field or the Russian layout is not a mistake, and giving up is', t => {
  const { page, text, click, answer } = openTrainer(t);
  answer('went', '');
  assert.equal(page.activeElement.id, 'verb-participle');
  answer('цуте', 'gone');
  assert.equal(page.activeElement.id, 'verb-past');
  assert.equal(text('verb-note'), 'Включите английскую раскладку');
  assert.equal(text('verb-wrong'), '0');

  click('verb-give-up');
  assert.equal(text('verb-wrong'), '1');
});

test('verbs ticked in the table make a list to train and a link for the student', async t => {
  const { page, window, copied, text, click, rowOf } = openTrainer(t);
  const picked = page.getElementById('verb-picked');
  assert.equal(picked.hidden, true);
  rowOf('buy').cells[2].click();
  rowOf('bring').querySelector('input').click();
  assert.equal(picked.hidden, false);
  assert.equal(text('verb-picked-count'), 'Выбрано: 2');

  click('verb-picked-send');
  click('verb-send');
  await new Promise(setImmediate);
  assert.deepEqual(copied, [`${SITE_URL}${pathname}?verbs=bring,buy`, `${SITE_URL}${pathname}?verbs=25`]);
  assert.match(text('verb-send'), /Ссылка скопирована/);

  click('verb-picked-train');
  assert.equal(text('verb-done'), '0 из 2');
  assert.equal(window.location.search, '?verbs=bring,buy');
  click('verb-picked-clear');
  assert.equal(picked.hidden, true);
  assert.equal(text('verb-done'), '0 из 2');
});

test('a link opens its own list with the same verbs ticked', t => {
  const { page, text } = openTrainer(t, '?verbs=bring,buy');
  assert.equal(text('verb-done'), '0 из 2');
  assert.equal(text('verb-picked-names'), 'bring, buy');
  assert.equal(page.querySelectorAll('.verb-group input:checked').length, 2);
});
