'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture, tick } = require('./helpers/board.js');

const word = { id: 'word', kind: 'text', x: 100, y: 100, text: 'went', z: 1 };
const note = { id: 'note', kind: 'note', x: 600, y: 200, w: 240, h: 240, text: 'see', color: 'yellow', z: 2 };
const frame = { id: 'frame', kind: 'frame', x: 550, y: 150, w: 400, h: 400, text: 'Past', color: 'blue', z: 3 };
const star = { id: 'star', kind: 'sticker', x: 1200, y: 600, w: 100, sticker: '⭐', z: 4 };
const board = (...objects) => ({ revision: 1, pages: [{ id: 'first', objects }] });

// The class sees this part of the field. It is shown one to one, so the screen is the field shifted by 30 and 100.
const shownView = { type: 'board-view', mode: 'board', pageId: 'first', area: { x: 0, y: 0, w: 1600, h: 960 } };
const open = (t, ...objects) => openAs('teacher', t, ...objects);
async function openAs(role, t, ...objects) {
  const f = fixture(t, role, { saved: board(...objects), joined: { shared: true, locked: false, view: shownView } });
  await tick();
  f.frame(1600, 960);
  // Nobody has a size in jsdom, so labels are points and the eraser is told what it touches.
  f.document.elementsFromPoint = (x, y) => {
    const hit = objects.findLast(object => object.kind !== 'frame' && x - 30 >= object.x && x - 30 <= object.x + (object.w ?? 80) &&
      y - 100 >= object.y && y - 100 <= object.y + (object.h ?? object.w ?? 50));
    const node = hit && f.node(hit.id);
    return node ? [node, f.el('sheet')] : [f.el('sheet')];
  };
  f.node = id => f.el('sheet').querySelector(`[data-id="${id}"]`);
  f.pick = name => f.toolButton(name).dispatchEvent(new f.window.MouseEvent('click', { bubbles: true, detail: 1 }));
  // jsdom knows no pointer events.
  f.press = (type, [x, y], target = f.el('sheet'), { pointerId = 1, pointerType = 'mouse', ...init } = {}) => {
    const event = new f.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x + 30, clientY: y + 100, ...init });
    target.dispatchEvent(Object.assign(event, { pointerId, pointerType }));
  };
  f.drag = (points, target, init) => {
    f.press('pointerdown', points[0], target, init);
    for (const point of points.slice(1)) f.press('pointermove', point, f.paper, init);
    f.press('pointerup', points.at(-1), f.paper, init);
  };
  f.tap = (point, target, init) => f.drag([point], target, init);
  f.key = (code, init = {}) => f.document.body.dispatchEvent(new f.window.KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...init }));
  f.eraser = option => f.document.querySelector(`.board-eraser button${option}`).click();
  f.changes = () => f.sent.at(-1).changes;
  f.shown = () => [...f.el('sheet').children].map(node => node.dataset.id);
  return f;
}

test('the pen shows the line while it is drawn and saves it once, a long line fits into one message', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await open(t);
  f.pick('pen');
  f.press('pointerdown', [100, 100]);
  for (let step = 1; step <= 40; step++) f.press('pointermove', [100 + step * 10, 100 + step % 2 * 30], f.paper);
  t.mock.timers.runAll();
  assert.equal(f.sent.length, 0);
  assert.equal(f.drafts.at(-1).changes[0].object.kind, 'stroke');
  f.press('pointerup', [500, 100], f.paper);
  assert.equal(f.sent.length, 1);
  const { object } = f.changes()[0];
  assert.deepEqual([object.x, object.width, object.color, object.marker], [100, 8, 'ink', undefined]);
  assert.equal(object.points.at(-2), 400);
  f.ack();

  f.pick('marker');
  f.press('pointerdown', [0, 0]);
  for (let step = 1; step < 1500; step++) f.press('pointermove', [800 + 790 * Math.sin(step / 7), 480 + 470 * Math.cos(step / 11)], f.paper);
  f.press('pointerup', [900, 900], f.paper);
  assert.ok(Buffer.byteLength(JSON.stringify(f.sent.at(-1))) <= 8192);
  assert.equal(f.changes()[0].object.marker, true);
  // Over the whole width of the farthest view the numbers are the longest.
  f.ack();
  f.frame(160, 96);
  f.press('pointerdown', [0, 0]);
  for (let step = 1; step < 1500; step++) f.press('pointermove', [1600.7 * Math.abs(Math.sin(step / 7)), 960.3 * Math.abs(Math.cos(step / 11))], f.paper);
  f.press('pointerup', [900, 900], f.paper);
  assert.ok(f.changes()[0].object.points.some(value => value > 10000));
  assert.ok(Buffer.byteLength(JSON.stringify(f.sent.at(-1))) <= 8192);
  f.frame(1600, 960);
  // A tap leaves a dot.
  f.ack();
  f.pick('pen');
  f.tap([700, 700]);
  assert.deepEqual(f.changes()[0].object.points, [0, 0]);
});

