'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { TRIAL_DAYS, formatDays } = require('../assets/tariff.js');
const { PUBLIC_PAGES, SITE_URL } = require('../lib/public-pages.js');

const root = path.join(__dirname, '..');
const pages = [...PUBLIC_PAGES].filter(([pathname]) => pathname.startsWith('/trenazhery/'));

for (const [pathname, file] of pages) {
  const { document } = new JSDOM(fs.readFileSync(path.join(root, file), 'utf8')).window;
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
