'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { createDocument } = require('./helpers/lesson-dom');
const { kinds, createScene } = require('../assets/class-celebrations.js');

// A canvas that draws nothing but is as strict as a real one: broken numbers and negative radii fail.
const RADII = { arc: [2], ellipse: [2, 3], arcTo: [4], createRadialGradient: [2, 5] };
function strictContext() {
  const calls = [], rects = [], stack = [];
  const target = { globalAlpha: 1, save() { stack.push(target.globalAlpha); }, restore() { assert.ok(stack.length, 'restore without save'); target.globalAlpha = stack.pop(); } };
  const context = new Proxy(target, {
    get(_, name) {
      if (name in target) return target[name];
      return (...args) => {
        calls.push(name);
        if (name === 'fillRect') rects.push(args);
        for (const value of args) if (typeof value !== 'string' && typeof value !== 'object') assert.ok(Number.isFinite(value), `${name}(${args})`);
        for (const index of RADII[name] || []) assert.ok(args[index] >= 0, `${name}(${args})`);
        if (name.startsWith('create')) return { addColorStop() {} };
      };
    },
  });
  return { context, calls, rects, depth: () => stack.length };
}

function fixture({ role = 'teacher', reducedMotion = false } = {}) {
  const document = createDocument(), sent = [], celebrated = [], timers = [], frames = [], listeners = {}, played = [], snowfalls = [];
  const byId = id => document.getElementById(id);
  const canvas = byId('lesson-effects-layer');
  const { context } = strictContext();
  canvas.getContext = () => context;
  // Mirrors the initial markup in lesson-editor.html.
  for (const id of ['lesson-effects-layer', 'lesson-effects']) byId(id).hidden = true;
  let now = 0;
  const window = {
    innerWidth: 1200, innerHeight: 800, devicePixelRatio: 3,
    matchMedia: () => ({ matches: reducedMotion }),
    addEventListener(name, listener) { listeners[name] = listener; },
    requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
    setTimeout(callback, delay) { timers.push({ callback, delay }); },
    ClassCelebrations: { kinds, createScene(kind, ...size) { played.push(kind); return createScene(kind, ...size); } },
    ClassSnowfall: { createSnowfall() {
      const snowfall = { stopped: false, done: false, sizes: [], draw() {}, resize(...size) { snowfall.sizes.push(size); }, pointAt() {}, stop() { snowfall.stopped = true; }, finished: () => snowfall.done };
      snowfalls.push(snowfall);
      return snowfall;
    } },
  };
  vm.runInNewContext(fs.readFileSync('assets/class-effects.js', 'utf8'), { window, document, performance: { now: () => now } });
  const effects = window.ClassEffects.create({ role, send: message => sent.push({ ...message }), onCelebrate: () => celebrated.push(true) });
  return { effects, sent, celebrated, timers, frames, listeners, played, snowfalls, canvas, buttons: byId('lesson-effects'), celebrate: byId('lesson-celebrate'), snow: byId('lesson-snow'),
    frame(ms = 16) { now += ms; frames.splice(0).forEach(callback => callback(now)); } };
}

test('every celebration draws from start to end on a phone and on a wide screen', () => {
  assert.deepEqual(kinds, ['fireworks', 'confetti', 'balloons', 'stars', 'trophy']);
  for (const kind of kinds) for (const [width, height] of [[360, 640], [1440, 900], [2560, 1300]]) {
    const scene = createScene(kind, width, height), { context, calls, rects, depth } = strictContext();
    assert.ok(scene.duration >= 4 && scene.duration <= 7, `${kind} lasts ${scene.duration}`);
    for (let t = 0; t < scene.duration; t += .04) scene.draw(context, t);
    scene.draw(context, scene.duration);
    assert.ok(calls.length > 1000, kind);
    assert.equal(depth(), 0, `${kind} leaves the canvas as it was`);
    assert.ok(rects.every(([, , w, h]) => w < width && h < height), `${kind} keeps the lesson in sight`);
  }
});

test('snow falls, grows a drift, avoids the pointer and melts away after a stop', () => {
  const document = { createElement: () => ({ getContext: () => strictContext().context }) }, window = {};
  vm.runInNewContext(fs.readFileSync('assets/class-snowfall.js', 'utf8'), { window, document });
  const snowfall = window.ClassSnowfall.createSnowfall(1200, 800), { context, calls, depth } = strictContext();
  snowfall.pointAt(600, 400);
  for (let i = 0; i < 400; i++) snowfall.draw(context, .05);
  snowfall.resize(400, 700);
  snowfall.draw(context, .05);
  assert.ok(calls.includes('drawImage'));
  assert.equal(depth(), 0);
  assert.equal(snowfall.finished(), false);
  snowfall.stop();
  assert.equal(snowfall.finished(), false);
  for (let i = 0; i < 40; i++) snowfall.draw(context, .05);
  assert.equal(snowfall.finished(), true);
});

