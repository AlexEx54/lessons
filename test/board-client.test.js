'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { validFields, validObject } = require('../assets/board-scene.js');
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
  assert.ok(!lesson.hidden && f.el('prev').disabled && f.el('next').disabled, 'the board opens next to the exercise');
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
const split = pageId => ({ ...view(pageId), mode: 'split' });
const task = { type: 'board-view', mode: 'task' };
const word = text => ({ id: 'word', kind: 'text', text, x: 25, y: 80 });
const twoSheets = { revision: 1, pages: [
  { id: 'first', objects: [word('www.example.org')] },
  { id: 'second', objects: [word('second')] },
] };
// The field point shown at the given place of the screen.
function at(f, x, y) {
  const camera = f.camera();
  return [camera.x + (x - 30) / camera.scale, camera.y + (y - 100) / camera.scale].map(value => Math.round(value) + 0);
}
const corners = (f, width, height) => [at(f, 30, 100), at(f, 30 + width, 100 + height)];

test('a small sheet opens whole in any frame with the same layout, only the scale differs', async t => {
  const f = fixture(t);
  f.reply(snapshot(word('went')));
  await f.open();
  const label = f.label(), layout = label.style.cssText;
  for (const [width, height, expected] of [[1000, 960, 1], [400, 600, 0.4], [1600, 480, 0.5]]) {
    f.frame(width, height);
    assert.equal(f.camera().scale, expected);
    assert.equal(f.paper.style.getPropertyValue('--board-scale'), String(expected));
    // The usual area lies in the middle.
    assert.deepEqual(at(f, 30 + width / 2, 100 + height / 2), [500, 480]);
  }
  assert.equal(f.label(), label);
  assert.equal(label.style.cssText, layout);
  assert.match(layout, /left: \d+px; top: \d+px/);
});

test('a sheet opens with everything on it in sight, wherever it lies, and «show all» returns there', async t => {
  const far = { id: 'far', kind: 'note', x: -3000, y: 5000, w: 400, h: 400, text: 'far', color: 'blue' };
  const f = fixture(t);
  f.reply({ revision: 1, pages: [{ id: 'first', objects: [far] }] });
  await f.open();
  f.frame(800, 480);
  // One note is not blown up to the whole frame.
  assert.equal(f.camera().scale, 0.5);
  assert.deepEqual(at(f, 430, 340), [-2800, 5200]);
  f.board.receive({ type: 'board-changed', revision: 2, changes: [{ kind: 'put', pageId: 'first', object: { ...far, id: 'near', x: 1000 } }] });
  assert.equal(f.camera().scale, 0.5, 'the work of the others does not move the view');
  f.click('show-all');
  const [[left, top], [right, bottom]] = corners(f, 800, 480);
  assert.ok(left <= -3000 && right >= 1400 && top <= 5000 && bottom >= 5400);
  f.click('zoom-in');
  f.click('zoom-in');
  assert.equal(at(f, 430, 340)[1], 5200, 'the buttons keep the middle');
});

test('a very wide sheet is shown whole on a narrow screen, from there the scale only grows, without a jump', async t => {
  const note = (id, x) => ({ id, kind: 'note', x, y: 0, w: 400, h: 400, text: id, color: 'blue' });
  const f = fixture(t, 'teacher', { saved: { revision: 1, pages: [{ id: 'first', objects: [note('left', -9600), note('right', 10000)] }] } });
  await f.open();
  f.frame(400, 800);
  f.click('show-all');
  const [[left], [right]] = corners(f, 400, 800);
  assert.ok(left <= -9600 && right >= 10400);
  const { scale } = f.camera();
  assert.ok(scale < 0.02);
  f.click('zoom-out');
  assert.equal(f.camera().scale, scale);
  f.click('zoom-in');
  assert.ok(Math.abs(f.camera().scale / scale - Math.SQRT2) < 1e-6);

  // Even the largest sheet makes a view that the server accepts.
  f.others({ kind: 'put', pageId: 'first', object: note('end', 100000) }, { kind: 'put', pageId: 'first', object: note('start', -100000) });
  f.click('show-all');
  f.paper.dispatchEvent(new f.window.WheelEvent('wheel', { deltaX: 5, bubbles: true, cancelable: true }));
  f.click('gather');
  assert.ok(validFields(f.areas.at(-1).area));
});