test('lines finished one right after another are saved together, until then the class sees them as a draft', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await open(t);
  f.collect();
  const line = y => f.drag([[100, y], [300, y]]);
  const ys = changes => changes.map(change => change.object.y);
  f.pick('pen');
  line(100);
  t.mock.timers.tick(150);
  line(200);
  t.mock.timers.tick(149);
  assert.deepEqual([f.sent.length, ys(f.drafts.at(-1).changes)], [0, [100, 200]]);
  assert.equal(f.mayLeave(), false);
  assert.equal(f.sent.length, 1);
  assert.deepEqual(ys(f.changes()), [100, 200]);

  // The next line waits on its own, and the class is not told again about the lines on their way.
  line(300);
  t.mock.timers.tick(200);
  assert.deepEqual(ys(f.drafts.at(-1).changes), [300]);
  f.ack();
  assert.equal(f.sent.length, 1);
  t.mock.timers.tick(100);
  assert.deepEqual(ys(f.changes()), [300]);
  f.ack();
  assert.equal(f.mayLeave(), true);

  // A line taken back before it is saved disappears for the class as well.
  line(400);
  t.mock.timers.tick(100);
  assert.deepEqual(ys(f.drafts.at(-1).changes), [400]);
  f.click('undo');
  t.mock.timers.runAll();
  assert.deepEqual([f.drafts.at(-1).changes, f.sent.length], [[], 2]);
});

test('collected lines are saved early when there are many of them or the board goes away', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await open(t);
  f.collect();
  const line = () => f.drag(Array.from({ length: 80 }, (_, step) => [100 + step * 10, 100 + step % 7 * 30]));
  f.pick('pen');
  let lines = 0;
  while (!f.sent.length) { line(); lines++; }
  assert.ok(lines > 1);
  assert.equal(f.changes().length, lines);
  f.ack();
  const savesTheLine = leave => {
    const { length } = f.sent;
    line();
    assert.equal(f.sent.length, length);
    leave();
    assert.equal(f.sent.length, length + 1);
    assert.equal(f.changes().filter(change => change.kind === 'put').length, 1);
    f.ack();
  };
  savesTheLine(() => f.click('add'));
  savesTheLine(() => f.click('toggle'));
  f.click('toggle');
  savesTheLine(() => f.hide());
});

test('an interrupted line leaves nothing: neither here nor for the class', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await open(t);
  f.pick('pen');
  for (const interrupt of [
    () => f.press('pointerdown', [300, 300], f.el('sheet'), { pointerId: 2, pointerType: 'touch' }),
    () => f.press('pointercancel', [300, 300], f.paper),
    () => f.key('Escape'),
    () => f.pick('marker'),
  ]) {
    f.press('pointerdown', [100, 100]);
    f.press('pointermove', [200, 200], f.paper);
    t.mock.timers.runAll();
    assert.equal(f.shown().length, 1);
    interrupt();
    t.mock.timers.runAll();
    f.press('pointerup', [300, 300], f.paper);
    assert.deepEqual([f.shown(), f.drafts.at(-1).changes, f.sent], [[], [], []]);
  }
});

test('the eraser wipes a part of a line, the class sees it at once and one undo returns the line', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const line = { id: 'line', kind: 'stroke', x: 100, y: 120, points: [0, 0, 400, 0], color: 'ink', width: 8, z: 9 };
  const f = await open(t, word, note, line);
  f.pick('erase');
  f.press('pointerdown', [300, 56]);
  // The browser reports a fast hand only after it has crossed the line. The words on the way stay.
  f.press('pointermove', [300, 184], f.paper);
  t.mock.timers.runAll();
  const [draft] = f.drafts.at(-1).changes;
  assert.deepEqual([draft.kind, draft.objectId, f.sent.length], ['set', 'line', 0]);
  // Back exactly to the middle: half of the eraser and half of the line, 16 + 4 to both sides.
  f.press('pointermove', [300, 120], f.paper);
  f.press('pointerup', [300, 120], f.paper);
  const [first, second] = f.changes();
  assert.equal(f.changes().length, 2);
  assert.deepEqual(first, { kind: 'set', pageId: 'first', objectId: 'line', fields: { points: [0, 0, 180, 0] } });
  assert.deepEqual([second.kind, second.object.x, second.object.points, second.object.z], ['put', 320, [0, 0, 180, 0], 9]);
  assert.equal(f.shown().length, 4);
  f.ack();
  f.click('undo');
  assert.deepEqual(f.changes(), [
    { kind: 'remove', pageId: 'first', objectId: second.object.id },
    { kind: 'set', pageId: 'first', objectId: 'line', fields: { points: line.points } },
  ]);
  f.ack();
  // Along the whole line nothing is left of it.
  f.drag([[90, 120], [510, 120]]);
  assert.deepEqual(f.changes(), [{ kind: 'remove', pageId: 'first', objectId: 'line' }]);
});

