'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const Rules = require('../assets/stash-rules.js');
const sources = ['rules', 'kit', 'api', 'form', 'saving', 'review', 'overview', 'list'].map(name => `stash-${name}`).concat('stash')
  .map(name => fs.readFileSync(path.join(__dirname, `../assets/${name}.js`), 'utf8'));

const tick = () => new Promise(resolve => setTimeout(resolve, 5));
const today = new Intl.DateTimeFormat('sv').format(new Date());
// Days of this year: the list names the year of any other.
const year = new Date().getFullYear();
const lesson = { id: 'lesson', title: 'Weather', scheduledAt: `${year}-12-01T10:00:00Z` };
const card = fields => ({ id: 'card', text: 'rain', note: '', picture: null, createdAt: `${year}-12-02T10:00:00Z`, editable: true, lesson: null,
  repeats: true, progress: { step: 0, dueOn: today }, mistakes: 0, ...fields });
const learner = { name: null, learning: 1, learned: 0, lastReview: null };

function fixture(t, { role = 'teacher', isGroup = false, cards = [], sessionId = 'lesson', locked = true, learners = [learner] } = {}) {
  const { window } = new JSDOM('<main></main>', { runScripts: 'outside-only' });
  t.after(() => window.close());
  const requests = [], notices = [];
  const server = { cards, locked, fail: null, deleted: [], result: { added: 1, completed: 0, known: 0 } };
  window.fetch = async (url, { method, body } = {}) => {
    if (method !== 'GET') requests.push([method, url, body instanceof window.FormData ? Object.fromEntries(body) : body && JSON.parse(body)]);
    if (server.deleted.some(id => url.includes(`/${id}/`))) return { ok: false, status: 404, json: async () => ({ error: 'Карточка не найдена.' }) };
    if (server.fail && method !== 'GET') return { ok: false, json: async () => ({ error: server.fail }) };
    return { ok: true, json: async () => method === 'GET'
      ? structuredClone({ isGroup, locked: server.locked, canAdd: role === 'teacher' || !server.locked, cards: server.cards, ...(role === 'teacher' ? { learners } : {}) })
      : server.result };
  };
  window.HTMLFormElement.prototype.requestSubmit ??= function submit() { this.dispatchEvent(new window.Event('submit', { cancelable: true })); };
  // jsdom does not open dialogs.
  window.HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  window.HTMLDialogElement.prototype.close = function close() { this.open = false; this.dispatchEvent(new window.Event('close')); };
  window.matchMedia = () => ({ matches: false });
  const questions = [];
  window.confirm = question => { questions.push(question); return !server.stay; };
  sources.forEach(source => window.eval(source));
  const main = window.document.querySelector('main');
  const stash = window.Stash.create({ classId: 'class', role, sessionId, container: main, notify: message => notices.push(message) });
  const $ = selector => main.querySelector(selector);
  async function submit(text, note = '', form = $('.stash__form')) {
    [form.querySelectorAll('textarea')[0].value, form.querySelectorAll('textarea')[1].value] = [text, note];
    form.requestSubmit();
    await tick();
  }
  const texts = (selector, root = main) => [...root.querySelectorAll(selector)].map(node => node.textContent);
  return { window, main, stash, requests, notices, questions, server, $, submit, texts, dialog: () => window.document.querySelector('dialog') };
}

