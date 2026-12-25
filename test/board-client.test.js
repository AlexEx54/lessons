'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture, blank, tick, words, snapshot } = require('./helpers/board.js');

test('loads on first open, restores the task, keeps the selected sheet only within the tab', async t => {
  const f = fixture(t);
  const lesson = f.document.getElementById('lesson-content');
  const answer = f.document.createElement('input');
  lesson.append(answer);
  answer.value = 'went';
  answer.focus();
  answer.setSelectionRange(1, 3);
  f.window.scrollY = 350;
  assert.equal(f.requests.length, 0);
  await f.open();
  assert.deepEqual(f.requests, ['/api/sessions/session/board?role=teacher']);
  assert.ok(lesson.hidden && f.el('prev').disabled && f.el('next').disabled);
  f.click('add');
  const pageId = f.sent[0].changes[0].pageId;
  f.tool('text');
  f.type('second');
  f.board.close();
  assert.equal(lesson.hidden, false);
  assert.equal(f.document.activeElement, answer);
  assert.deepEqual([answer.value, answer.selectionStart, answer.selectionEnd, f.window.scrollY], ['went', 1, 3, 350]);
  assert.equal(f.mayLeave(), false);
  f.ack();
  assert.equal(f.sent[1].changes[0].pageId, pageId);
  f.ack();
  assert.equal(f.mayLeave(), true);
  await f.open();
  assert.equal(f.requests.length, 1);
  assert.equal(f.label().textContent, 'second');
  f.click('prev');
  assert.equal(f.label(), null);
  f.click('next');
  assert.equal(f.label().textContent, 'second');
  const fresh = fixture(t);
  fresh.reply({ revision: 2, pages: [...blank.pages, { id: pageId, objects: [f.sent[1].changes[0].object] }] });
  await fresh.open();
  assert.equal(fresh.label(), null);
  assert.equal(fresh.el('next').disabled, false);
});

test('the same relative click on a wide and a narrow sheet saves the same board coordinates', async t => {
  const f = fixture(t);
  await f.open();
  for (const [width, height] of [[1500, 900], [400, 240]]) {
    f.frame(width, height);
    f.el('sheet').dispatchEvent(new f.window.MouseEvent('dblclick', {
      clientX: 30 + width * 0.75, clientY: 100 + height * 0.25, bubbles: true,
    }));
    f.type('hello');
    f.el('editor').blur();
    f.ack();
  }
  const [wide, narrow] = f.sent.map(batch => batch.changes[0].object);
  assert.deepEqual([wide.x, wide.y], [narrow.x, narrow.y]);
});

test('one outstanding edit, latest text after a pause, no partial IME input, remove only saved content', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  await f.open();
  f.write('   ');
  f.tool('text');
  f.type('g', true);
  t.mock.timers.runAll();
  assert.equal(f.sent.length, 0);
  f.type('go');
  assert.equal(f.sent.length, 0);
  t.mock.timers.runAll();
  const original = f.sent[0];
  assert.equal(words(original)[0], 'go');
  f.type('went');
  t.mock.timers.runAll();
  f.type('went\n去', true);
  t.mock.timers.runAll();
  f.type('went\n去了');
  f.el('editor').blur();
  f.board.receive({ type: 'board-saved', id: 'unrelated', revision: 14 });
  assert.equal(f.sent.length, 1);
  f.ack();
  assert.equal(f.sent[1].changes.length, 1);
  assert.equal(words(f.sent[1])[0], 'went\n去了');
  assert.equal(f.sent[1].changes[0].objectId, original.changes[0].object.id);
  f.ack();
  f.edit();
  f.type('');
  f.el('editor').blur();
  assert.equal(f.label(), null);
  assert.deepEqual(f.sent[2].changes, [{ kind: 'remove', pageId: 'first', objectId: original.changes[0].object.id }]);
  f.write('temporary');
  f.edit();
  f.type(' ');
  f.el('editor').blur();
  f.ack();
  assert.equal(f.sent.length, 3);
  assert.equal(f.mayLeave(), true);
});