test('the size of the eraser is the same on the screen, so an enlarged sheet is wiped finer', async t => {
  const line = { id: 'line', kind: 'stroke', x: 100, y: 120, points: [0, 0, 400, 0], color: 'ink', width: 8, z: 9 };
  const f = await open(t, line);
  const gap = () => { const [left, right] = f.changes(); return right.object.x - 100 - left.fields.points[2]; };
  f.pick('erase');
  f.eraser('[data-size="64"]');
  f.tap([300, 120]);
  assert.equal(gap(), 72);
  f.ack();
  f.click('undo');
  f.ack();
  // Twice as large: a point of the sheet is twice as far on the screen.
  f.frame(3200, 1920);
  f.tap([600, 240]);
  assert.equal(gap(), 40);
});

test('an interrupted pass of the eraser leaves the line whole', async t => {
  const line = { id: 'line', kind: 'stroke', x: 100, y: 120, points: [0, 0, 400, 0], color: 'ink', width: 8 };
  const f = await open(t, line);
  f.pick('erase');
  f.press('pointerdown', [300, 120]);
  assert.equal(f.shown().length, 2);
  f.key('Escape');
  f.press('pointerup', [300, 120], f.paper);
  assert.deepEqual([f.shown(), f.sent], [['line'], []]);
});

test('the settings of the eraser: a size returns from whole objects to parts of a line', async t => {
  const f = await open(t);
  const pressed = () => [...f.document.querySelectorAll('.board-eraser [aria-pressed="true"]')].map(button => button.dataset.mode ?? button.dataset.size);
  f.pick('erase');
  assert.equal(f.document.querySelector('.board-eraser').hidden, false);
  assert.deepEqual(pressed(), ['part', '32']);
  f.eraser('[data-mode="whole"]');
  assert.deepEqual(pressed(), ['whole']);
  f.eraser('[data-mode="part"]');
  assert.deepEqual(pressed(), ['part', '32']);
  f.eraser('[data-mode="whole"]');
  f.eraser('[data-size="14"]');
  assert.deepEqual(pressed(), ['part', '14']);
  f.pick('pen');
  assert.equal(f.document.querySelector('.board-eraser').hidden, true);
});

test('the eraser of whole objects removes everything it passes in one step to undo and leaves frames alone', async t => {
  const f = await open(t, word, note, frame, star);
  f.pick('erase');
  f.eraser('[data-mode="whole"]');
  // Fast: the browser reports only the ends.
  f.drag([[90, 120], [800, 320]]);
  assert.deepEqual(f.changes().map(change => [change.kind, change.objectId]), [['remove', 'word'], ['remove', 'note']]);
  f.ack();
  f.click('undo');
  assert.deepEqual(f.changes().map(change => change.object), [word, note]);
  // The order on the sheet is back as well: frames below, then by depth.
  assert.deepEqual(f.shown(), ['frame', 'word', 'note', 'star']);
  f.ack();
  f.click('redo');
  assert.deepEqual(f.changes().map(change => change.objectId), ['word', 'note']);
  f.ack();
  f.drag([[1000, 100], [1100, 120]]);
  assert.equal(f.sent.length, 3);
});

test('a pass over whole objects removes either lines or everything else, whichever it touched first', async t => {
  const line = { id: 'line', kind: 'stroke', x: 100, y: 110, points: [0, 0, 80, 0], color: 'yellow', width: 40, marker: true, z: 9 };
  const f = await open(t, word, note, line);
  // The highlighter lies over the word, both are under the pointer.
  f.document.elementsFromPoint = x => (x < 300 ? ['line', 'word'] : ['note']).map(f.node).filter(Boolean);
  const erased = points => {
    f.pick('erase');
    f.eraser('[data-mode="whole"]');
    f.drag(points);
    const ids = f.changes().map(change => change.objectId);
    f.ack();
    f.click('undo');
    f.ack();
    return ids;
  };
  assert.deepEqual(erased([[120, 120], [180, 120], [800, 320]]), ['line']);
  assert.deepEqual(erased([[800, 320], [180, 120]]), ['word', 'note']);
});