test('a wheel moves the field, with Ctrl and by two fingers it is scaled under the cursor, every sheet keeps its place', async t => {
  const f = fixture(t);
  f.reply(twoSheets);
  await f.open();
  f.frame(500, 480);
  const scale = () => f.camera().scale;
  function fire(type, init) {
    const event = Object.assign(new f.window.Event(type, { bubbles: true, cancelable: true }), init);
    f.el('sheet').dispatchEvent(event);
    return event;
  }
  const wheel = init => fire('wheel', { clientX: 430, clientY: 340, deltaX: 0, deltaY: 0, deltaMode: 0, ...init });
  assert.equal(wheel({ deltaX: 50, deltaY: -100 }).defaultPrevented, true, 'the page stays');
  assert.equal(scale(), 0.5);
  assert.deepEqual(at(f, 30, 100), [100, -200]);
  wheel({ deltaY: 100, shiftKey: true });
  assert.deepEqual(at(f, 30, 100), [300, -200]);
  // Firefox counts a mouse wheel in lines.
  wheel({ deltaY: 5, deltaMode: 1 });
  assert.deepEqual(at(f, 30, 100), [300, -40]);
  wheel({ deltaX: -150, deltaY: 20 });
  assert.deepEqual(at(f, 430, 340), [800, 480]);

  wheel({ deltaY: -100, ctrlKey: true });
  assert.ok(scale() > 0.65 && scale() < 0.7);
  assert.deepEqual(at(f, 430, 340), [800, 480]);
  for (let step = 0; step < 9; step++) wheel({ deltaY: -100, metaKey: true });
  assert.equal(scale(), 4);
  for (let step = 0; step < 20; step++) wheel({ deltaY: 100, metaKey: true });
  assert.equal(scale(), 0.1);
  assert.deepEqual(at(f, 430, 340), [800, 480]);
  f.click('show-all');
  assert.equal(scale(), 0.5);

  const touch = (clientX, clientY) => ({ clientX, clientY });
  fire('touchstart', { touches: [touch(330, 340)] });
  assert.equal(fire('touchmove', { touches: [touch(300, 340)] }).defaultPrevented, false);
  fire('touchstart', { touches: [touch(330, 340), touch(530, 340)] });
  assert.equal(fire('touchmove', { touches: [touch(200, 300), touch(600, 300)] }).defaultPrevented, true);
  assert.equal(scale(), 1);
  assert.deepEqual(at(f, 400, 300), [800, 480]);
  fire('touchend', { touches: [touch(200, 300)] });
  assert.equal(fire('touchmove', { touches: [touch(100, 300)] }).defaultPrevented, false);

  f.el('sheet').dispatchEvent(new f.window.MouseEvent('dblclick', { clientX: 400, clientY: 300, bubbles: true }));
  f.type('here');
  f.el('editor').blur();
  const { x, y } = f.sent[0].changes[0].object;
  // Half a line higher, so that the words appear at the cursor.
  assert.deepEqual([x, y], [800, 454]);
  f.ack();
  const middle = at(f, 430, 340);
  f.click('next');
  assert.equal(scale(), 0.5);
  f.click('prev');
  assert.equal(scale(), 1);
  assert.deepEqual(at(f, 430, 340), middle);
});

test('a frame of another size shows the same part of the field, any number of times', async t => {
  const f = fixture(t);
  f.reply(snapshot(word('went')));
  await f.open();
  f.frame(800, 480);
  f.click('zoom-in');
  f.click('zoom-in');
  const before = corners(f, 800, 480);
  for (const [width, height] of [[300, 900], [500, 200], [300, 900]]) {
    f.frame(width, height);
    const [[left, top], [right, bottom]] = corners(f, width, height);
    assert.ok(left <= before[0][0] && top <= before[0][1] && right >= before[1][0] && bottom >= before[1][1]);
  }
  f.frame(800, 480);
  assert.deepEqual(corners(f, 800, 480), before);
});

