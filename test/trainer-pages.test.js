'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { TRIAL_DAYS, formatDays } = require('../assets/tariff.js');
const { PUBLIC_PAGES, SITE_URL } = require('../lib/public-pages.js');

const root = path.join(__dirname, '..');
const SECTION = '/trenazhery';
const pages = [...PUBLIC_PAGES.keys()].filter(pathname => pathname.startsWith(SECTION));
const trainers = pages.filter(pathname => pathname !== SECTION);
const readPage = pathname => new JSDOM(fs.readFileSync(path.join(root, PUBLIC_PAGES.get(pathname)), 'utf8')).window.document;

for (const pathname of pages) {
  const document = readPage(pathname);
  const all = selector => [...document.querySelectorAll(selector)];

  test(`${pathname} has one address, and all its files are in place`, () => {
    const address = `${SITE_URL}${pathname}`;
    assert.equal(document.querySelector('link[rel="canonical"]').href, address);
    assert.equal(document.querySelector('meta[property="og:url"]').content, address);

    const files = [
      new URL(document.querySelector('meta[property="og:image"]').content).pathname,
      ...all('img, script[src]').map(element => element.getAttribute('src')),
      ...all('link[rel="icon"], link[rel="stylesheet"]').map(link => link.getAttribute('href')),
    ];
    for (const name of files) assert.ok(fs.existsSync(path.join(root, name)), name);
  });

  test(`${pathname} links to public pages and tells the home page where the teacher came from`, () => {
    const links = all('a[href^="/"]').map(link => new URL(link.getAttribute('href'), SITE_URL));
    for (const link of links) assert.ok(PUBLIC_PAGES.has(link.pathname), link.pathname);
    const toHome = links.filter(link => link.pathname === '/');
    assert.ok(toHome.length >= 5);
    for (const link of toHome) assert.equal(link.searchParams.get('from'), pathname);
  });

  test(`${pathname} promises tutors the trial of the tariff`, () => {
    assert.match(document.querySelector('.trainer-lessons__note').textContent, new RegExp(`^${formatDays(TRIAL_DAYS)} полного доступа`));
  });
}

test('the section and the home page lead to every trainer, and every trainer leads back to the section', () => {
  for (const pathname of trainers) {
    assert.ok(readPage(SECTION).querySelector(`.topic__start[href="${pathname}"]`), pathname);
    assert.ok(readPage('/').querySelector(`footer a[href="${pathname}"]`), pathname);
    assert.ok(readPage(pathname).querySelector(`a[href="${SECTION}"]`), pathname);
  }
  assert.ok(readPage('/').querySelector(`#landing-nav a[href="${SECTION}"]`));
});

test('the sets on the section page exist in the trainers', () => {
  const links = [...readPage(SECTION).querySelectorAll('.topic__sets a')].map(link => new URL(link.getAttribute('href'), SITE_URL));
  assert.ok(links.length);
  for (const { pathname, searchParams } of links) {
    const [[name, value]] = searchParams;
    const button = { set: 'data-sentence-set', verbs: 'data-verb-set' }[name];
    assert.ok(readPage(pathname).querySelector(`[${button}="${value}"]`), `${pathname}?${searchParams}`);
  }
});