test('a frame carries what lies on it as far as it is dragged', async t => {
  const f = await open(t, word, note, frame);
  // Until it is chosen, the field moves under the hand and the frame stays where it was put.
  f.drag([[560, 500], [600, 520]], f.node('frame'), { buttons: 1 });
  assert.equal(f.sent.length, 0);
  assert.equal(f.camera().x, -40);
  f.drag([[600, 520], [560, 500]], f.node('frame'), { buttons: 1 });
  f.tap([560, 500], f.node('frame'));
  f.drag([[560, 500], [600, 520], [660, 480]], f.node('frame'));
  assert.deepEqual(f.changes(), [
    { kind: 'set', pageId: 'first', objectId: 'note', fields: { x: 700, y: 180 } },
    { kind: 'set', pageId: 'first', objectId: 'frame', fields: { x: 650, y: 130 } },
  ]);
  f.ack();
  f.drag([[660, 500], [-5000, 5000]], f.node('frame'));
  const moved = Object.fromEntries(f.changes().map(change => [change.objectId, change.fields]));
  assert.deepEqual(moved, { note: { x: -4960, y: 4680 }, frame: { x: -5010, y: 4630 } });
  f.ack();
  f.click('undo');
  f.ack();
  f.click('undo');
  assert.deepEqual(f.changes().map(change => change.fields), [{ x: 600, y: 200 }, { x: 550, y: 150 }]);
});

test('several objects are chosen by an area or with Shift and changed together', async t => {
  const f = await open(t, note, { ...note, id: 'second', x: 1000, color: 'pink' }, star);
  f.drag([[580, 180], [900, 300], [1100, 400]], undefined, { shiftKey: true });
  assert.ok(!f.el('selection').hidden && f.el('edit').hidden);
  f.el('selection').querySelector('[data-color="green"]').click();
  assert.deepEqual(f.changes().map(change => [change.objectId, change.fields]), [['note', { color: 'green' }], ['second', { color: 'green' }]]);
  f.ack();
  f.tap([1250, 650], f.node('star'), { shiftKey: true });
  // Notes and emoji have no colours in common.
  assert.ok(f.el('selection').querySelector('.board-colors').hidden);
  f.key('ArrowRight', { key: 'ArrowRight' });
  assert.equal(f.changes().length, 3);
  f.ack();
  f.key('KeyD', { ctrlKey: true });
  const copies = f.changes().map(change => change.object);
  assert.deepEqual(copies.map(object => object.kind), ['note', 'note', 'sticker']);
  assert.equal(new Set([...copies.map(object => object.id), 'note', 'second', 'star']).size, 6);
  f.ack();
  f.key('Delete', { key: 'Delete' });
  assert.deepEqual(f.changes().map(change => change.objectId), copies.map(object => object.id));
  f.ack();
  f.tap([100, 800]);
  assert.ok(f.el('selection').hidden);
});

test('corners resize: a sticker keeps its shape, a note does not, a stroke scales its line', async t => {
  const stroke = { id: 'stroke', kind: 'stroke', x: 100, y: 600, points: [0, 0, 90, 40], color: 'red', width: 10, z: 5 };
  const f = await open(t, note, star, stroke);
  const corner = name => f.document.querySelector(`[data-handle="${name}"]`);
  f.tap([1250, 650], f.node('star'));
  f.drag([[1300, 700], [1350, 720], [1400, 740]], corner('bottom right'));
  assert.deepEqual(f.changes()[0].fields, { w: 200 });
  f.ack();
  f.tap([700, 300], f.node('note'));
  f.drag([[600, 200], [580, 190], [500, 100]], corner('top left'));
  assert.deepEqual(f.changes()[0].fields, { x: 500, y: 100, w: 340, h: 340 });
  f.ack();
  f.drag([[500, 100], [700, 300], [900, 500]], corner('top left'));
  assert.deepEqual([f.changes()[0].fields.w, f.changes()[0].fields.h], [100, 100]);
  f.ack();
  f.tap([120, 620], f.node('stroke'));
  f.drag([[195, 645], [250, 680], [295, 695]], corner('bottom right'));
  assert.deepEqual(f.changes()[0].fields, { points: [0, 0, 180, 80] });
});