test('the field stops at its far edge instead of running out of coordinates', async t => {
  const f = fixture(t);
  await f.open();
  f.frame(800, 480);
  for (const [deltaX, deltaY] of [[1e7, -1e7], [1e7, -1e7]]) {
    f.paper.dispatchEvent(Object.assign(new f.window.Event('wheel', { cancelable: true }), { deltaX, deltaY, deltaMode: 0, clientX: 30, clientY: 100 }));
  }
  assert.deepEqual([at(f, 830, 340)[0], at(f, 430, 100)[1]], [50000, -50000]);
  f.write('edge');
  const { object } = f.sent[0].changes[0];
  assert.ok(validObject(object));
  f.click('show-all');
  const [[left, top], [right, bottom]] = corners(f, 800, 480);
  assert.ok(left <= object.x && object.x < right && top <= object.y && object.y < bottom, 'whatever can be drawn can be shown');
});

test('a mouse moves the field by its empty space, by the middle button and with Space, a click still writes', async t => {
  const f = fixture(t);
  f.reply(snapshot(word('went')));
  await f.open();
  f.frame(500, 480);
  const panning = () => f.paper.classList.contains('board-panning');
  const place = () => at(f, 30, 100);
  function fire(type, clientX, clientY, { target = f.el('sheet'), pointerType = 'mouse', ...init } = {}) {
    const event = new f.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, ...init });
    target.dispatchEvent(Object.assign(event, { pointerType, pointerId: 1 }));
    return event;
  }
  function drag(options) {
    fire('pointerdown', 430, 340, options);
    fire('pointermove', 330, 290, { ...options, buttons: 1 });
    fire('pointerup', 330, 290, options);
    fire('click', 330, 290, { ...options, detail: 1 });
  }
  const key = (type, target = f.document.body) => target.dispatchEvent(new f.window.KeyboardEvent(type, { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
  drag();
  assert.deepEqual(place(), [200, 100]);
  assert.ok(f.el('editor').hidden && !panning() && !f.sent.length);
  drag({ pointerType: 'touch' });
  assert.deepEqual(place(), [400, 200]);
  drag({ button: 2 });
  assert.deepEqual(place(), [400, 200]);

  f.tool('pen');
  drag({ button: 1 });
  assert.deepEqual(place(), [600, 300]);
  assert.equal(key('keydown'), false);
  drag({ target: f.label() });
  assert.deepEqual(place(), [800, 400]);
  key('keyup');
  assert.equal(f.sent.length, 0);
  drag();
  assert.equal(f.sent.at(-1).changes[0].object.kind, 'stroke');
  assert.deepEqual(place(), [800, 400]);
  f.ack();

  f.tool('select');
  fire('pointerdown', 430, 340);
  assert.equal(fire('selectstart', 430, 340).defaultPrevented, true);
  fire('pointermove', 420, 340, { buttons: 1 });
  assert.ok(panning());
  // The release was lost.
  fire('pointermove', 300, 340);
  assert.deepEqual([place(), panning()], [[820, 400], false]);

  fire('pointerdown', 430, 340);
  fire('pointermove', 432, 341, { buttons: 1 });
  fire('pointerup', 432, 341);
  fire('dblclick', 432, 341, { detail: 2 });
  assert.deepEqual(place(), [820, 400]);
  assert.equal(f.el('editor').hidden, false);
  assert.equal(fire('selectstart', 432, 341, { target: f.el('editor') }).defaultPrevented, false);
});

test('moving the field keeps the selection, a click on an empty place drops it, arrows move what is chosen or the field', async t => {
  const f = fixture(t);
  f.reply(snapshot(word('went')));
  await f.open();
  f.frame(1000, 960);
  function press(type, x, buttons = 1, target = f.el('sheet')) {
    target.dispatchEvent(Object.assign(new f.window.MouseEvent(type, { bubbles: true, clientX: x, clientY: 340, buttons }), { pointerId: 1, pointerType: 'mouse' }));
  }
  const arrow = target => target.dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true }));
  f.select();
  press('pointerdown', 800);
  press('pointermove', 700);
  press('pointerup', 700);
  assert.equal(f.el('selection').hidden, false);
  assert.deepEqual(at(f, 30, 100), [100, 0]);
  arrow(f.paper);
  assert.equal(f.sent.length, 1);
  assert.deepEqual(at(f, 30, 100), [100, 0]);
  press('pointerdown', 800);
  press('pointerup', 800);
  assert.equal(f.el('selection').hidden, true);
  arrow(f.paper);
  assert.deepEqual(at(f, 30, 100), [180, 0]);
  assert.equal(arrow(f.document.body), true, 'next to the exercise the arrows still scroll the page');
  assert.deepEqual(at(f, 30, 100), [180, 0]);
});