test('plain text stays inert, web links open separately, even a link-only label can be edited', async t => {
  const f = fixture(t);
  await f.open();
  f.write('<img src=x> javascript:alert(1)\nhttps://example.org/a?b=1, www.example.org.');
  const label = f.label();
  assert.equal(label.querySelector('img'), null);
  assert.deepEqual([...label.querySelectorAll('a')].map(a => a.href), ['https://example.org/a?b=1', 'https://www.example.org/']);
  const a = label.querySelector('a');
  assert.equal(a.target, '_blank');
  assert.match(a.rel, /noopener/);
  a.addEventListener('click', event => event.preventDefault());
  a.click();
  assert.ok(f.el('editor').hidden);
  f.select();
  f.click('edit');
  f.type('https://example.org');
  f.el('editor').blur();
  f.click('edit');
  assert.equal(f.el('editor').value, 'https://example.org');
});

test('queued edits split at the socket byte budget without splitting Unicode or reordering sheets', async t => {
  const f = fixture(t);
  await f.open();
  f.write('first');
  f.click('add');
  const texts = ['🟢'.repeat(1000), '🔵'.repeat(1000), 'слово'.repeat(200)];
  for (const value of texts) f.write(value);
  for (let i = 0; i < f.sent.length; i++) {
    const message = f.sent[i];
    assert.ok(Buffer.byteLength(JSON.stringify(message)) <= 8192);
    f.ack(message);
  }
  const [add, ...changes] = f.sent.slice(1).flatMap(message => message.changes);
  assert.equal(add.kind, 'add-page');
  assert.ok(changes.every(change => change.pageId === add.pageId));
  assert.deepEqual(changes.map(change => change.object.text), texts);
  assert.equal(f.mayLeave(), true);
});

for (const committed of [false, true]) test('disconnect ' + (committed ? 'after commit, before ACK' : 'before commit') + ' retains subsequent typing', async t => {
  const f = fixture(t);
  await f.open();
  f.write('one');
  const first = f.sent[0].changes[0].object;
  f.edit();
  f.type('two');
  f.board.disconnect();
  assert.equal(f.toolButton('text').disabled, true);
  assert.equal(f.mayLeave(), false);
  f.click('toggle');
  if (committed) f.reply(snapshot(first));
  f.board.connect();
  await tick();
  assert.equal(f.sent.length, 2);
  assert.deepEqual(words(f.sent[1]), ['two']);
  f.ack();
  await f.open();
  assert.equal(f.label().textContent, 'two');
  assert.equal(f.mayLeave(), true);
});

test('a batch of another author goes under the unsaved changes, undo takes back only the own ones', async t => {
  const f = fixture(t);
  await f.open();
  const texts = () => [...f.el('sheet').querySelectorAll('.board-label')].map(label => label.textContent);
  const theirs = fields => ({ kind: 'set', pageId: 'first', objectId: 'theirs', fields });
  f.write('one');
  f.write('two');
  f.others({ kind: 'put', pageId: 'first', object: { id: 'theirs', kind: 'text', x: 5, y: 5, z: 99, text: 'theirs' } });
  assert.deepEqual(texts().sort(), ['one', 'theirs', 'two']);
  f.ack();
  assert.deepEqual(words(f.sent[1]), ['two']);
  // Both sides change the same words: the batch that reaches the server later wins.
  f.edit();
  f.type('mine');
  f.others(theirs({ text: 'theirs too' }), { ...theirs({ text: 'lost' }), objectId: f.sent[0].changes[0].object.id });
  f.el('editor').blur();
  f.ack();
  f.ack();
  assert.deepEqual(texts().sort(), ['mine', 'theirs too', 'two']);
  assert.deepEqual([f.sent.length, f.mayLeave()], [3, true]);

  f.click('undo');
  f.ack();
  assert.deepEqual(texts().sort(), ['one', 'theirs too', 'two']);
  f.click('undo');
  f.click('undo');
  f.ack();
  f.ack();
  assert.deepEqual([texts(), f.el('undo').disabled], [['theirs too'], true]);
  assert.equal(f.requests.length, 1, 'nothing is read again');
});

