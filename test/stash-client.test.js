'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const source = fs.readFileSync(path.join(__dirname, '../assets/stash.js'), 'utf8');

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const lesson = { id: 'lesson', title: 'Weather', scheduledAt: '2026-12-01T10:00:00Z' };
const card = fields => ({ id: 'card', text: 'rain', note: '', picture: null, createdAt: '2026-12-02T10:00:00Z', editable: true, lesson: null, ...fields });

function fixture(t, { role = 'teacher', cards = [], sessionId = 'lesson' } = {}) {
  const { window } = new JSDOM('<main></main>', { runScripts: 'outside-only' });
  t.after(() => window.close());
  const requests = [], notices = [], server = { cards, fail: null };
  window.fetch = async (url, { method, body } = {}) => {
    if (method !== 'GET') requests.push([method, url, body instanceof window.FormData ? Object.fromEntries(body) : body && JSON.parse(body)]);
    if (server.fail && method !== 'GET') return { ok: false, json: async () => ({ error: server.fail }) };
    return { ok: true, json: async () => method === 'GET' ? { cards: server.cards } : { card: { id: 'new' }, cards: [] } };
  };
  window.HTMLFormElement.prototype.requestSubmit ??= function submit() { this.dispatchEvent(new window.Event('submit', { cancelable: true })); };
  window.eval(source);
  const main = window.document.querySelector('main');
  const stash = window.Stash.create({ classId: 'class', role, sessionId, container: main, notify: message => notices.push(message) });
  const $ = selector => main.querySelector(selector);
  async function submit(text, note = '', form = $('.stash__form')) {
    [form.querySelectorAll('textarea')[0].value, form.querySelectorAll('textarea')[1].value] = [text, note];
    form.requestSubmit();
    await tick();
  }
  return { window, main, stash, requests, notices, server, $, submit, texts: selector => [...main.querySelectorAll(selector)].map(node => node.textContent) };
}

test('words and pictures of the board become cards, everything else stays there', t => {
  const { cardsFrom } = fixture(t).window.Stash;
  const plain = objects => JSON.parse(JSON.stringify(cardsFrom(objects)));
  const text = (value, y, kind = 'text') => ({ kind, text: value, x: 0, y });
  const image = (asset, y) => ({ kind: 'image', asset, x: 0, y });
  assert.deepEqual(plain([text('sun = солнце', 300), text('umbrella — зонт', 100, 'card'), text('well-known', 200, 'note')]),
    [{ text: 'umbrella', note: 'зонт' }, { text: 'well-known', note: '' }, { text: 'sun', note: 'солнце' }]);
  assert.deepEqual(plain([text('First\nsecond — line', 0)]), [{ text: 'First\nsecond — line', note: '' }]);
  assert.deepEqual(plain([image('a', 0), text('cat - кот', 50)]), [{ text: 'cat', note: 'кот', picture: 'a' }]);
  assert.deepEqual(plain([image('a', 0)]), [{ text: '', note: '', picture: 'a' }]);
  assert.deepEqual(plain([image('a', 0), image('b', 10), text('pets', 50)]),
    [{ text: 'pets', note: '' }, { text: '', note: '', picture: 'a' }, { text: '', note: '', picture: 'b' }]);
  assert.deepEqual(plain([{ kind: 'stroke', x: 0, y: 0 }, { kind: 'sticker', x: 0, y: 0 }, text('Food', 0, 'frame'), text(' ', 0, 'note')]), []);
});

test('the list goes by lessons, words are shown as text and only own cards can be changed', async t => {
  const f = fixture(t, { role: 'student', cards: [
    card({ id: 'own', text: '<img src=x>', studentName: 'Маша' }),
    card({ id: 'common', text: 'wind', note: 'ветер', editable: false, studentName: null, lesson }),
    card({ id: 'picture', text: '', picture: 'a.webp', lesson, studentName: 'Маша' }),
  ] });
  await f.stash.refresh();
  assert.deepEqual(f.texts('h4'), ['2 декабря', 'Weather1 декабря']);
  assert.deepEqual(f.texts('strong'), ['<img src=x>', 'wind']);
  assert.deepEqual(f.texts('small'), ['От учителя']);
  assert.equal(f.main.querySelectorAll('.stash__tools').length, 2);
  assert.equal(f.$('.stash__picture').getAttribute('href'), '/api/classes/class/stash/pictures/a.webp?role=student');
  const teacher = fixture(t, { cards: [card({ studentName: 'Маша' }), card({ id: 'two', studentName: null })] });
  await teacher.stash.refresh();
  assert.deepEqual(teacher.texts('small'), ['Маша']);
});