const change = (revision, text) => ({ type: 'board-changed', revision,
  changes: [{ kind: 'put', pageId: 'second', object: word(text) }] });

test('switching layout keeps the exercise and only presents a new page in its final mode after save', async t => {
  const f = fixture(t);
  const lesson = f.document.getElementById('lesson-content');
  const answer = f.document.createElement('input');
  lesson.append(answer);
  f.window.scrollY = 220;
  await f.open();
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
  assert.deepEqual(f.views, [split('first')]);
  f.ack();
  f.click('toggle');
  assert.deepEqual(f.views.slice(-2), [view(page), task]);
  assert.equal(f.document.activeElement, answer);
  assert.deepEqual([answer.value, answer.selectionStart, answer.selectionEnd, f.window.scrollY], ['went', 1, 3, 550]);
  await f.open();
  assert.deepEqual(f.views.at(-1), split(page));
  assert.equal(f.requests.length, 1);
});

test('resizing never navigates the class and reconnect restores only an unchanged mode silently', async t => {
  const f = fixture(t);
  await f.open();
  f.resize(false);
  assert.ok(f.el('mode').hidden && f.document.getElementById('lesson-content').hidden);
  assert.deepEqual(f.views, [split('first')]);
  f.board.disconnect();
  f.board.connect({ shared: true, view: null });
  await tick();
  assert.deepEqual(f.views[1], { ...split('first'), restore: true });
  f.resize(true);
  assert.ok(!f.el('mode').hidden && !f.document.getElementById('lesson-content').hidden);
  f.board.disconnect();
  f.click('mode');
  f.board.connect({ shared: true, view: null });
  await tick();
  assert.deepEqual(f.views.slice(2), [view('first')]);
  f.board.disconnect();
  f.click('toggle');
  f.board.connect({ shared: true, view: null });
  await tick();
  assert.deepEqual(f.views.slice(3), [task]);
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
  assert.deepEqual(f.views, [split('first')]);
  f.board.receive(split('first'));
  assert.equal(f.el('status').textContent, '');
  f.click('add');
  const second = f.sent[0].changes[0].pageId;
  assert.equal(f.views.length, 1);
  f.ack();
  assert.deepEqual(f.views.at(-1), split(second));
  f.write('change');
  f.ack();
  assert.equal(f.views.length, 2);
  f.board.disconnect();
  f.reply({ revision: 2, pages: [...blank.pages, { id: second, objects: [f.sent[1].changes[0].object] }] });
  f.board.connect({ shared: true, view: null });
  await tick();
  assert.deepEqual(f.views.at(-1), { ...split(second), restore: true });
});

test('a reloaded teacher page returns to the view of the class without moving anybody, a reconnected one keeps its own', async t => {
  const joined = { shared: true, view: split('second') };
  const f = fixture(t, 'teacher', { joined, saved: twoSheets });
  await tick();
  assert.ok(!f.document.getElementById('lesson-content').hidden && !f.el('sheet').closest('[hidden]'));
  assert.equal(f.label().textContent, 'second');
  assert.deepEqual(f.views, []);
  f.click('prev');
  assert.ok(f.el('to-teacher').hidden, 'the way to the teacher is for students');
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
  assert.deepEqual(f.views, [split('first'), task]);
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
  assert.deepEqual(f.views.at(-1), split('first'));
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
  const where = () => f.el('to-teacher').hidden ? '' : f.el('to-teacher').textContent;
  f.board.receive({ type: 'board-point', pageId: 'second', x: 5, y: 6 });
  assert.deepEqual([f.el('point').hidden, f.el('point').style.left, where()], [false, '5px', '']);
  f.click('prev');
  assert.deepEqual([f.el('point').hidden, where()], [true, 'К учителю на лист 2']);
  f.click('to-teacher');
  assert.equal(where(), '');
  assert.ok(!f.el('point').hidden);
  f.board.receive({ type: 'board-point' });
  assert.ok(f.el('point').hidden);
  f.click('prev');
  f.board.teacherLeft();
  assert.equal(where(), '');
  assert.deepEqual(f.sent, []);
});