test('words and pictures of the board become cards, everything else stays there', t => {
  const { cardsFrom } = fixture(t).window.StashSaving;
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
  const f = fixture(t, { role: 'student', isGroup: true, locked: false, cards: [
    card({ id: 'own', text: '<img src=x>', studentName: 'Маша' }),
    card({ id: 'common', text: 'wind', note: 'ветер', editable: false, studentName: null, lesson, progress: { step: 2, dueOn: today } }),
    card({ id: 'picture', text: '', picture: 'a.webp', lesson, studentName: 'Маша' }),
    card({ id: 'learned', text: 'sun', note: 'солнце', lesson, studentName: null, progress: { step: 6, dueOn: null } }),
  ] });
  await f.stash.refresh();
  assert.deepEqual(f.texts('summary'), ['2 декабря1 слово', 'Weather1 декабря · 2 слова', 'Выучено1 слово']);
  // The latest group is open, a search opens every one with a match.
  assert.deepEqual([...f.main.querySelectorAll('details')].map(node => node.open), [true, false, false]);
  assert.deepEqual(f.texts('.stash__words strong'), ['<img src=x>', 'wind', 'sun']);
  assert.deepEqual(f.texts('small'), ['От учителя', 'От учителя']);
  assert.equal(f.main.querySelectorAll('.stash__tools').length, 3);
  assert.equal(f.main.querySelectorAll('.stash__step-done').length, 2);
  assert.equal(f.$('.stash__picture').getAttribute('href'), '/api/classes/class/stash/pictures/a.webp?role=student');
  f.$('.stash__search').value = 'ВЕТ';
  f.$('.stash__search').dispatchEvent(new f.window.Event('input'));
  assert.deepEqual([f.texts('.stash__words strong'), f.$('details').open], [['wind'], true]);
  f.$('.stash__search').value = 'снег';
  f.$('.stash__search').dispatchEvent(new f.window.Event('input'));
  assert.match(f.$('.stash__list').textContent, /Такого слова в копилке нет/);
  const teacher = fixture(t, { isGroup: true, cards: [card({ studentName: 'Маша' }), card({ id: 'two', studentName: null })], learners: [{ ...learner, name: 'Маша' }] });
  await teacher.stash.refresh();
  assert.deepEqual(teacher.texts('.stash__card small'), ['Маша']);
  // A group is known to be one before it has any students.
  const empty = fixture(t, { isGroup: true, locked: false, learners: [] });
  await empty.stash.refresh();
  assert.equal(empty.$('.stash__lock').textContent, 'Ученики тоже добавляют слова');
});

test('a locked stash is only read by a student, the teacher opens it with the lock', async t => {
  const f = fixture(t, { role: 'student', cards: [card({ editable: false })] });
  assert.equal(f.stash.canAdd(), false);
  await f.stash.refresh();
  assert.deepEqual([f.$('.stash__adding').hidden, f.stash.canAdd(), f.main.querySelectorAll('.stash__tools').length, f.$('.stash__choose')], [true, false, 0, null]);
  f.server.locked = false;
  await f.stash.refresh();
  assert.deepEqual([f.$('.stash__adding').hidden, f.stash.canAdd()], [false, true]);

  const teacher = fixture(t);
  assert.equal(teacher.stash.canAdd(), true);
  await teacher.stash.refresh();
  assert.equal(teacher.$('.stash__lock').textContent, 'Добавляете только вы');
  teacher.server.locked = false;
  teacher.$('.stash__lock').click();
  await tick();
  assert.deepEqual(teacher.requests, [['PATCH', '/api/classes/class/stash?role=teacher', { locked: false }]]);
  assert.equal(teacher.$('.stash__lock').textContent, 'Ученик тоже добавляет слова');
});

test('a typed card is saved with its lesson, a failure keeps the words in the form', async t => {
  const f = fixture(t);
  await f.stash.refresh();
  assert.match(f.$('.stash__status').textContent, /Здесь будут слова/);
  f.$('.stash__open').click();
  await f.submit('  ');
  assert.equal(f.$('.stash__answer').textContent, 'Введите слово или фразу.');
  f.server.fail = 'Копилка заполнена.';
  await f.submit('rain — дождь');
  assert.equal(f.$('.stash__answer').textContent, 'Копилка заполнена.');
  assert.equal(f.$('textarea').value, 'rain — дождь');
  f.server.fail = null;
  f.server.cards = [card({ note: 'дождь' })];
  await f.submit('rain — дождь');
  assert.deepEqual(f.requests.at(-1), ['POST', '/api/classes/class/stash?role=teacher', { cards: [{ text: 'rain', note: 'дождь' }], sessionId: 'lesson' }]);
  assert.equal(f.$('textarea').value, '');
  assert.deepEqual(f.texts('.stash__words strong'), ['rain']);
  f.server.result = { added: 0, completed: 0, known: 1 };
  await f.submit('rain');
  assert.deepEqual([f.$('.stash__answer').textContent, f.$('textarea').value], ['Это уже есть в копилке.', 'rain']);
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
  assert.deepEqual(f.texts('.stash__words strong'), ['wind', 'rain']);
});