test('changes made over a batch on its way survive its answer and the batches of others', async t => {
  const f = fixture(t);
  await f.open();
  f.write('one');
  f.click('undo');
  f.others({ kind: 'put', pageId: 'first', object: { id: 'theirs', kind: 'text', x: 5, y: 5, text: 'theirs' } });
  f.ack();
  assert.equal(f.sheetText(), 'theirs');
  assert.deepEqual(f.sent[1].changes.map(change => change.kind), ['remove']);
  f.ack();
  assert.equal(f.mayLeave(), true);
});

test('what another author removes is gone: an object being changed, a sheet with the words being typed', async t => {
  const f = fixture(t, 'teacher', { saved: { revision: 1, pages: [{ id: 'first', objects: [] }, { id: 'second', objects: [word('second')] }] } });
  await f.open();
  f.click('next');
  f.edit();
  f.type('unfinished');
  f.others({ kind: 'remove-page', pageId: 'second' });
  assert.deepEqual([f.el('editor').hidden, f.el('count').textContent, f.sheetText()], [true, 'Лист 1 из 1', '']);
  f.ack();
  f.write('here');
  f.ack();
  assert.equal(f.sheetText(), 'here');
  f.others({ kind: 'remove', pageId: 'first', objectId: f.sent.at(-1).changes[0].object.id });
  f.click('undo');
  assert.deepEqual([f.sheetText(), f.mayLeave()], ['', true]);
});

test('a refused batch can be dropped in favour of the saved board', async t => {
  const f = fixture(t);
  await f.open();
  f.write('kept');
  f.ack();
  f.write('refused');
  f.board.receive({ type: 'board-error', id: f.sent.at(-1).id, error: 'Превышен размер доски.' });
  assert.equal(f.el('status').textContent, 'Превышен размер доски.');
  f.window.confirm = () => true;
  f.click('reload');
  assert.deepEqual([f.sheetText(), f.el('status').textContent, f.el('undo').disabled, f.mayLeave()], ['kept', '', true, true]);
});

test('a message that answers no batch leaves the refusal and its retry in place', async t => {
  const f = fixture(t);
  await f.open();
  f.write('refused');
  f.board.receive({ type: 'board-error', id: f.sent[0].id, error: 'Ошибка записи' });
  f.board.receive({ type: 'heartbeat' });
  assert.deepEqual([f.el('status').textContent, f.el('retry').hidden], ['Ошибка записи', false]);
  f.click('retry');
  assert.deepEqual(f.sent[1].changes, f.sent[0].changes);
});

test('read retry, stale responses, write retry and correction preserve unsaved changes', async t => {
  const f = fixture(t);
  const delayed = Promise.withResolvers();
  f.reply(delayed.promise);
  await f.open();
  f.board.disconnect();
  f.reply({ error: 'Ошибка чтения' });
  f.board.connect();
  await tick();
  assert.equal(f.el('status').textContent, 'Ошибка чтения');
  f.reply(blank);
  f.click('retry');
  await tick();
  f.write('draft');
  f.click('toggle');
  const reject = () => f.board.receive({ type: 'board-error', id: f.sent.at(-1).id, error: 'Ошибка записи' });
  reject();
  assert.deepEqual(f.notices, ['Ошибка записи']);
  delayed.resolve(blank);
  await f.open();
  assert.equal(f.label().textContent, 'draft');
  f.click('retry');
  assert.deepEqual(f.sent[1].changes, f.sent[0].changes);
  reject();
  f.edit();
  f.type('shorter');
  f.el('editor').blur();
  assert.equal(words(f.sent[2])[0], 'shorter');
  f.ack();
  assert.equal(f.mayLeave(), true);
});