const part = (x, y, w = 1000, h = 960) => ({ x, y, w, h });
const wheel = (f, deltaX, deltaY = 0) => f.paper.dispatchEvent(Object.assign(
  new f.window.Event('wheel', { cancelable: true }), { deltaX, deltaY, deltaMode: 0, clientX: 30, clientY: 100 }));
const corner = f => at(f, 30, 100);

test('the teacher shows the class the part of the sheet on the screen: at once, by moves and to everybody by the button', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  f.reply(twoSheets);
  f.frame(500, 480);
  wheel(f, 100);
  t.mock.timers.runAll();
  assert.deepEqual(f.areas, [], 'nothing before the class sees the board');
  await f.open();
  t.mock.timers.runAll();
  f.areas.length = 0;
  for (let step = 0; step < 5; step++) wheel(f, 10);
  assert.deepEqual(f.areas, []);
  t.mock.timers.runAll();
  assert.deepEqual(f.areas, [{ type: 'board-area', pageId: 'first', area: part(100, 0) }]);
  // Another frame of the teacher shows the same place, the class has nothing to do.
  f.frame(400, 480);
  t.mock.timers.runAll();
  assert.equal(f.areas.length, 1);
  f.click('gather');
  assert.deepEqual(f.views.at(-1), split('first'));
  assert.deepEqual(f.areas.at(-1), { type: 'board-view', pageId: 'first', area: part(100, 0) });
  f.click('next');
  assert.deepEqual(f.areas.at(-1), { type: 'board-view', pageId: 'second', area: part(0, 0) });
  f.click('toggle');
  f.areas.length = 0;
  wheel(f, 10);
  t.mock.timers.runAll();
  assert.deepEqual(f.areas, []);
});

test('what the teacher does around the usual area is shown to the class as well', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const press = (f, type, x, y) => f.el('sheet').dispatchEvent(Object.assign(
    new f.window.MouseEvent(type, { clientX: x, clientY: y, bubbles: true }), { pointerId: 1 }));
  for (const work of [
    f => { press(f, 'dblclick', 280, 150); f.type('top'); },
    f => { f.tool('point'); press(f, 'pointermove', 280, 135); },
  ]) {
    const f = fixture(t);
    await f.open();
    f.frame(500, 800);
    t.mock.timers.runAll();
    f.click('gather');
    assert.deepEqual(f.areas.at(-1).area, part(0, 0), 'the empty space around is not worth smaller words');
    work(f);
    // The board looks around first and tells the class after that.
    t.mock.timers.runAll();
    t.mock.timers.runAll();
    const shown = part(0, -320, 1000, 1600);
    assert.deepEqual(f.areas.at(-1), { type: 'board-area', pageId: 'first', area: shown });
    f.click('gather');
    assert.deepEqual(f.areas.at(-1).area, shown);
    assert.deepEqual(corner(f), [0, -320], 'the teacher stays in place');
  }
});

test('a new sheet that is not saved yet does not move the class over the old one', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  f.reply(twoSheets);
  await f.open();
  f.frame(500, 480);
  wheel(f, 1000);
  t.mock.timers.runAll();
  f.areas.length = 0;
  f.click('add');
  t.mock.timers.runAll();
  wheel(f, 10);
  t.mock.timers.runAll();
  assert.deepEqual(f.areas, []);
  f.ack();
  assert.deepEqual(f.areas, [{ type: 'board-view', pageId: f.sent[0].changes[0].pageId, area: part(20, 0) }]);
});

