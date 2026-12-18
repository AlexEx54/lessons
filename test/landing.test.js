'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { runInContext } = require('node:vm');
const { JSDOM } = require('jsdom');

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

  const pricing = document.getElementById('pricing');
  assert.match(pricing.textContent, /14 дней полного доступа бесплатно — карта не нужна/);
  assert.match(pricing.textContent, /Что входит в полный доступ/);
  assert.doesNotMatch(pricing.textContent, /Базовый/);
  assert.equal(pricing.querySelectorAll('[data-soon]').length, 0);

  const cards = [...pricing.querySelectorAll('.pricing-card')];
  assert.equal(cards.length, 3);
  assert.match(cards[0].textContent, /1 месяц[\s\S]*690 ₽[\s\S]*690 ₽ раз в месяц/);
  assert.ok(cards[1].classList.contains('pricing-card--featured'));
  assert.match(cards[1].textContent, /Популярный[\s\S]*6 месяцев[\s\S]*620 ₽[\s\S]*3 720 ₽ за полгода[\s\S]*Экономия 420 ₽/);
  assert.match(cards[2].textContent, /1 год[\s\S]*550 ₽[\s\S]*6 600 ₽ за год[\s\S]*Экономия 1 680 ₽/);
  assert.match(pricing.querySelector('.pricing__footnote').textContent, /После 14 дней[\s\S]*бесплатном доступе/);

  cards[1].querySelector('.pricing-card__button').click();
  assert.equal(modal.open, true);
  assert.equal(document.getElementById('auth-register-panel').hidden, false);
  assert.equal(document.getElementById('auth-login-panel').hidden, true);
});
