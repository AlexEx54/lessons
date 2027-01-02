'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { runInContext } = require('node:vm');
const { JSDOM } = require('jsdom');
const { TARIFF_PLANS, TRIAL_DAYS, formatDays, formatRubles } = require('../assets/tariff.js');

const landing = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const login = fs.readFileSync(path.join(__dirname, '../login.html'), 'utf8');
const settings = fs.readFileSync(path.join(__dirname, '../settings.html'), 'utf8');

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

test('search engines and messengers get one address, a description and a preview picture', t => {
  const dom = new JSDOM(landing);
  t.after(() => dom.window.close());
  const { document } = dom.window;
  const meta = name => document.querySelector(`meta[property="${name}"], meta[name="${name}"]`).content;
  const siteUrl = 'https://www.easyclass-edu.ru/';

  assert.match(document.title, /уроки английского для репетиторов/);
  assert.match(meta('description'), /уроки английского/);
  assert.equal(document.querySelector('link[rel="canonical"]').href, siteUrl);
  assert.equal(meta('og:url'), siteUrl);

  // Messengers need an absolute address and do not all support WebP, so the picture is a JPEG.
  assert.ok(meta('og:image').startsWith(siteUrl));
  const picture = fs.readFileSync(path.join(__dirname, '..', new URL(meta('og:image')).pathname));
  assert.equal(picture.subarray(0, 3).toString('hex'), 'ffd8ff');

  // Google shows only a square icon next to the site; a PNG keeps its width and height in bytes 16–23.
  const icon = fs.readFileSync(path.join(__dirname, '..', document.querySelector('link[rel="icon"]').getAttribute('href')));
  assert.equal(icon.readUInt32BE(16), icon.readUInt32BE(20));
});

async function showcasePage(t, lessons) {
  const dom = new JSDOM(landing, { url: 'https://easyclass.test/', runScripts: 'outside-only' });
  const { window } = dom;
  t.after(() => window.close());
  const queries = {};
  // Reduced motion keeps the hero video off: jsdom cannot play it.
  window.matchMedia = query => (queries[query] ??= { matches: query.includes('reduced-motion'), addEventListener(_type, listener) { this.change = listener; } });
  window.fetch = async () => Response.json({ lessons });
  for (const script of window.document.scripts) {
    runInContext(fs.readFileSync(path.join(__dirname, '..', script.getAttribute('src')), 'utf8'), dom.getInternalVMContext());
  }
  await new Promise(setImmediate);
  return { document: window.document, phoneQuery: queries['(max-width: 700px)'] };
}

const showcaseLesson = number => ({
  id: `lesson-${number}`, title: `<b>Lesson ${number}</b>`, level: 'A2', age_label: '12–14 лет', duration: '50 мин', description: 'About', revision: 3, skills: ['Speaking', 'Watching'],
});

test('the showcase opens the lessons chosen by an admin without registration', async t => {
  const { document, phoneQuery } = await showcasePage(t, [1, 2, 3, 4].map(showcaseLesson));
  const pages = () => [...document.querySelectorAll('.lesson-showcase__page')].map(page => page.querySelectorAll('.showcase-card').length);
  assert.deepEqual(pages(), [3, 1]);
  const card = document.querySelector('.showcase-card');
  assert.equal(new URL(card.href).pathname, '/library/lesson-1');
  assert.equal(card.dataset.authOpen, undefined);
  assert.equal(card.querySelector('h3').textContent, '<b>Lesson 1</b>');
  assert.equal(new URL(card.querySelector('img').src).pathname, '/library/lesson-1/card.jpg');
  assert.equal(document.querySelectorAll('.lesson-showcase__dots button').length, 2);

  // A phone shows one lesson per page, so none of them is lost.
  phoneQuery.matches = true;
  phoneQuery.change();
  assert.deepEqual(pages(), [1, 1, 1, 1]);
});

test('without chosen lessons the landing has neither the showcase nor links to it', async t => {
  const { document } = await showcasePage(t, []);
  assert.equal(document.getElementById('lesson-showcase'), null);
  assert.equal(document.querySelectorAll('a[href="#lesson-showcase"]').length, 0);
});