test('a search or another card does not take away what is being typed', async t => {
  const f = fixture(t, { cards: [card({ note: 'дождь' }), card({ id: 'two', text: 'wind', note: 'ветер' })] });
  await f.stash.refresh();
  f.$('.stash__icon[title="Изменить"]').click();
  f.$('.stash__card textarea').value = 'raining';
  const search = f.$('.stash__search');
  const find = value => { search.focus(); search.value = value; search.dispatchEvent(new f.window.Event('input')); };
  find('wind');
  assert.equal(f.$('.stash__card textarea'), null);
  find('');
  assert.equal(f.$('.stash__card textarea').value, 'raining');
  f.server.cards = [f.server.cards[0], { ...f.server.cards[1], repeats: false }];
  f.$('[title="Не повторять"]').focus();
  f.$('[title="Не повторять"]').click();
  await tick();
  assert.deepEqual([f.$('.stash__card textarea')?.value, f.texts('.stash__state')], ['raining', ['не повторяется']]);
});

test('objects of the board are saved at once and the answer is told', async t => {
  const f = fixture(t);
  await f.stash.saveObjects([{ kind: 'stroke', x: 0, y: 0 }]);
  assert.deepEqual([f.requests.length, f.notices.length], [0, 1]);
  const text = (value, y = 0) => ({ kind: 'text', text: value, x: 0, y });
  const told = async (result, objects = [text('rain'), text('wind', 9)]) => {
    f.server.result = { added: 0, completed: 0, known: 0, ...result };
    await f.stash.saveObjects(objects);
    return f.notices.at(-1);
  };
  assert.equal(await told({ added: 2 }), 'Добавлено в копилку: 2.');
  assert.equal(f.requests[0][2].cards.length, 2);
  assert.equal(await told({ added: 1 }, [text('rain'), { kind: 'frame', text: '', x: 0, y: 0 }]), 'Добавлено в копилку.');
  for (const kind of ['stroke', 'sticker']) {
    assert.equal(await told({ added: 1 }, [text('rain'), { kind, x: 0, y: 5 }]), 'Добавлено в копилку. Рисунки и наклейки остались на доске.');
  }
  assert.equal(await told({ added: 2, known: 4 }), 'Добавлено 2, уже были 4.');
  assert.equal(await told({ completed: 1, known: 1 }), 'Дополнено 1, одно уже было.');
  assert.equal(await told({ known: 6 }), 'Нового нет: все 6 уже в копилке.');
  f.server.fail = 'Занятие не найдено.';
  assert.equal(await told({}), 'Занятие не найдено.');
});

test('a text of several lines is saved the way the teacher chooses', async t => {
  const f = fixture(t, { cards: [card({ text: 'Crew', note: 'экипаж' }), card({ id: 'whole', text: 'whole' })] });
  await f.stash.refresh();
  const list = [{ kind: 'text', text: 'crew - экипаж\n\nwhole - целый\nsupplies - припасы', x: 0, y: 0 }];
  let saving = f.stash.saveObjects(list);
  const ways = () => [...f.dialog().querySelectorAll('.stash-choice__way')];
  assert.deepEqual(ways().map(way => way.querySelector('b').textContent), ['3 карточки', 'Одна карточка']);
  // The new word goes first, the known ones are marked.
  assert.deepEqual(f.texts('strong', ways()[0]), ['supplies', 'crew', 'whole']);
  assert.deepEqual(f.texts('em', ways()[0]), ['уже есть', 'добавим перевод']);
  f.dialog().close();
  await saving;
  assert.deepEqual([f.requests.length, f.notices.length, f.dialog()], [0, 0, null]);

  saving = f.stash.saveObjects(list);
  ways()[0].click();
  await saving;
  assert.deepEqual(f.requests[0][2].cards, [{ text: 'crew', note: 'экипаж' }, { text: 'whole', note: 'целый' }, { text: 'supplies', note: 'припасы' }]);
  saving = f.stash.saveObjects(list);
  ways()[1].click();
  await saving;
  assert.deepEqual(f.requests[1][2].cards, [{ text: list[0].text, note: '' }]);

  // The same question for a list pasted into the form; closing the window keeps the list there.
  f.$('.stash__open').click();
  await f.submit('a - b\nc - d');
  f.dialog().close();
  await tick();
  assert.equal(f.$('textarea').value, 'a - b\nc - d');
  assert.equal(f.requests.length, 2);
  // A picture with a list: the lines on their own and the picture apart from them.
  saving = f.stash.saveObjects([...list, { kind: 'image', asset: 'a.webp', x: 0, y: 9 }]);
  assert.equal(ways()[0].querySelector('b').textContent, '4 карточки');
  f.dialog().close();
  await saving;
  // One line on the board and one around it: nothing to ask.
  await f.stash.saveObjects([{ kind: 'text', text: '\nrain\n', x: 0, y: 0 }]);
  assert.equal(f.requests.length, 3);
  assert.equal(f.dialog(), null);
});