test('after reaching the sheet limit the teacher can navigate and edit existing sheets', async t => {
  const f = fixture(t);
  await f.open();
  for (let i = 0; i < 100 && !f.el('add').disabled; i++) {
    f.click('add');
    f.ack();
  }
  assert.ok(f.el('add').disabled);
  f.click('prev');
  assert.ok(!f.el('next').disabled);
  f.write('still editable');
  f.ack();
  assert.equal(f.label().textContent, 'still editable');
  assert.equal(f.mayLeave(), true);
});

const view = pageId => ({ type: 'board-view', mode: 'board', pageId });
const task = { type: 'board-view', mode: 'task' };
const word = text => ({ id: 'word', kind: 'text', text, x: 25, y: 80 });
const twoSheets = { revision: 1, pages: [
  { id: 'first', objects: [word('www.example.org')] },
  { id: 'second', objects: [word('second')] },
] };
test('any frame shows the whole sheet with the same layout, only the scale differs', async t => {
  const f = fixture(t);
  f.reply(snapshot(word('went')));
  await f.open();
  const label = f.label(), layout = label.style.cssText;
  const scale = () => f.paper.style.getPropertyValue('--board-fit');
  for (const [width, height, expected] of [[1600, 960, '1'], [400, 600, '0.25'], [1600, 480, '0.5']]) {
    f.frame(width, height);
    assert.equal(scale(), expected);
  }
  assert.equal(f.label(), label);
  assert.equal(label.style.cssText, layout);
  assert.match(layout, /left: \d+px; top: \d+px/);
});

test('zoom keeps the point under the cursor or the fingers, stays through edits and resets on another sheet', async t => {
  const f = fixture(t);
  f.reply(twoSheets);
  await f.open();
  f.frame(800, 480);
  const zoom = () => Number(f.paper.style.getPropertyValue('--board-zoom'));
  // The sheet point shown at the given place of the screen.
  const at = (x, y) => {
    const scale = zoom() * f.paper.style.getPropertyValue('--board-fit');
    return [x - 30 + f.paper.scrollLeft, y - 100 + f.paper.scrollTop].map(value => Math.round(value / scale));
  };
  function fire(type, init) {
    const event = Object.assign(new f.window.Event(type, { bubbles: true, cancelable: true }), init);
    f.el('sheet').dispatchEvent(event);
    return event;
  }
  const wheel = init => fire('wheel', { clientX: 430, clientY: 340, ...init });
  assert.equal(wheel({ deltaY: -100 }).defaultPrevented, false);
  assert.equal(zoom(), 1);
  assert.equal(wheel({ deltaY: -100, ctrlKey: true }).defaultPrevented, true);
  assert.ok(zoom() > 1.3 && zoom() < 1.4);
  assert.deepEqual(at(430, 340), [800, 480]);
  assert.equal(f.el('zoom').getAttribute('aria-label'), 'Показать весь лист');
  for (let step = 0; step < 9; step++) wheel({ deltaY: -100, metaKey: true });
  assert.equal(zoom(), 4);
  f.click('zoom');
  assert.equal(zoom(), 1);
  // A sheet that fits has nothing to scroll. jsdom does not know that.
  f.paper.scrollLeft = f.paper.scrollTop = 0;

  const touch = (clientX, clientY) => ({ clientX, clientY });
  fire('touchstart', { touches: [touch(330, 340)] });
  assert.equal(fire('touchmove', { touches: [touch(300, 340)] }).defaultPrevented, false);
  fire('touchstart', { touches: [touch(330, 340), touch(530, 340)] });
  assert.equal(fire('touchmove', { touches: [touch(200, 300), touch(600, 300)] }).defaultPrevented, true);
  assert.equal(zoom(), 2);
  assert.deepEqual(at(400, 300), [800, 480]);
  fire('touchend', { touches: [touch(200, 300)] });
  assert.equal(fire('touchmove', { touches: [touch(100, 300)] }).defaultPrevented, false);

  f.el('sheet').dispatchEvent(new f.window.MouseEvent('dblclick', { clientX: 400, clientY: 300, bubbles: true }));
  f.type('here');
  f.el('editor').blur();
  const { x, y } = f.sent[0].changes[0].object;
  // Half a line higher, so that the words appear at the cursor.
  assert.deepEqual([x, y], [800, 454]);
  const corner = at(30, 100);
  f.frame(400, 240);
  assert.equal(zoom(), 2);
  assert.deepEqual(at(30, 100), corner);
  f.ack();
  f.board.receive({ ...change(3, 'came'), changes: [{ kind: 'put', pageId: 'first', object: word('came') }] });
  assert.equal(f.label().textContent, 'came');
  assert.equal(zoom(), 2);
  f.click('next');
  assert.equal(zoom(), 1);
});