test('new notes, frames and cards open for typing, one undo takes back the whole visit', async t => {
  const f = await open(t);
  f.pick('note');
  f.tap([400, 400]);
  assert.equal(f.toolButton('select').getAttribute('aria-pressed'), 'true');
  f.type('irregular');
  f.el('editor').blur();
  const { object } = f.changes()[0];
  assert.deepEqual([object.kind, object.x, object.y, object.w, object.text], ['note', 280, 280, 240, 'irregular']);
  f.ack();
  f.click('undo');
  assert.deepEqual(f.changes(), [{ kind: 'remove', pageId: 'first', objectId: object.id }]);
  f.ack();
  // A blank frame is useful as it is, a blank card is not.
  f.pick('frame');
  f.drag([[100, 100], [300, 300], [600, 500]]);
  f.el('editor').blur();
  assert.deepEqual([f.changes()[0].object.w, f.changes()[0].object.h, f.changes()[0].object.text], [500, 400, '']);
  f.ack();
  const count = f.sent.length;
  f.pick('card');
  f.tap([900, 300]);
  f.el('editor').blur();
  assert.equal(f.sent.length, count);
  assert.equal(f.shown().length, 1);
});

test('the size and the colour of a new label can be chosen before its first word and while typing', async t => {
  const f = await open(t);
  const option = name => f.el('selection').querySelector(`[${name}]`);
  f.pick('text');
  f.tap([400, 400]);
  option('value="l"').click();
  option('data-color="green"').click();
  assert.ok(!f.el('editor').hidden && !f.el('selection').hidden);
  assert.equal(f.sent.length, 0, 'a label without words is not saved');
  f.type('went');
  option('value="s"').click();
  assert.equal(option('value="s"').getAttribute('aria-pressed'), 'true');
  f.el('editor').blur();
  const { object } = f.changes()[0];
  assert.deepEqual([object.text, object.size, object.color], ['went', 's', 'green']);
  f.ack();
  // The visit is one step to undo.
  f.click('undo');
  assert.deepEqual(f.changes(), [{ kind: 'remove', pageId: 'first', objectId: object.id }]);
  f.ack();
  f.pick('text');
  f.tap([400, 400]);
  f.click('remove');
  assert.ok(f.el('editor').hidden && f.el('selection').hidden);
  assert.equal(f.sent.length, 2);
});

test('the title of a frame has a size, a note chooses its own', async t => {
  const f = await open(t, frame, { ...note, x: 1100 });
  const sizes = f.el('selection').querySelector('.board-sizes');
  f.tap([600, 500], f.node('frame'));
  assert.equal(sizes.hidden, false);
  sizes.querySelector('[value="l"]').click();
  assert.deepEqual(f.changes()[0].fields, { size: 'l' });
  assert.equal(f.node('frame').dataset.size, 'l');
  f.ack();
  f.tap([1150, 250], f.node('note'));
  assert.equal(sizes.hidden, true);
});

test('stickers are stamped until another tool is chosen, picking one closes the list', async t => {
  const f = await open(t);
  f.pick('stick');
  assert.equal(f.el('popover').hidden, false);
  f.document.querySelector('.board-stickers button[value="well-done"]').click();
  assert.equal(f.el('popover').hidden, true);
  f.tap([500, 500]);
  f.ack();
  f.tap([1590, 10]);
  const { object } = f.changes()[0];
  assert.deepEqual([object.sticker, object.x, object.y], ['well-done', 1420, -41]);
  assert.match(f.node(object.id).textContent, /Well done!/);
  f.ack();
  // A moved badge keeps the colour of its words.
  f.pick('select');
  f.drag([[1300, 20], [1200, 200]], f.node(object.id));
  assert.equal(f.changes()[0].fields.x, 1320);
  assert.equal(f.node(object.id).firstElementChild.dataset.color, 'purple');
  f.pick('stick');
  f.key('Escape');
  f.key('Escape');
  assert.equal(f.toolButton('select').getAttribute('aria-pressed'), 'true');
});