function signInPage(t, html) {
  const dom = new JSDOM(html, { url: 'https://easyclass.test/?next=%2Fschedule', runScripts: 'outside-only' });
  const { window } = dom;
  t.after(() => window.close());
  const { document } = window;
  window.matchMedia = () => ({ matches: true, addEventListener() {} });
  const modal = document.querySelector('dialog');
  if (modal) modal.showModal = () => { modal.open = true; };
  const requests = [];
  window.fetch = (url, options) => new Promise((resolve, reject) => {
    requests.push({ url, body: JSON.parse(options.body), resolve, reject });
  });
  for (const script of document.scripts) {
    runInContext(fs.readFileSync(path.join(__dirname, '..', script.getAttribute('src')), 'utf8'), dom.getInternalVMContext());
  }
  document.querySelector('[data-auth-open="login"]')?.click();
  const view = document.querySelector('[data-login-view]');
  const email = view.querySelector('input[type=email]');
  const password = view.querySelector('input[type=password]');
  email.value = 'teacher@example.test';
  password.value = 'old password';
  view.querySelector('.auth-form__password-toggle').click();
  const open = () => view.querySelector('[data-forgot-password]').click();
  open();
  const form = document.activeElement.form;
  const submit = form.querySelector('[type=submit]');
  const alert = form.querySelector('[role=alert]');
  const reply = async (status, data) => {
    if (status) requests.at(-1).resolve(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }));
    else requests.at(-1).reject(new Error('Offline'));
    await new Promise(setImmediate);
  };
  return { document, view, email, password, form, open, requests, submit, alert, reply };
}

for (const [page, html] of [['landing', landing], ['login', login]]) {
  test(`${page}: the teacher can reach support or reset a password and return to sign-in`, async t => {
    const { document, view, email, password, form, requests, submit, alert, reply } = signInPage(t, html);
    const fields = form.elements;
    assert.equal(requests.length, 0);
    assert.equal(fields.email.value, email.value);
    assert.equal(password.value, '');
    assert.equal(password.type, 'password');
    assert.equal(view.querySelector('[aria-pressed]').getAttribute('aria-pressed'), 'false');
    const contacts = JSDOM.fragment(landing).querySelectorAll('footer a[href^="mailto:"], footer a[href^="https://t.me/"]');
    assert.equal(contacts.length, 2);
    for (const link of contacts) assert.equal(form.querySelector(`a[href="${link.href}"]`).closest('[hidden]'), null);

    submit.click();
    submit.click();
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].body, { email: email.value });
    await reply(202, { requestToken: 'first', resendAfter: 0 });
    assert.equal(document.activeElement, fields.code);
    fields.resend.click();
    await reply(429, { error: 'Подождите', retryAfter: 60 });
    assert.ok(fields.resend.disabled);
    assert.equal(submit.disabled, false);
    fields.code.value = '012-345';
    fields.code.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
    submit.click();
    assert.deepEqual(requests.at(-1).body, { requestToken: 'first', code: '012345' });
    await reply(400, { error: 'Проверьте код' });
    assert.equal(alert.textContent, 'Проверьте код');
    assert.equal(document.activeElement, fields.code);
    fields.code.value = '012346';
    submit.click();
    await reply(200, { resetToken: 'permission' });
    assert.equal(fields.code.value, '');
    assert.equal(document.activeElement, fields.newPassword);
    for (const invalid of ['short', 'x'.repeat(300)]) {
      fields.newPassword.value = fields.confirmation.value = invalid;
      submit.click();
      assert.equal(document.activeElement, fields.newPassword);
    }
    fields.newPassword.value = 'new password';
    submit.click();
    assert.equal(document.activeElement, fields.confirmation);
    fields.confirmation.value = fields.newPassword.value;
    fields.reveal.click();
    assert.equal(fields.newPassword.type, 'text');
    submit.click();
    assert.deepEqual(requests.at(-1).body, { resetToken: 'permission', newPassword: 'new password' });
    await reply(0);
    assert.match(alert.textContent, /войти с новым паролем/);
    assert.equal(view.hidden, true);
    submit.click();
    await reply(204);
    assert.equal(view.hidden, false);
    assert.match(view.textContent, /Пароль изменён/);
    assert.equal(document.activeElement, password);
    assert.equal(email.value, 'teacher@example.test');
    assert.equal(password.value, '');
    assert.equal(fields.newPassword.value + fields.confirmation.value, '');
    assert.equal(fields.newPassword.type, 'password');
    assert.deepEqual(requests.map(r => r.url.split('/').pop()), ['request', 'request', 'verify', 'verify', 'complete', 'complete']);
  });
}

