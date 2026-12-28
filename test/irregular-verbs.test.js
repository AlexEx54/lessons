'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { TRIAL_DAYS, formatDays } = require('../assets/tariff.js');
const { SITE_URL } = require('../lib/public-pages.js');

const root = path.join(__dirname, '..');
const pathname = '/trenazhery/nepravilnye-glagoly';
const { document } = new JSDOM(fs.readFileSync(path.join(root, 'assets/trainers/irregular-verbs/index.html'), 'utf8')).window;

test('the page has one address, and all its files are in place', () => {
  const address = `${SITE_URL}${pathname}`;
  assert.equal(document.querySelector('link[rel="canonical"]').href, address);
  assert.equal(document.querySelector('meta[property="og:url"]').content, address);

  const files = [
    new URL(document.querySelector('meta[property="og:image"]').content).pathname,
    ...[...document.querySelectorAll('img')].map(image => image.getAttribute('src')),
    ...[...document.querySelectorAll('link[rel="icon"], link[rel="stylesheet"]')].map(link => link.getAttribute('href')),
  ];
  for (const file of files) assert.ok(fs.existsSync(path.join(root, file)), file);
});

test('links to the home page tell where the teacher came from', () => {
  const links = [...document.querySelectorAll('a')].map(link => new URL(link.getAttribute('href'), SITE_URL));
  const toHome = links.filter(link => link.pathname === '/');
  assert.equal(toHome.length, 5);
  for (const link of toHome) assert.equal(link.searchParams.get('from'), pathname);
});

test('the table lists a hundred different verbs with every form and a translation', () => {
  const groups = [...document.querySelectorAll('.verb-group')];
  assert.deepEqual(groups.map(group => group.querySelectorAll('tbody tr').length), [25, 25, 25, 25]);

  const rows = groups.flatMap(group => [...group.querySelectorAll('tbody tr')])
    .map(row => [...row.cells].map(cell => cell.textContent));
  assert.equal(new Set(rows.map(([base]) => base)).size, 100);
  for (const [base, past, participle, translation] of rows) {
    for (const form of [base, past, participle]) assert.match(form, /^[a-z]+( \/ [a-z]+)?$/, base);
    assert.match(translation, /^[а-яё]+(,? [а-яё-]+)*$/, base);
  }
});

test('the trial promised to tutors matches the tariff', () => {
  assert.match(document.querySelector('.trainer-lessons__note').textContent, new RegExp(`^${formatDays(TRIAL_DAYS)} полного доступа`));
});