test('a mouse drags an enlarged sheet by its empty space, a double click still writes', async t => {
  const f = fixture(t);
  f.reply(snapshot(word('went')));
  await f.open();
  f.frame(800, 480);
  f.paper.scrollLeft = f.paper.scrollTop = 0;
  const dragging = () => f.paper.classList.contains('board-dragging');
  const scrolled = () => [f.paper.scrollLeft, f.paper.scrollTop].map(Math.round);
  function fire(type, clientX, clientY, { target = f.el('sheet'), pointerType = 'mouse', ...init } = {}) {
    const event = new f.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, ...init });
    target.dispatchEvent(Object.assign(event, { pointerType }));
    return event;
  }
  function drag(options) {
    fire('pointerdown', 430, 340, options);
    fire('pointermove', 330, 290, { ...options, buttons: 1 });
    fire('pointerup', 330, 290, options);
    fire('click', 330, 290, { ...options, detail: 1 });
  }
  drag();
  assert.deepEqual(scrolled(), [0, 0]);

  f.click('zoom');
  f.paper.scrollLeft = f.paper.scrollTop = 0;
  f.window.getSelection().selectAllChildren(f.label());
  drag();
  assert.deepEqual(scrolled(), [100, 50]);
  assert.ok(f.el('editor').hidden && !dragging());
  assert.equal(f.window.getSelection().rangeCount, 0);
  for (const options of [{ target: f.label() }, { pointerType: 'touch' }, { button: 2 }]) {
    fire('pointerdown', 430, 340, options);
    assert.equal(fire('selectstart', 430, 340).defaultPrevented, false);
    fire('pointermove', 330, 290, { ...options, buttons: 1 });
    fire('pointerup', 330, 290, options);
  }
  assert.deepEqual(scrolled(), [100, 50]);

  fire('pointerdown', 430, 340);
  assert.equal(fire('selectstart', 430, 340).defaultPrevented, true);
  fire('pointermove', 420, 340, { buttons: 1 });
  assert.ok(dragging());
  // The release was lost.
  fire('pointermove', 300, 340);
  assert.deepEqual([...scrolled(), dragging()], [110, 50, false]);

  fire('pointerdown', 430, 340);
  fire('pointermove', 432, 341, { buttons: 1 });
  fire('pointerup', 432, 341);
  fire('dblclick', 432, 341, { detail: 2 });
  assert.deepEqual(scrolled(), [110, 50]);
  assert.equal(f.el('editor').hidden, false);
  assert.equal(fire('selectstart', 432, 341, { target: f.el('editor') }).defaultPrevented, false);
});

const change = (revision, text) => ({ type: 'board-changed', revision,
  changes: [{ kind: 'put', pageId: 'second', object: word(text) }] });

const split = pageId => ({ ...view(pageId), mode: 'split' });