test('keys leave typing, the exercise and other panels alone', async t => {
  const f = await open(t, word);
  const answer = f.document.createElement('input');
  f.document.getElementById('lesson-content').append(answer);
  f.tap([110, 110], f.node('word'));
  for (const target of [answer, f.el('editor'), f.document.getElementById('call-toggle')]) {
    for (const key of ['Delete', 'KeyP', 'KeyZ']) {
      target.dispatchEvent(new f.window.KeyboardEvent('keydown', { key, code: key, bubbles: true, ctrlKey: key === 'KeyZ' }));
    }
  }
  assert.deepEqual([f.shown(), f.sent.length], [['word'], 0]);
  assert.equal(f.toolButton('pen').getAttribute('aria-pressed'), 'false');
  // A letter is found by its place, so it works in the Russian layout as well.
  f.key('KeyP', { key: 'з' });
  assert.equal(f.toolButton('pen').getAttribute('aria-pressed'), 'true');
});

test('texts pasted one after another do not cover each other', async t => {
  const f = await open(t);
  function paste(text) {
    const event = new f.window.Event('paste', { bubbles: true, cancelable: true });
    event.clipboardData = { files: [], getData: type => type === 'text/plain' ? text : '' };
    f.document.body.dispatchEvent(event);
    f.ack();
    const { object } = f.changes()[0];
    return [object.text, object.x, object.y];
  }
  assert.deepEqual(['buy', 'see', 'eat'].map(paste), [['buy', 80, 80], ['see', 480, 80], ['eat', 880, 80]]);
});

test('the pointer follows the mouse, is sent at intervals and leaves nothing on the board', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await open(t, word);
  const points = () => f.sent.filter(message => message.type === 'board-point');
  f.press('pointermove', [100, 100], f.paper);
  t.mock.timers.runAll();
  assert.equal(points().length, 0);
  f.key('KeyL');
  f.press('pointermove', [100, 100], f.paper);
  f.press('pointermove', [200, 150], f.paper);
  assert.deepEqual([f.el('point').hidden, f.el('point').style.left, f.el('point').style.top], [false, '200px', '150px']);
  t.mock.timers.runAll();
  assert.deepEqual(points(), [{ type: 'board-point', pageId: 'first', x: 200, y: 150 }]);
  f.key('KeyV');
  t.mock.timers.runAll();
  assert.ok(f.el('point').hidden);
  assert.deepEqual(points().at(-1), { type: 'board-point' });
  assert.equal(f.sent.length, 2);
  // A finger is lifted after every touch, the class still has time to look.
  f.key('KeyL');
  f.tap([300, 300], undefined, { pointerType: 'touch' });
  f.press('pointerleave', [300, 300], f.paper, { pointerType: 'touch' });
  assert.ok(!f.el('point').hidden);
  t.mock.timers.runAll();
  assert.ok(f.el('point').hidden);
});

test('words take their highlighter and underline along, a line over several words stays', async t => {
  const mark = (id, x, length) => ({ id, kind: 'stroke', x, y: 210, points: [0, 0, length, 0], color: 'yellow', width: 40, marker: true, z: 9 });
  const pen = (id, y) => ({ id, kind: 'stroke', x: 620, y, points: [0, 0, 200, 0], color: 'ink', width: 8, z: 9 });
  const f = await open(t, note, mark('own', 620, 200), mark('long', 300, 900), pen('underline', 460), pen('far', 500));
  f.drag([[700, 300], [740, 310], [750, 320]], f.node('note'));
  assert.deepEqual(f.changes().map(change => [change.objectId, change.fields]),
    [['note', { x: 650, y: 220 }], ['own', { x: 670, y: 230 }], ['underline', { x: 670, y: 480 }]]);
});

test('every pasted copy is next to the earlier one, on a new sheet it keeps the place', async t => {
  const f = await open(t, note);
  const data = {};
  const clipboard = type => f.document.body.dispatchEvent(Object.assign(new f.window.Event(type, { bubbles: true, cancelable: true }),
    { clipboardData: { files: [], getData: key => data[key] ?? '', setData(key, value) { data[key] = value; } } }));
  const pasted = () => { clipboard('paste'); const { x, y } = f.changes().at(-1).object; f.ack(); return [x, y]; };
  f.tap([700, 300], f.node('note'));
  clipboard('copy');
  assert.deepEqual([pasted(), pasted()], [[624, 224], [648, 248]]);
  f.click('add');
  f.ack();
  assert.deepEqual(pasted(), [600, 200]);
  // Away from the original a copy comes to the middle of what the author sees.
  f.paper.dispatchEvent(Object.assign(new f.window.Event('wheel', { cancelable: true }), { deltaX: 5000, deltaY: 0, deltaMode: 0 }));
  assert.deepEqual([pasted(), pasted()], [[5380, 360], [5404, 384]]);
});

