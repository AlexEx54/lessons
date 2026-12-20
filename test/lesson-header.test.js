'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const BRAND_WIDTH = 300;
// A header whose geometry follows its density the way the grid does: the title column
// gets what the brand and the actions leave, and below 980px the actions drop to their own row.
function fixture({ width = 1920, full = 780, compact = 520, withHeader = true } = {}) {
  const layout = { width, full, compact };
  const header = { dataset: {}, querySelector: selector => parts[selector] };
  const stacked = () => layout.width <= 980;
  const actionsWidth = () => header.dataset.density === 'compact' ? layout.compact : layout.full;
  const parts = {
    '.lesson-identity': { getBoundingClientRect: () => stacked()
      ? { width: layout.width - BRAND_WIDTH, top: 0, bottom: 50 }
      : { width: layout.width - BRAND_WIDTH - actionsWidth(), top: 0, bottom: 88 } },
    '.lesson-header__actions': { getBoundingClientRect: () => ({ top: stacked() ? 62 : 17 }) },
  };
  const frames = [], observed = [];
  let notify;
  const context = {
    document: { querySelector: selector => withHeader && selector === '.lesson-header' ? header : null },
    ResizeObserver: class {
      constructor(callback) { notify = callback; }
      observe(element) { observed.push(element); }
    },
    requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
  };
  vm.runInNewContext(fs.readFileSync('assets/lesson-header.js', 'utf8'), context);
  return {
    header, layout, frames, observed, parts,
    resize(changes) { Object.assign(layout, changes); notify([]); },
    flush() { frames.splice(0).forEach(callback => callback()); },
  };
}

test('keeps labels while the title column has room', () => {
  assert.equal(fixture({ width: 1920 }).header.dataset.density, 'full');
});

test('collapses to icons when labels would squeeze the title', () => {
  assert.equal(fixture({ width: 1280 }).header.dataset.density, 'compact');
});

test('stays icon-only when the actions sit on their own row', () => {
  assert.equal(fixture({ width: 900, full: 300 }).header.dataset.density, 'compact');
});

test('re-measures once per frame when the header or its buttons change size', () => {
  const f = fixture({ width: 1480, full: 700 });
  assert.deepEqual(f.observed, [f.header, f.parts['.lesson-header__actions']]);
  assert.equal(f.header.dataset.density, 'full');
  f.resize({ full: 986 });
  f.resize({});
  assert.equal(f.frames.length, 1);
  f.flush();
  assert.equal(f.header.dataset.density, 'compact');
  // The compact title column is wide enough, yet the result must not flip back.
  f.resize({});
  f.flush();
  assert.equal(f.header.dataset.density, 'compact');
  f.resize({ full: 700 });
  f.flush();
  assert.equal(f.header.dataset.density, 'full');
});

test('does nothing on a page without the lesson header', () => {
  const f = fixture({ withHeader: false });
  assert.equal(f.header.dataset.density, undefined);
  assert.equal(f.observed.length, 0);
});

test('both lesson header pages load the script once, deferred', () => {
  for (const page of ['lesson-editor.html', 'lesson-template-editor.html']) {
    const tags = fs.readFileSync(page, 'utf8').match(/<script[^>]*lesson-header\.js[^>]*>/g) || [];
    assert.deepEqual(tags, ['<script src="/assets/lesson-header.js" defer>'], page);
  }
});