test('the teacher sees what is forgotten, completes the cards and turns the repetition off', async t => {
  const f = fixture(t, { cards: [
    card({ id: 'hard', text: 'crew', note: 'экипаж', mistakes: 3 }),
    card({ id: 'bare', text: 'whole' }),
    card({ id: 'picture', text: '', note: '', picture: 'a.webp' }),
    card({ id: 'off', text: 'rule', note: 'to-inf', repeats: false }),
    card({ id: 'text', text: 'one\ntwo' }),
  ], learners: [{ name: null, learning: 24, learned: 6, lastReview: { day: today, words: 8, forgotten: 2 } }] });
  await f.stash.refresh();
  assert.equal(f.$('.stash__learners').textContent, 'учит 24 · выучено 6повторение сегодня: 8 слов, 2 ошибки');
  const [missing, hard] = f.main.querySelectorAll('.stash__part');
  assert.deepEqual([f.texts('strong', hard), f.texts('em', hard)], [['crew'], ['3 ошибки']]);
  assert.deepEqual(f.texts('.stash__state'), ['сегодня', 'без перевода', 'без слова', 'не повторяется']);
  const [word, picture] = missing.querySelectorAll('form');
  picture.querySelector('input').value = 'umbrella';
  word.querySelector('input').value = 'целый';
  // What is typed survives the news from others.
  await f.stash.refresh();
  word.requestSubmit();
  await tick();
  assert.deepEqual(f.requests.at(-1), ['PATCH', '/api/classes/class/stash/bare?role=teacher', { text: 'whole', note: 'целый' }]);
  picture.requestSubmit();
  await tick();
  assert.deepEqual(f.requests.at(-1).at(-1), { text: 'umbrella', note: '' });
  f.$('[title="Не повторять"]').click();
  await tick();
  assert.deepEqual(f.requests.at(-1), ['PATCH', '/api/classes/class/stash/hard?role=teacher', { repeats: false }]);
});

test('many cards are deleted at once', async t => {
  const f = fixture(t, { cards: [card({ id: 'a', text: '6' }), card({ id: 'b', text: '7' }), card({ id: 'c', text: 'rain', lesson })] });
  await f.stash.refresh();
  f.$('.stash__choose').click();
  assert.equal(f.main.querySelectorAll('.stash__tools').length, 0);
  f.$('.stash__all input').click();
  assert.equal(f.$('.stash__chosen span').textContent, 'Выбрано: 2');
  // A card deleted by somebody else is no longer chosen.
  f.server.cards = f.server.cards.slice(1);
  await f.stash.refresh();
  assert.equal(f.$('.stash__chosen span').textContent, 'Выбрано: 1');
  f.$('.stash__remove').click();
  await tick();
  assert.deepEqual(f.requests, [['DELETE', '/api/classes/class/stash?role=teacher', { ids: ['b'] }]]);
  assert.equal(f.$('.stash__chosen').hidden, true);
});

test('the focus stays on its control when the list is drawn again', async t => {
  const f = fixture(t, { cards: [card({ id: 'a', note: 'дождь' }), card({ id: 'b', text: 'wind', note: 'ветер', lesson })] });
  await f.stash.refresh();
  const focused = () => f.window.document.activeElement;
  const press = async node => { node.focus(); node.click(); await tick(); };
  await press(f.$('[title="Не повторять"]'));
  assert.equal(focused().title, 'Не повторять');
  await press(f.$('[title="Изменить"]'));
  await press(f.$('.stash__card .stash__cancel'));
  assert.equal(focused().title, 'Изменить');
  await press(focused());
  await f.submit('raining', '', f.$('.stash__card .stash__form'));
  assert.equal(focused().title, 'Изменить');
  f.$('.stash__choose').click();
  await press(f.$('.stash__card input'));
  assert.deepEqual([focused().getAttribute('aria-label'), focused().checked], ['Выбрать «rain»', true]);
  await press(f.$('.stash__all input'));
  assert.deepEqual([focused().getAttribute('aria-label'), focused().checked], ['Выбрать все: 2 декабря', false]);
  f.$('.stash__search').focus();
  await f.stash.refresh();
  assert.equal(focused(), f.$('.stash__search'));
});

const vocabulary = () => ['rain дождь', 'wind ветер', 'sun солнце', 'snow снег'].map((pair, index) => {
  const [text, note] = pair.split(' ');
  return card({ id: text, text, note, progress: { step: index ? 5 : 0, dueOn: index < 2 ? today : '2099-01-01' } });
});