test('the late mouse press after a tap does not end typing', async t => {
  const f = await open(t);
  const press = () => f.paper.dispatchEvent(new f.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  assert.ok(press());
  f.pick('card');
  f.tap([300, 300], undefined, { pointerType: 'touch' });
  assert.ok(!f.el('editor').hidden && !press());
});

test('Enter finishes a card and only starts a new line elsewhere', async t => {
  const f = await open(t);
  const enter = init => f.el('editor').dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'Enter', cancelable: true, ...init }));
  f.tool('card');
  f.type('went');
  assert.ok(enter({ shiftKey: true }) && !f.el('editor').hidden);
  assert.ok(!enter() && f.el('editor').hidden);
  assert.equal(f.changes()[0].object.text, 'went');
  f.tool('text');
  assert.ok(enter() && !f.el('editor').hidden);
});

test('a class sees a draft until its result arrives, a lost draft disappears by itself', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t, 'student');
  f.reply(board(word));
  f.board.connect({ shared: true, view: { mode: 'board', pageId: 'first' } });
  await tick();
  const at = () => f.label()?.style.left;
  const set = x => ({ kind: 'set', pageId: 'first', objectId: 'word', fields: { x } });
  const draft = (...changes) => f.board.receive({ type: 'board-draft', author: 1, changes });
  const label = f.label();
  draft(set(300), { kind: 'put', pageId: 'first', object: { ...star, id: 'next' } }, { ...set(1), objectId: 'gone' });
  assert.equal(at(), '300px');
  f.board.receive({ type: 'board-changed', revision: 2, changes: [set(320)] });
  assert.equal(at(), '320px');
  assert.equal(f.label(), label);
  // Another object is still in the teacher's hand.
  assert.equal(f.el('sheet').children.length, 2);
  draft(set(500));
  assert.equal(at(), '500px');
  t.mock.timers.runAll();
  assert.equal(at(), '320px');
  draft(set(500));
  draft();
  assert.equal(at(), '320px');
  assert.deepEqual([f.sent, f.drafts], [[], []]);
});

test('a student has the same tools except the pointer and the sheets', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await openAs('student', t, word);
  assert.ok(!f.el('tools').hidden);
  for (const id of ['tool-point', 'add', 'remove-page', 'lock']) assert.ok(f.el(id).hidden, id);
  f.board.receive({ type: 'board-point', pageId: 'first', x: 10, y: 20 });
  f.key('KeyL');
  f.pick('pen');
  f.drag([[100, 100], [300, 100]]);
  assert.equal(f.changes()[0].object.kind, 'stroke');
  f.ack();
  f.pick('select');
  f.drag([[100, 100], [200, 150]], f.node('word'));
  assert.deepEqual(f.changes(), [{ kind: 'set', pageId: 'first', objectId: 'word', fields: { x: 200, y: 150 } }]);
  f.ack();
  f.click('undo');
  assert.deepEqual(f.changes()[0].fields, { x: 100, y: 100 });
  f.ack();
  t.mock.timers.runAll();
  assert.ok(f.sent.every(message => message.type === 'board-edit'));
  assert.equal(f.el('point').hidden, false, 'the pointer of the teacher stays');
  assert.equal(f.el('status').textContent, '');
});

test('the lock takes the tools away in the middle of a line together with everything not saved', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await openAs('student', t, word);
  f.collect();
  const lock = locked => f.board.receive({ type: 'board-lock', locked });
  f.pick('pen');
  f.drag([[100, 300], [300, 300]]);
  f.press('pointerdown', [100, 400]);
  f.press('pointermove', [200, 400], f.paper);
  assert.equal(f.shown().length, 3);
  lock(true);
  f.press('pointerup', [300, 400], f.paper);
  t.mock.timers.runAll();
  assert.deepEqual([f.shown(), f.sent, f.el('tools').hidden, f.mayLeave()], [['word'], [], true, true]);
  assert.equal(f.notices.length, 1);

  lock(false);
  f.drag([[100, 300], [300, 300]]);
  t.mock.timers.runAll();
  assert.equal(f.sent.length, 1);
  // The batch on its way was too late as well. The refusal comes after the lock and needs no explanation.
  lock(true);
  f.board.receive({ type: 'board-error', id: f.sent[0].id, error: 'Сейчас доску меняет только преподаватель.' });
  assert.deepEqual([f.shown(), f.el('status').textContent], [['word'], '']);
});