test('resending changes the challenge, verification has its own cooldown and expired permission starts over', async t => {
  const { document, form, requests, submit, alert, reply } = signInPage(t, login);
  const { email, code, newPassword, confirmation, resend, changeEmail } = form.elements;
  submit.click();
  await reply(202, { requestToken: 'old', resendAfter: 0 });
  code.value = '000001';
  resend.click();
  await reply(202, { requestToken: 'new', resendAfter: 0 });
  assert.equal(code.value, '');
  code.value = '123456';
  submit.click();
  assert.equal(requests.at(-1).body.requestToken, 'new');
  await reply(429, { error: 'Подождите', retryAfter: 60 });
  assert.ok(submit.disabled);
  assert.equal(resend.disabled, false);
  changeEmail.click();
  assert.equal(code.value, '');
  email.value = 'different@example.test';
  submit.click();
  await reply(202, { requestToken: 'different', resendAfter: 60 });
  code.value = '123456';
  submit.click();
  await reply(200, { resetToken: 'permission' });
  newPassword.value = confirmation.value = 'example password';
  submit.click();
  await reply(410, {});
  assert.equal(newPassword.value + confirmation.value, '');
  assert.equal(document.activeElement, email);
  assert.match(alert.textContent, /новый код/);
});

test('returning to login or changing tabs discards secrets and ignores late replies', async t => {
  const { document, view, open, form, submit, reply, requests } = signInPage(t, landing);
  submit.click();
  const abandoned = requests[0];
  form.elements.back.click();
  assert.equal(view.hidden, false);
  open();
  submit.click();
  await reply(202, { requestToken: 'active', resendAfter: 60 });
  abandoned.resolve(Response.json({ requestToken: 'late', resendAfter: 0 }, { status: 202 }));
  await new Promise(setImmediate);
  form.elements.code.value = '123456';
  submit.click();
  assert.equal(requests.at(-1).body.requestToken, 'active');
  document.querySelector('[data-auth-tab="register"]').click();
  await reply(200, { resetToken: 'late' });
  document.querySelector('[data-auth-tab="login"]').click();
  assert.equal(form.hidden, true);
  assert.equal(form.elements.code.value, '');
  open();
  assert.equal(document.activeElement, form.elements.email);
});

test('closing the dialog clears a revealed password and discards a late save response', async t => {
  const { document, form, open, view, submit, reply } = signInPage(t, landing);
  submit.click();
  await reply(202, { requestToken: 'request', resendAfter: 45 });
  form.elements.code.value = '012345';
  submit.click();
  await reply(200, { resetToken: 'grant' });
  form.elements.newPassword.value = form.elements.confirmation.value = 'example password';
  form.elements.reveal.click();
  submit.click();
  document.querySelector('dialog').dispatchEvent(new document.defaultView.Event('close'));
  await reply(204);
  assert.doesNotMatch(view.textContent, /Пароль изменён/);
  assert.equal(form.elements.newPassword.value + form.elements.confirmation.value, '');
  open();
  assert.equal(document.activeElement, form.elements.email);
});