test('switching layout keeps the exercise and only presents a new page in its final mode after save', async t => {
  const f = fixture(t);
  const lesson = f.document.getElementById('lesson-content');
  const answer = f.document.createElement('input');
  lesson.append(answer);
  f.window.scrollY = 220;
  await f.open();
  f.click('mode');
  assert.ok(!lesson.hidden && !f.el('sheet').closest('[hidden]'));
  assert.equal(f.window.scrollY, 220);
  assert.equal(f.el('mode').getAttribute('aria-label'), 'Развернуть доску');
  answer.value = 'went';
  answer.focus();
  answer.setSelectionRange(1, 3);
  f.window.scrollY = 550;
  f.click('add');
  const page = f.sent[0].changes[0].pageId;
  f.click('mode');
  assert.ok(lesson.hidden);
  f.click('mode');
  assert.deepEqual(f.views, [view('first'), split('first')]);
  f.ack();
  f.click('toggle');
  assert.deepEqual(f.views.slice(-2), [split(page), task]);
  assert.equal(f.document.activeElement, answer);
  assert.deepEqual([answer.value, answer.selectionStart, answer.selectionEnd, f.window.scrollY], ['went', 1, 3, 550]);
  await f.open();
  assert.deepEqual(f.views.at(-1), view(page));
  assert.equal(f.requests.length, 1);
});

test('resizing never navigates the class and reconnect restores only an unchanged mode silently', async t => {
  const f = fixture(t);
  await f.open();
  f.click('mode');
  f.resize(false);
  assert.ok(f.el('mode').hidden && f.document.getElementById('lesson-content').hidden);
  assert.deepEqual(f.views, [view('first'), split('first')]);
  f.board.disconnect();
  f.board.connect({ shared: true, view: null });
  await tick();
  assert.deepEqual(f.views[2], { ...split('first'), restore: true });
  f.resize(true);
  assert.ok(!f.el('mode').hidden && !f.document.getElementById('lesson-content').hidden);
  f.board.disconnect();
  f.click('mode');
  f.board.connect({ shared: true, view: null });
  await tick();
  assert.deepEqual(f.views.slice(3), [view('first')]);
  f.board.disconnect();
  f.click('toggle');
  f.board.connect({ shared: true, view: null });
  await tick();
  assert.deepEqual(f.views.slice(4), [task]);
});

test('late student fits the same sheet to the screen and controls the layout locally until the next navigation', async t => {
  const f = fixture(t, 'student');
  const lesson = f.document.getElementById('lesson-content');
  f.resize(false);
  f.reply(twoSheets);
  f.board.connect({ shared: true, view: split('second') });
  await tick();
  assert.ok(lesson.hidden && f.el('mode').hidden);
  assert.equal(f.label().textContent, 'second');
  f.resize(true);
  assert.ok(!lesson.hidden && !f.el('mode').hidden);
  f.click('mode');
  f.board.receive(change(2, 'new'));
  assert.ok(lesson.hidden);
  assert.equal(f.label().textContent, 'new');
  f.board.receive(split('first'));
  assert.ok(!lesson.hidden && f.label().querySelector('a'));
  f.click('toggle');
  f.resize(false);
  f.resize(true);
  assert.ok(!lesson.hidden && f.el('sheet').closest('[hidden]'));
  assert.deepEqual([f.sent, f.views], [[], []]);
  assert.equal(f.requests.length, 1);
});

test('returning to split restores the answer without stealing focus from chat', async t => {
  const f = fixture(t, 'student');
  const answer = f.document.createElement('input');
  f.document.getElementById('lesson-content').append(answer);
  answer.focus();
  f.board.receive(view('first'));
  answer.blur();
  await tick();
  f.board.receive(split('first'));
  assert.equal(f.document.activeElement, answer);
  const chat = f.document.createElement('textarea');
  f.document.getElementById('chat-section').append(chat);
  chat.focus();
  f.board.receive(view('first'));
  f.board.receive(split('first'));
  f.board.receive(task);
  assert.equal(f.document.activeElement, chat);
});

