'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { toStroke, erase } = require('../assets/session-board-ink.js');
const { validObject } = require('../assets/session-board-scene.js');

const stroke = (points, width = 8) => ({ id: 'line', kind: 'stroke', ...toStroke(points), color: 'ink', width, z: 1 });
const ends = ({ x, y, points }) => [x + points[0], y + points[1], x + points.at(-2), y + points.at(-1)];
// Two points only, like a line drawn with Shift.
const straight = stroke([{ x: 100, y: 100 }, { x: 300, y: 100 }]);

test('the eraser cuts a line exactly at its edge, however far apart the points are', () => {
  // The middle of the line ends 10 + 4 from the centre, its round end reaches the eraser itself.
  assert.deepEqual(erase(straight, { x: 200, y: 100 }, 10).map(ends), [[100, 100, 186, 100], [214, 100, 300, 100]]);
  assert.deepEqual(erase(straight, { x: 100, y: 100 }, 10).map(ends), [[114, 100, 300, 100]]);
  assert.deepEqual(erase(straight, { x: 300, y: 100 }, 10).map(ends), [[100, 100, 286, 100]]);
  for (const piece of erase(straight, { x: 200, y: 100 }, 10)) {
    assert.ok(validObject(piece));
    assert.deepEqual([piece.color, piece.width, piece.z], ['ink', 8, 1]);
  }
});

test('a line the eraser does not touch stays the same object, its ink counts and not only its middle', () => {
  assert.equal(erase(straight, { x: 200, y: 115 }, 10)[0], straight);
  assert.equal(erase(straight, { x: 400, y: 100 }, 10)[0], straight);
  assert.equal(erase(straight, { x: 200, y: 113 }, 10).length, 2);
});

test('a dot and a line under the eraser disappear, no crumbs are left', () => {
  assert.deepEqual(erase(stroke([{ x: 50, y: 50 }]), { x: 55, y: 50 }, 10), []);
  assert.deepEqual(erase(stroke([{ x: 50, y: 50 }, { x: 60, y: 50 }]), { x: 55, y: 50 }, 10), []);
  // Three units would remain on the left.
  assert.deepEqual(erase(straight, { x: 117, y: 100 }, 10).map(ends), [[131, 100, 300, 100]]);
});

test('a line that comes back under the eraser falls into several pieces', () => {
  const zigzag = stroke([{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 130 }, { x: 100, y: 130 }]);
  assert.deepEqual(erase(zigzag, { x: 200, y: 115 }, 20).length, 3);
});

test('wiping a line step by step keeps the rest of its points in place', () => {
  const wave = stroke(Array.from({ length: 200 }, (_, i) => ({ x: 100 + i * 4, y: 300 + 40 * Math.sin(i / 8) })));
  let left = [wave];
  for (let x = 300; x <= 340; x += 2) left = left.flatMap(piece => erase(piece, { x, y: 300 }, 45));
  assert.equal(left.length, 2);
  const absolute = ({ x, y, points }) => points.map((value, i) => ((i % 2 ? y : x) + value).toFixed(1));
  const before = absolute(wave), [start, end] = left.map(absolute);
  // Only the cut ends are new.
  assert.deepEqual(start.slice(0, -4), before.slice(0, start.length - 4));
  assert.deepEqual(end.slice(4), before.slice(before.length - end.length + 4));
});