test('only the teacher gets the buttons, and only while connected', () => {
  const student = fixture({ role: 'student' });
  student.effects.setConnected(true);
  assert.equal(student.buttons.hidden, true);
  const teacher = fixture();
  assert.equal(teacher.buttons.hidden, false);
  assert.equal(teacher.celebrate.disabled, true);
  teacher.effects.setConnected(true);
  assert.equal(teacher.celebrate.disabled, false);
  assert.equal(teacher.snow.disabled, false);
  teacher.effects.setConnected(false);
  assert.equal(teacher.snow.disabled, true);
});

test('a celebration plays here, goes to the class and locks the button until it ends', () => {
  const f = fixture();
  f.effects.setConnected(true);
  f.celebrate.click();
  assert.deepEqual(f.sent, [{ type: 'celebrate', kind: f.played[0] }]);
  assert.equal(f.celebrated.length, 1);
  assert.equal(f.canvas.hidden, false);
  // The canvas is capped below the screen's own density.
  assert.deepEqual([f.canvas.width, f.canvas.height], [1800, 1200]);
  f.celebrate.click();
  assert.equal(f.sent.length, 1);
  f.timers[0].callback();
  assert.equal(f.celebrate.disabled, false);
  f.frame();
  f.frame(8000);
  // Nothing left to draw: no more frames and no canvas over the page.
  assert.equal(f.frames.length, 0);
  assert.equal(f.canvas.hidden, true);
});

test('all five celebrations come up before one repeats, never the same twice in a row', () => {
  for (let run = 0; run < 30; run++) {
    const f = fixture();
    f.effects.setConnected(true);
    for (let i = 0; i < 15; i++) { f.celebrate.click(); f.timers.at(-1).callback(); }
    for (let i = 0; i < 15; i += 5) assert.deepEqual(f.played.slice(i, i + 5).sort(), [...kinds].sort());
    f.played.forEach((kind, i) => assert.notEqual(kind, f.played[i + 1]));
  }
});

test('the student plays a received celebration and ignores an unknown one', () => {
  const f = fixture({ role: 'student' });
  f.effects.receive({ type: 'celebrate', kind: 'unknown' });
  assert.deepEqual(f.played, []);
  f.effects.receive({ type: 'celebrate', kind: 'balloons' });
  assert.deepEqual(f.played, ['balloons']);
  assert.deepEqual(f.sent, []);
});

test('snow follows the server: the button asks, the message starts and stops it', () => {
  const f = fixture();
  f.effects.setConnected(true);
  f.effects.receive({ type: 'snow', on: false });
  assert.equal(f.snowfalls.length, 0);
  f.snow.click();
  assert.deepEqual(f.sent, [{ type: 'snow', on: true }]);
  assert.equal(f.snowfalls.length, 0);
  f.effects.receive({ type: 'snow', on: true });
  // A reconnect repeats the state; the snow just goes on.
  f.effects.receive({ type: 'snow', on: true });
  assert.equal(f.snowfalls.length, 1);
  assert.equal(f.snow.getAttribute('aria-pressed'), 'true');
  f.listeners.resize();
  assert.deepEqual(f.snowfalls[0].sizes, [[1200, 800]]);
  f.snow.click();
  assert.deepEqual(f.sent[1], { type: 'snow', on: false });
  f.effects.receive({ type: 'snow', on: false });
  assert.equal(f.snowfalls[0].stopped, true);
  f.frame();
  assert.equal(f.canvas.hidden, false);
  f.snowfalls[0].done = true;
  f.frame();
  assert.equal(f.canvas.hidden, true);
});

test('reduced motion shows one still picture and no snow, while the class still gets both', () => {
  const f = fixture({ reducedMotion: true });
  f.effects.setConnected(true);
  f.celebrate.click();
  assert.ok(kinds.includes(f.sent[0].kind));
  assert.deepEqual(f.played, ['trophy']);
  f.frame(250);
  assert.equal(f.canvas.style.opacity, '0.5');
  f.frame(5000);
  assert.equal(f.canvas.style.opacity, '');
  f.effects.receive({ type: 'snow', on: true });
  assert.equal(f.snowfalls.length, 0);
  assert.equal(f.snow.getAttribute('aria-pressed'), 'true');
});