test('teacher presents on first click, waits for new sheets, and restores silently on reconnect', async t => {
  const f = fixture(t);
  assert.deepEqual(f.views, []);
  await f.open();
  assert.deepEqual(f.views, [view('first')]);
  f.board.receive(view('first'));
  assert.equal(f.el('status').textContent, '');
  f.click('add');
  const second = f.sent[0].changes[0].pageId;
  assert.equal(f.views.length, 1);
  f.ack();
  assert.deepEqual(f.views.at(-1), view(second));
  f.write('change');
  f.ack();
  assert.equal(f.views.length, 2);
  f.board.disconnect();
  f.reply({ revision: 2, pages: [...blank.pages, { id: second, objects: [f.sent[1].changes[0].object] }] });
  f.board.connect({ shared: true, view: null });
  await tick();
  assert.deepEqual(f.views.at(-1), { ...view(second), restore: true });
});

test('a reloaded teacher page returns to the view of the class without moving anybody, a reconnected one keeps its own', async t => {
  const joined = { shared: true, view: split('second') };
  const f = fixture(t, 'teacher', { joined, saved: twoSheets });
  await tick();
  assert.ok(!f.document.getElementById('lesson-content').hidden && !f.el('sheet').closest('[hidden]'));
  assert.equal(f.label().textContent, 'second');
  assert.deepEqual(f.views, []);
  f.click('prev');
  assert.equal(f.el('teacher-page').textContent, '', 'the hint is for students');
  f.click('toggle');
  assert.deepEqual(f.views, [split('first'), task]);
  f.board.disconnect();
  f.board.connect(joined);
  await tick();
  assert.ok(f.el('sheet').closest('[hidden]'));
});

test('closing or switching away from a new sheet before it is saved cancels its presentation', async t => {
  const f = fixture(t);
  await f.open();
  f.click('add');
  f.click('prev');
  f.ack();
  f.click('add');
  f.click('toggle');
  f.ack();
  assert.deepEqual(f.views, [view('first'), view('first'), task]);
});

test('a sheet with content is removed after a question and the class goes on to its neighbour', async t => {
  const f = fixture(t);
  f.reply(twoSheets);
  await f.open();
  f.click('next');
  let answer = false;
  f.window.confirm = () => answer;
  f.click('remove-page');
  assert.equal(f.sent.length, 0);
  answer = true;
  f.click('remove-page');
  assert.deepEqual(f.sent[0].changes, [{ kind: 'remove-page', pageId: 'second' }]);
  assert.deepEqual(f.views.at(-1), view('first'));
  assert.equal(f.el('count').textContent, 'Лист 1 из 1');
  f.ack();
  // The only sheet is wiped, which can be undone.
  f.click('remove-page');
  assert.deepEqual(f.sent[1].changes.map(change => change.kind), ['remove']);
  f.ack();
  assert.ok(f.el('remove-page').disabled);
  f.click('undo');
  assert.equal(f.label().textContent, 'www.example.org');
});

test('a student sees the pointer only on its sheet and reads where the teacher is', async t => {
  const f = fixture(t, 'student');
  f.reply(twoSheets);
  f.board.receive(view('second'));
  await tick();
  const where = () => f.el('teacher-page').textContent;
  f.board.receive({ type: 'board-point', pageId: 'second', x: 5, y: 6 });
  assert.deepEqual([f.el('point').hidden, f.el('point').style.left, where()], [false, '5px', '']);
  f.click('prev');
  assert.deepEqual([f.el('point').hidden, where()], [true, 'Учитель на листе 2']);
  f.click('next');
  assert.ok(!f.el('point').hidden);
  f.board.receive({ type: 'board-point' });
  assert.ok(f.el('point').hidden);
  f.click('prev');
  f.board.teacherLeft();
  assert.equal(where(), '');
  assert.deepEqual(f.sent, []);
});

