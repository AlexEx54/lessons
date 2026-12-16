'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const landing = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const login = fs.readFileSync(path.join(__dirname, '../login.html'), 'utf8');

test('landing navigation takes guests to the platform overview and lesson showcase', () => {
  const header = landing.match(/<header\b[\s\S]*?<\/header>/)[0];
  const footer = landing.match(/<footer\b[\s\S]*?<\/footer>/)[0];
  const cta = landing.match(/<section class="final-cta"[\s\S]*?<\/section>/)[0];

  assert.match(landing, /<section [^>]*id="platform-inside"/);
  assert.match(landing, /<section [^>]*id="lesson-showcase"/);
  for (const nav of [header, footer]) {
    assert.match(nav, /<a href="#platform-inside">О платформе<\/a>/);
    assert.match(nav, /<a href="#lesson-showcase">Витрина уроков<\/a>/);
  }
  assert.match(cta, /<a class="final-cta__secondary" href="#lesson-showcase">\s*Посмотреть витрину уроков/);
});

test('both sign-in forms offer the support contacts from the landing footer', () => {
  const footer = landing.match(/<footer\b[\s\S]*?<\/footer>/)[0];
  const contacts = [...footer.matchAll(/href="((?:mailto:|https:\/\/t\.me\/)[^"]+)"/g)].map(match => match[1]);
  assert.equal(contacts.length, 2);
  for (const html of [landing, login]) {
    const form = html.match(/<form [^>]*(?:data-auth-form="login"|id="login-form")[\s\S]*?<\/form>/)[0];
    const help = form.match(/<details\b[\s\S]*?<\/details>/)[0];
    assert.match(help, /<summary>Забыли пароль\?<\/summary>/);
    for (const contact of contacts) assert.ok(help.includes(`href="${contact}"`));
    assert.doesNotMatch(form, /data-soon/);
  }
});