test('a word is asked when its day comes and there are three others to choose from', t => {
  const { window } = fixture(t);
  const due = cards => window.StashReview.due(cards).map(({ id }) => id);
  const cards = vocabulary();
  assert.deepEqual(due(cards), ['rain', 'wind']);
  assert.deepEqual(due(cards.slice(0, 3)), []);
  // The same word twice or the same translation is not another choice.
  assert.deepEqual(due([...cards.slice(0, 3), card({ id: 'again', text: 'Rain', note: 'ливень', progress: cards[3].progress })]), []);
  assert.deepEqual(due([...cards.slice(0, 3), card({ id: 'shower', text: 'shower', note: 'Дождь', progress: cards[3].progress })]), ['wind']);
  for (const fields of [{ repeats: false }, { note: '' }, { text: 'rain\nwind' }, { progress: { step: 6, dueOn: null } }]) {
    assert.deepEqual(due([{ ...cards[0], ...fields }, ...cards.slice(1), card({ id: 'more', text: 'fog', progress: cards[3].progress })]), ['wind']);
  }
});

test('a review asks the due words, repeats the mistakes and keeps the answers', async t => {
  const f = fixture(t, { role: 'student', cards: vocabulary() });
  await f.stash.refresh();
  assert.equal(f.$('.stash__review').textContent, 'Повторить слова2');
  f.$('.stash__review').click();
  const dialog = f.dialog();
  const option = text => [...dialog.querySelectorAll('.stash-review__options button')].find(button => button.textContent === text);
  const next = () => dialog.querySelector('.stash-review__result button').click();
  assert.equal(dialog.querySelector('.stash-review__question').textContent, 'дождь');
  assert.deepEqual(f.texts('.stash-review__options button', dialog).sort(), ['rain', 'snow', 'sun', 'wind']);
  // Without a connection the answer waits for the next one.
  f.server.fail = 'Нет связи.';
  option('sun').click();
  assert.match(dialog.querySelector('.stash-review__result').textContent, /Правильно: rainСпросим ещё раз в конце/);
  await tick();
  f.server.fail = null;
  f.requests.length = 0;
  next();
  option('wind').click();
  assert.match(dialog.querySelector('.stash-review__result').textContent, /Выучено!/);
  await tick();
  assert.deepEqual(f.requests.map(([, url, body]) => [url, body]), [
    ['/api/classes/class/stash/rain/answer?role=student', { remembered: false, day: today }],
    ['/api/classes/class/stash/wind/answer?role=student', { remembered: true, day: today }]]);
  next();
  option('rain').click();
  assert.match(dialog.querySelector('.stash-review__result').textContent, /Верно!Вернётся завтра/);
  next();
  await tick();
  assert.equal(f.requests.length, 2, 'the repeated question is not another answer');
  assert.equal(dialog.querySelector('h2').textContent, 'На сегодня всё');
  assert.match(dialog.textContent, /Повторили 2 слова, одно вернётся уже завтра\./);
  assert.deepEqual(f.texts('li', dialog), ['rainзавтра', 'windвыучено']);
  dialog.querySelector('.stash-review__next:not([hidden])').click();
  await tick();
  assert.equal(f.dialog(), null);
});

test('a forgotten word comes back the next day however many new ones wait', t => {
  const { window } = fixture(t);
  const day = count => Rules.addDays(today, count);
  const cards = Array.from({ length: 40 }, (_, index) => card({ id: `new${index}`, text: `new${index}`, note: `новое ${index}`,
    progress: { step: 0, dueOn: day(-30), isNew: true } }));
  cards.push(card({ id: 'forgotten', text: 'rain', note: 'дождь', progress: Rules.nextProgress({ step: 3 }, false, day(-1)) }),
    card({ id: 'late', text: 'wind', note: 'ветер', progress: { step: 2, dueOn: day(-3) } }));
  assert.deepEqual([...window.StashReview.due(cards)].slice(0, 3).map(({ id }) => id), ['late', 'forgotten', 'new0']);
});