test('a student stays on the open sheet when another one is removed', async t => {
  const f = fixture(t, 'student');
  f.reply(twoSheets);
  f.board.receive(view('second'));
  await tick();
  assert.ok(f.el('remove-page').hidden);
  f.board.receive({ type: 'board-changed', revision: 2, changes: [{ kind: 'remove-page', pageId: 'first' }] });
  assert.deepEqual([f.label().textContent, f.el('count').textContent], ['second', 'Лист 1 из 1']);
});

test('a student under the lock follows links and browses independently until teacher navigation, without sending anything', async t => {
  const f = fixture(t, 'student');
  assert.ok(f.el('toggle').hidden);
  assert.equal(f.requests.length, 0);
  f.reply(twoSheets);
  f.board.receive({ type: 'board-lock', locked: true });
  f.board.receive(view('second'));
  await tick();
  assert.deepEqual(f.requests, ['/api/sessions/session/board?role=student']);
  assert.ok(!f.el('toggle').hidden && f.el('add').hidden && f.el('tools').hidden);
  assert.equal(f.label().textContent, 'second');
  f.click('prev');
  const link = f.label().querySelector('a');
  assert.equal(link.href, 'https://www.example.org/');
  assert.equal(f.label().querySelector('button'), null);
  f.edit();
  assert.ok(f.el('editor').hidden);
  f.board.receive(change(2, 'new'));
  assert.equal(f.label().querySelector('a'), link);
  f.click('next');
  assert.equal(f.label().textContent, 'new');
  f.board.receive(change(2, 'stale'));
  assert.equal(f.label().textContent, 'new');
  f.click('toggle');
  f.board.receive(change(3, 'latest'));
  assert.equal(f.el('toggle').getAttribute('aria-expanded'), 'false');
  await f.open();
  assert.equal(f.label().textContent, 'latest');
  f.board.receive(view('first'));
  assert.equal(f.label().textContent, 'www.example.org');
  f.board.receive(task);
  assert.equal(f.el('toggle').getAttribute('aria-expanded'), 'false');
  assert.ok(!f.el('toggle').hidden);
  assert.deepEqual([f.sent, f.views], [[], []]);
  assert.equal(f.requests.length, 1);
});

test('late join, concurrent edits and revision gaps recover the latest sheet without undoing a close', async t => {
  const f = fixture(t, 'student');
  const delayed = Promise.withResolvers();
  f.reply(delayed.promise);
  f.board.connect({ shared: true, view: { mode: 'board', pageId: 'first' } });
  f.board.receive(change(2, 'latest'));
  f.board.receive(view('second'));
  const server = text => [twoSheets.pages[0], { id: 'second', objects: [word(text)] }];
  delayed.resolve(twoSheets);
  await tick();
  assert.equal(f.requests.length, 1);
  assert.equal(f.label().textContent, 'latest');
  const recovery = Promise.withResolvers();
  f.reply(recovery.promise);
  f.board.receive(change(4, 'four'));
  f.board.receive(task);
  recovery.resolve({ revision: 4, pages: server('four') });
  await tick();
  assert.equal(f.el('toggle').getAttribute('aria-expanded'), 'false');
  await f.open();
  assert.equal(f.label().textContent, 'four');
  assert.deepEqual(f.views, []);
});

test('a failed view retries independently of the pending edit', async t => {
  const f = fixture(t);
  await f.open();
  f.write('hello');
  assert.equal(f.el('status').textContent, '');
  assert.ok(f.el('toggle').hasAttribute('data-unsaved'));
  f.board.receive({ type: 'board-error', error: 'Ошибка показа' });
  assert.equal(f.el('status').textContent, 'Ошибка показа');
  f.click('retry');
  assert.deepEqual(f.views, [view('first'), view('first')]);
  f.board.receive(view('first'));
  f.ack();
  assert.equal(f.sent.length, 1);
  assert.equal(f.mayLeave(), true);
  assert.ok(!f.el('toggle').hasAttribute('data-unsaved'));
  assert.equal(f.el('status').textContent, '');
});