test('a student who is typing goes along to another sheet and keeps following there', async t => {
  const f = fixture(t, 'student');
  f.reply(twoSheets);
  f.board.receive({ ...view('first'), area: part(0, 0) });
  await tick();
  f.frame(500, 480);
  f.tool('text');
  f.type('answer');
  f.board.receive({ ...view('second'), area: part(3000, 0) });
  assert.deepEqual([f.label().textContent, corner(f)], ['second', [3000, 0]]);
  assert.deepEqual(words(f.sent[0]), ['answer']);
  f.board.receive({ type: 'board-area', pageId: 'second', area: part(5000, 0) });
  assert.deepEqual([corner(f), f.el('to-teacher').hidden], [[5000, 0], true]);
});

test('a student goes along with the teacher until moving the field, the button and a new view bring back', async t => {
  const f = fixture(t, 'student');
  const area = (x, y) => f.board.receive({ type: 'board-area', pageId: 'first', area: part(x, y) });
  const way = () => f.el('to-teacher').hidden ? '' : f.el('to-teacher').textContent;
  f.reply(twoSheets);
  f.board.receive({ ...view('first'), area: part(500, 0) });
  await tick();
  f.frame(500, 480);
  assert.deepEqual(corner(f), [500, 0]);
  area(3000, 1000);
  assert.deepEqual([corner(f), way()], [[3000, 1000], '']);

  // A small move away from the teacher needs no way back.
  wheel(f, 100);
  assert.deepEqual([corner(f), way()], [[3200, 1000], '']);
  wheel(f, 150);
  assert.deepEqual([corner(f), way()], [[3500, 1000], 'К учителю']);
  wheel(f, -150);
  assert.equal(way(), '');
  area(6000, 1000);
  assert.deepEqual([corner(f), way()], [[3200, 1000], 'К учителю']);
  f.click('to-teacher');
  assert.deepEqual([corner(f), way()], [[6000, 1000], '']);
  area(7000, 0);
  assert.deepEqual(corner(f), [7000, 0]);

  // On another sheet the student stays there.
  f.click('next');
  area(8000, 0);
  assert.deepEqual([f.label().textContent, way()], ['second', 'К учителю на лист 1']);
  f.click('to-teacher');
  assert.deepEqual([corner(f), way()], [[8000, 0], '']);

  f.click('show-all');
  area(9000, 0);
  assert.deepEqual([corner(f), way()], [[0, 0], 'К учителю']);
  f.board.receive({ ...view('first'), area: part(9000, 0) });
  assert.deepEqual([corner(f), way()], [[9000, 0], '']);
  f.board.teacherLeft();
  wheel(f, 5000);
  assert.equal(way(), '');
  assert.deepEqual([f.sent, f.views, f.areas], [[], [], []]);
});

test('a student who writes is not carried away, a short loss of connection brings back only what was missed', async t => {
  const f = fixture(t, 'student');
  f.reply(twoSheets);
  f.board.receive({ ...view('first'), area: part(0, 0) });
  await tick();
  f.frame(500, 480);
  f.write('answer');
  f.ack();
  f.board.receive({ type: 'board-area', pageId: 'first', area: part(4000, 0) });
  assert.deepEqual(corner(f), [0, 0]);
  const back = async info => {
    f.board.disconnect();
    f.board.connect({ shared: true, view: info });
    await tick();
  };
  await back({ ...view('first'), area: part(5000, 0) });
  assert.deepEqual([corner(f), f.el('to-teacher').hidden], [[0, 0], false]);
  await back({ ...view('second'), area: part(6000, 0) });
  assert.deepEqual([f.label().textContent, corner(f)], ['second', [6000, 0]]);
});

test('far from everything on the sheet there is a way back to it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  f.reply(snapshot(word('went')));
  await f.open();
  f.frame(500, 480);
  t.mock.timers.runAll();
  assert.ok(f.el('lost').hidden);
  wheel(f, 5000);
  t.mock.timers.runAll();
  assert.equal(f.el('lost').hidden, false);
  f.click('lost');
  t.mock.timers.runAll();
  assert.ok(f.el('lost').hidden);
  assert.deepEqual(corner(f), [0, 0]);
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
  assert.deepEqual(f.views, [split('first'), split('first')]);
  f.board.receive(split('first'));
  f.ack();
  assert.equal(f.sent.length, 1);
  assert.equal(f.mayLeave(), true);
  assert.ok(!f.el('toggle').hasAttribute('data-unsaved'));
  assert.equal(f.el('status').textContent, '');
});