test('landing pricing shows 14-day trial, three periods with ruble savings, and opens registration', t => {
  const dom = new JSDOM(landing, { url: 'https://easyclass.test/', runScripts: 'outside-only' });
  const { window } = dom;
  t.after(() => window.close());
  const { document } = window;
  window.matchMedia = () => ({ matches: true, addEventListener() {} });
  const modal = document.querySelector('dialog');
  modal.showModal = () => { modal.open = true; };
  for (const script of document.scripts) {
    runInContext(fs.readFileSync(path.join(__dirname, '..', script.getAttribute('src')), 'utf8'), dom.getInternalVMContext());
  }

  const normalizeSpace = text => text.replace(/\s+/g, ' ').trim();
  const pricing = document.getElementById('pricing');
  assert.match(normalizeSpace(pricing.textContent), new RegExp(`${formatDays(TRIAL_DAYS)} полного доступа бесплатно — карта не нужна`));
  assert.match(pricing.textContent, /Что входит в полный доступ/);
  assert.doesNotMatch(pricing.textContent, /Базовый/);
  assert.equal(pricing.querySelectorAll('[data-soon]').length, 0);

  const settingsDom = new JSDOM(settings);
  t.after(() => settingsDom.window.close());
  const landingIncluded = [...pricing.querySelectorAll('.pricing__included-list li')].map(item => normalizeSpace(item.textContent));
  const settingsIncluded = [...settingsDom.window.document.querySelectorAll('.tariff-included__list li')].map(item => normalizeSpace(item.textContent));
  assert.deepEqual(landingIncluded, settingsIncluded);

  const cards = [...pricing.querySelectorAll('.pricing-card')];
  assert.equal(cards.length, TARIFF_PLANS.length);
  TARIFF_PLANS.forEach((plan, index) => {
    const card = cards[index];
    assert.equal(card.classList.contains('pricing-card--featured'), plan.featured);
    assert.equal(normalizeSpace(card.querySelector('.pricing-card__name').textContent), plan.title);
    assert.equal(
      normalizeSpace(card.querySelector('.pricing-card__price strong').textContent),
      normalizeSpace(formatRubles(plan.monthlyPrice)),
    );
    assert.equal(
      normalizeSpace(card.querySelector('.pricing-card__billing').textContent),
      normalizeSpace(`${formatRubles(plan.totalPrice)} ${plan.billingSuffix}`),
    );
    const badge = card.querySelector('.pricing-card__badge');
    assert.equal(badge ? normalizeSpace(badge.textContent) : null, plan.featured ? 'Популярный' : null);
    const savings = card.querySelector('.pricing-card__savings');
    assert.equal(
      savings ? normalizeSpace(savings.textContent) : null,
      plan.savings > 0 ? normalizeSpace(`Экономия ${formatRubles(plan.savings)}`) : null,
    );
  });

  assert.match(pricing.querySelector('.pricing__footnote').textContent, new RegExp(`После ${formatDays(TRIAL_DAYS)}[\\s\\S]*планировать новые занятия с учениками`));
  assert.doesNotMatch(pricing.textContent, /демо-урок/);

  cards[1].querySelector('.pricing-card__button').click();
  assert.equal(modal.open, true);
  assert.equal(document.getElementById('auth-register-panel').hidden, false);
  assert.equal(document.getElementById('auth-login-panel').hidden, true);
});

test('registration tells the server which page the teacher came from', async t => {
  const register = async url => {
    const dom = new JSDOM(landing, { url, runScripts: 'outside-only' });
    const { window } = dom;
    t.after(() => window.close());
    const { document } = window;
    window.matchMedia = () => ({ matches: true, addEventListener() {} });
    const modal = document.querySelector('dialog');
    modal.showModal = () => { modal.open = true; };
    let sent;
    window.fetch = async (_url, options) => {
      sent = JSON.parse(options.body);
      return Response.json({ error: 'stop' }, { status: 400 });
    };
    for (const script of document.scripts) {
      runInContext(fs.readFileSync(path.join(__dirname, '..', script.getAttribute('src')), 'utf8'), dom.getInternalVMContext());
    }
    document.querySelector('[data-auth-open="register"]').click();
    const form = document.querySelector('[data-auth-form="register"]');
    form.elements['register-name'].value = 'Анна';
    form.elements['register-email'].value = 'teacher@example.test';
    form.elements['register-password'].value = form.elements['register-password-confirm'].value = 'long-password-123';
    form.elements.terms.checked = form.elements.consent.checked = true;
    form.dispatchEvent(new window.Event('submit', { cancelable: true }));
    await new Promise(setImmediate);
    const yandex = new URL(document.querySelector('#auth-register-panel .yandex-auth__button').href);
    return { sent: sent.from, yandex: yandex.searchParams.get('from') };
  };

  assert.deepEqual(await register('https://easyclass.test/'), { sent: '/', yandex: '/' });
  assert.deepEqual(
    await register('https://easyclass.test/?auth=register&from=/games/numbers/'),
    { sent: '/games/numbers/', yandex: '/games/numbers/' },
  );
});