test('a typed card is saved with its lesson, a failure keeps the words in the form', async t => {
  const f = fixture(t);
  await f.stash.refresh();
  assert.match(f.$('.stash__status').textContent, /Здесь будут слова/);
  f.$('.stash__open').click();
  await f.submit('  ');
  assert.equal(f.$('.stash__error').textContent, 'Введите слово или фразу.');
  f.server.fail = 'Копилка заполнена.';
  await f.submit('rain — дождь');
  assert.equal(f.$('.stash__error').textContent, 'Копилка заполнена.');
  assert.equal(f.$('textarea').value, 'rain — дождь');
  f.server.fail = null;
  f.server.cards = [card({ note: 'дождь' })];
  await f.submit('rain — дождь');
  assert.deepEqual(f.requests.at(-1), ['POST', '/api/classes/class/stash?role=teacher', { cards: [{ text: 'rain', note: 'дождь' }], sessionId: 'lesson' }]);
  assert.equal(f.$('textarea').value, '');
  assert.deepEqual(f.texts('strong'), ['rain']);
});

test('a picture and its words are sent together, so a failed attempt leaves nothing to repeat', async t => {
  const f = fixture(t);
  await f.stash.refresh();
  f.$('.stash__open').click();
  const file = new f.window.File(['x'], 'зонт.png', { type: 'image/png' });
  Object.defineProperty(f.$('input[type=file]'), 'files', { value: [file] });
  f.server.fail = 'Нет связи.';
  await f.submit('umbrella — зонт');
  assert.equal(f.$('textarea').value, 'umbrella — зонт');
  f.server.fail = null;
  await f.submit('umbrella — зонт');
  assert.equal(f.requests.length, 2);
  for (const [method, url, { picture, ...words }] of f.requests) {
    assert.deepEqual([method, url, words, picture.name], ['POST', '/api/classes/class/stash/pictures?role=teacher&session=lesson', { text: 'umbrella', note: 'зонт' }, 'зонт.png']);
  }
});

test('news from others do not take away the card being edited', async t => {
  const f = fixture(t, { cards: [card()] });
  await f.stash.refresh();
  f.$('.stash__icon[title="Изменить"]').click();
  const form = f.$('.stash__card .stash__form');
  form.querySelector('textarea').value = 'raining';
  f.server.cards = [card({ id: 'other', text: 'wind' }), card()];
  await f.stash.refresh();
  assert.equal(f.$('.stash__card .stash__form'), form);
  await f.submit('raining', 'идёт дождь', form);
  assert.deepEqual(f.requests.at(-1), ['PATCH', '/api/classes/class/stash/card?role=teacher', { text: 'raining', note: 'идёт дождь' }]);
  assert.deepEqual(f.texts('strong'), ['wind', 'rain']);
});

test('objects of the board are saved at once and the answer is told', async t => {
  const f = fixture(t);
  await f.stash.saveObjects([{ kind: 'stroke', x: 0, y: 0 }]);
  assert.deepEqual([f.requests.length, f.notices.length], [0, 1]);
  await f.stash.saveObjects([{ kind: 'text', text: 'rain', x: 0, y: 0 }, { kind: 'text', text: 'wind', x: 0, y: 9 }]);
  assert.equal(f.requests[0][2].cards.length, 2);
  assert.equal(f.notices.at(-1), 'Добавлено в копилку: 2.');
  await f.stash.saveObjects([{ kind: 'text', text: 'rain', x: 0, y: 0 }, { kind: 'frame', text: '', x: 0, y: 0 }]);
  assert.equal(f.notices.at(-1), 'Добавлено в копилку.');
  for (const kind of ['stroke', 'sticker']) {
    await f.stash.saveObjects([{ kind: 'text', text: 'rain', x: 0, y: 0 }, { kind, x: 0, y: 5 }]);
    assert.equal(f.notices.at(-1), 'Добавлено в копилку. Рисунки и наклейки остались на доске.');
  }
  f.server.fail = 'Занятие не найдено.';
  await f.stash.saveObjects([{ kind: 'text', text: 'sun', x: 0, y: 0 }]);
  assert.equal(f.notices.at(-1), 'Занятие не найдено.');
});