test('the lock that was closed while a student was offline drops the unsaved work on return', async t => {
  const f = await openAs('student', t, word);
  f.board.disconnect();
  f.board.connect({ shared: true, locked: false, view: null });
  await tick();
  f.collect();
  f.pick('pen');
  f.drag([[100, 300], [300, 300]]);
  f.board.disconnect();
  assert.equal(f.shown().length, 2);
  f.board.connect({ shared: true, locked: true, view: null });
  await tick();
  assert.deepEqual([f.shown(), f.sent, f.el('tools').hidden], [['word'], [], true]);
});

test('the teacher closes the lock and goes on drawing', async t => {
  const f = await openAs('teacher', t, word);
  f.click('lock');
  assert.deepEqual(f.sent.pop(), { type: 'board-lock', locked: true });
  assert.equal(f.el('lock').getAttribute('aria-pressed'), 'false', 'only the server knows whether it is closed');
  f.board.receive({ type: 'board-lock', locked: true });
  assert.equal(f.el('lock').getAttribute('aria-pressed'), 'true');
  f.pick('pen');
  f.drag([[100, 300], [300, 300]]);
  assert.equal(f.changes()[0].object.kind, 'stroke');
  f.ack();
  f.click('lock');
  assert.deepEqual(f.sent.at(-1), { type: 'board-lock', locked: false });
  assert.deepEqual(f.notices, []);
});

test('everybody draws at once: unfinished work is seen by its author and left alone by the tools of the others', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await open(t, word, star);
  const draft = (author, ...changes) => f.board.receive({ type: 'board-draft', author, changes });
  const line = id => ({ kind: 'put', pageId: 'first', object: { id, kind: 'stroke', x: 0, y: 700, points: [0, 0, 300, 0], color: 'ink', width: 8, z: 50 } });
  f.pick('pen');
  f.press('pointerdown', [100, 300]);
  f.press('pointermove', [200, 300], f.paper);
  draft(1, line('one'));
  draft(2, line('two'), { kind: 'remove', pageId: 'first', objectId: 'star' });
  assert.equal(f.shown().length, 4);
  draft(1);
  assert.ok(!f.shown().includes('one') && f.shown().includes('two'));
  f.press('pointerup', [300, 300], f.paper);
  assert.equal(f.changes().length, 1, 'only the own line is saved');
  f.ack();

  // The line of the other is not finished, and the star is being taken away.
  f.key('KeyA', { ctrlKey: true });
  f.key('Delete');
  assert.deepEqual(f.changes().map(change => change.objectId).filter(id => ['two', 'star'].includes(id)), []);
  f.ack();
  f.others(line('two'));
  f.key('KeyA', { ctrlKey: true });
  f.key('Delete');
  assert.ok(f.changes().some(change => change.objectId === 'two'));
});

test('the selection goes to the stash only where the class has one, a frame with everything on it', async t => {
  assert.ok((await open(t, word)).el('keep').hidden);
  const stashed = [];
  let allowed = false;
  const f = fixture(t, 'teacher', { saved: board(note, frame, star), options: { stash: { canSave: () => allowed, save: objects => stashed.push(objects.map(({ id }) => id)) } } });
  await f.open();
  f.select(f.el('sheet').querySelector('[data-id="note"]'));
  assert.ok(f.el('keep').hidden, 'the stash is locked');
  allowed = true;
  f.select(f.el('sheet').querySelector('[data-id="note"]'));
  assert.ok(!f.el('keep').hidden);
  f.click('stash');
  assert.deepEqual(stashed, [['note']]);
  assert.equal(f.sent.length, 0);
});

test('a free board stays open on its last sheet and shows it to the guests once it is read', async t => {
  const pages = ['first', 'second'].map(id => ({ id, objects: [] }));
  const place = { mode: 'board', attach() {}, show() {}, offer() {}, report() {} };
  const f = fixture(t, 'teacher', { saved: { revision: 1, pages }, options: { api: '/api/boards/key', place, startsOnLast: true } });
  f.el('sheet').closest('#board').hidden = false;
  f.board.connect({ shared: true, locked: false, view: null });
  assert.deepEqual(f.views, []);
  await tick();
  assert.deepEqual(f.requests, ['/api/boards/key/board?role=teacher']);
  assert.match(f.el('count').textContent, /^Лист 2 из 2$/);
  assert.deepEqual(f.views, [{ type: 'board-view', mode: 'board', pageId: 'second' }]);
});

test('a guest of a free board draws but adds no pictures', async t => {
  const f = fixture(t, 'student', { joined: { shared: true, locked: false, view: null }, options: { canAddImages: false } });
  await f.open();
  assert.ok(f.el('image').hidden);
  f.write('hello');
  assert.equal(f.sent.length, 1);
});