test('a card deleted during the review does not hold the other answers', async t => {
  const cards = vocabulary().map(item => ({ ...item, progress: { step: 1, dueOn: today } }));
  const f = fixture(t, { role: 'student', cards });
  await f.stash.refresh();
  f.$('.stash__review').click();
  f.server.deleted = ['rain'];
  const dialog = f.dialog();
  for (const { text } of cards) {
    [...dialog.querySelectorAll('.stash-review__options button')].find(button => button.textContent === text).click();
    dialog.querySelector('.stash-review__result button').click();
  }
  await tick();
  assert.deepEqual(f.requests.map(([, url]) => url.match(/stash\/(\w+)\/answer/)[1]), ['rain', 'wind', 'sun', 'snow']);
  assert.equal(dialog.querySelector('.stash-review__problem').textContent, '');
});

test('answers that were not saved are not dropped without asking', async t => {
  const f = fixture(t, { role: 'student', cards: vocabulary() });
  await f.stash.refresh();
  f.$('.stash__review').click();
  const answered = f.dialog(), close = () => answered.querySelector('[title="Закончить"]').click();
  f.server.fail = 'Нет связи.';
  answered.querySelector('.stash-review__options button').click();
  await tick();
  f.server.stay = true;
  close();
  await tick();
  assert.deepEqual([f.questions.length, answered.open], [1, true]);
  assert.match(f.questions[0], /Нет связи\.\s+Закрыть без последних ответов\?/);
  // The connection is back: the answer goes and there is nothing to ask. Esc works like the button.
  f.server.fail = null;
  f.requests.length = 0;
  const esc = new f.window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
  answered.dispatchEvent(esc);
  await tick();
  assert.deepEqual([esc.defaultPrevented, f.requests.length, f.questions.length, f.dialog()], [true, 1, 1, null]);
});

test('a new word waits for the next day of the student\'s own calendar', async t => {
  const f = fixture(t, { role: 'student', cards: [] });
  const moment = new Date(2026, 11, 30, 0, 30);
  f.server.cards = [card({ progress: null, createdAt: moment.toISOString() }), card({ id: 'known', progress: { step: 2, dueOn: today } })];
  const { cards } = await f.window.StashApi.connect({ classId: 'class', role: 'student' }).load();
  assert.deepEqual(cards.map(({ progress }) => ({ ...progress })), [{ step: 0, dueOn: '2026-12-31', isNew: true }, { step: 2, dueOn: today }]);
});

test('the news of others reach a student at once and the teacher together', async t => {
  const read = async options => {
    const f = fixture(t, options), waiting = [];
    let loads = 0;
    const { fetch } = f.window;
    f.window.fetch = (...args) => { loads++; return fetch(...args); };
    f.window.setTimeout = run => waiting.push(run);
    for (let index = 0; index < 3; index++) f.stash.receiveNews();
    const atOnce = loads;
    waiting.forEach(run => run());
    await tick();
    return [atOnce, loads];
  };
  assert.deepEqual(await read({ role: 'teacher' }), [0, 1]);
  assert.deepEqual(await read({ role: 'student' }), [3, 3]);
});

test('the steps grow while the word is remembered', () => {
  let progress = Rules.firstProgress('2026-12-31');
  assert.deepEqual(progress, { step: 0, dueOn: '2027-01-01', isNew: true });
  const days = [];
  while (progress.dueOn) {
    const next = Rules.nextProgress(progress, true, progress.dueOn);
    if (next.dueOn) days.push(Rules.daysBetween(progress.dueOn, next.dueOn));
    progress = next;
  }
  assert.deepEqual([days, progress.step], [[3, 7, 14, 30, 60], 6]);
  assert.deepEqual(Rules.nextProgress({ step: 4 }, false, '2026-12-31'), { step: 0, dueOn: '2027-01-01' });
});

test('the teacher goes from the panel of a lesson to the page of the stash', async t => {
  const link = async options => {
    const { stash, $ } = fixture(t, options);
    await stash.refresh();
    return $('.stash__whole')?.getAttribute('href');
  };
  assert.equal(await link(), '/classes/class/stash');
  assert.equal(await link({ sessionId: null }), undefined);
  assert.equal(await link({ role: 'student' }), undefined);
});

test('the stash waits for its words, a failure ends the wait with a message', async t => {
  const waits = f => f.$('.stash').classList.contains('stash--loading');
  const f = fixture(t), failed = fixture(t);
  assert.equal(waits(f), true);
  await f.stash.refresh();
  assert.equal(waits(f), false);
  failed.window.fetch = async () => ({ ok: false, json: async () => ({ error: 'Копилка недоступна.' }) });
  await failed.stash.refresh();
  assert.deepEqual([waits(failed), failed.$('.stash__status').textContent], [false, 'Копилка недоступна.']);
});
