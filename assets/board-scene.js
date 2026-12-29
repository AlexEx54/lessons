/* The content of a board: what its objects look like, what a change does to them and how two states differ.
   The browser applies changes here. The server checks objects with the same rules, but applies changes to the rows of
   its database, see applyChange in lib/board-store.js. A new kind of change belongs in both places.
   States are never modified in place, therefore an unchanged page or object keeps its identity. */
(function (root) {
  'use strict';

  // A sheet is an endless field. An empty one opens on this area, one unit is about a pixel of a large screen.
  // It is about as wide as high: the words stay readable in the column next to an exercise and on a phone.
  const HOME = { x: 0, y: 0, w: 1000, h: 960 };
  // Nobody gets that far, see EDGE in board-camera.js. The limit keeps the numbers and the messages short.
  const LIMIT = 100000;
  const MAX_PAGES = 20, MAX_OBJECTS = 3000, MAX_TEXT = 1000;
  const COLORS = ['ink', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'];

  const between = (min, max) => value => Number.isFinite(value) && value >= min && value <= max;
  const oneOf = list => value => list.includes(value);
  const matches = pattern => value => typeof value === 'string' && pattern.test(value);
  const validId = matches(/^[a-zA-Z0-9_-]{1,64}$/);

  const FIELDS = {
    x: between(-LIMIT, LIMIT),
    y: between(-LIMIT, LIMIT),
    w: between(1, LIMIT),
    h: between(1, LIMIT),
    // Objects with a larger number lie above the others.
    z: between(-1e6, 1e6),
    text: value => typeof value === 'string' && [...value].length <= MAX_TEXT,
    color: oneOf(COLORS),
    size: oneOf(['s', 'm', 'l']),
    // The line as x0, y0, x1, y1… from the corner of the stroke.
    points: value => Array.isArray(value) && value.length >= 2 && value.length % 2 === 0 && value.every(between(0, LIMIT)),
    width: between(1, 100),
    marker: value => value === true,
    // An emoji or the name of a sticker from board-stickers.js.
    sticker: matches(/^\S{1,32}$/u),
    asset: matches(/^[a-f0-9]{64}\.webp$/),
  };
  const KINDS = {
    text: { required: ['text'], optional: ['color', 'size', 'w'] },
    card: { required: ['text', 'color'], optional: ['size', 'w'] },
    note: { required: ['text', 'color', 'w', 'h'], optional: [] },
    frame: { required: ['text', 'color', 'w', 'h'], optional: ['size'] },
    stroke: { required: ['points', 'color', 'width'], optional: ['marker'] },
    sticker: { required: ['sticker', 'w'], optional: [] },
    image: { required: ['asset', 'w', 'h'], optional: [] },
  };
  // A note or a frame is there even without words, a label is not.
  const mayBeBlank = kind => kind === 'note' || kind === 'frame';
  // The size of the words can be chosen. A note finds it by itself.
  const hasTextSize = kind => KINDS[kind].optional.includes('size');

  function validFields(fields) {
    return Object.keys(fields).length > 0 &&
      Object.entries(fields).every(([key, value]) => Object.hasOwn(FIELDS, key) && FIELDS[key](value));
  }

  function validObject(object) {
    if (!object || !validId(object.id) || !Object.hasOwn(KINDS, object.kind)) return false;
    const { id, kind, ...fields } = object;
    const required = ['x', 'y', ...KINDS[kind].required], optional = ['z', ...KINDS[kind].optional];
    return required.every(key => key in fields) &&
      Object.keys(fields).every(key => required.includes(key) || optional.includes(key)) &&
      validFields(fields) && (!('text' in fields) || mayBeBlank(kind) || Boolean(fields.text.trim()));
  }

  // Frames lie under everything else, whatever was drawn first.
  const inOrder = objects => objects.toSorted((a, b) =>
    (a.kind !== 'frame') - (b.kind !== 'frame') || (a.z ?? 0) - (b.z ?? 0));

  function newId() {
    const values = root.crypto.getRandomValues(new Uint8Array(10));
    return Array.from(values, value => (value % 36).toString(36)).join('');
  }

  // Changes the objects of a sheet, a Map by their ID. A replaced object keeps its place among the others.
  function applyToObjects(objects, change) {
    if (change.kind === 'put') objects.set(change.object.id, change.object);
    else if (change.kind === 'remove') objects.delete(change.objectId);
    else objects.set(change.objectId, { ...objects.get(change.objectId), ...change.fields });
  }

  // The state after the changes. What they do not touch stays the same object, so it is not drawn or compared again.
  // A change of something that is already gone does nothing: its sheet or object was removed by another author.
  function apply(pages, changes) {
    let result = pages;
    // The changed sheets are put together once at the end: one drag may move every object of a large sheet.
    const changed = new Map();
    for (const change of changes) {
      const { kind, pageId } = change;
      const page = result.find(item => item.id === pageId);
      if (kind === 'add-page') {
        if (!page) result = [...result, { id: pageId, objects: [] }];
      } else if (kind === 'remove-page') {
        if (page) result = result.filter(item => item !== page);
        changed.delete(pageId);
      } else if (page) {
        const objects = changed.get(pageId) ?? new Map(page.objects.map(object => [object.id, object]));
        if (kind !== 'put' && !objects.has(change.objectId)) continue;
        applyToObjects(objects, change);
        changed.set(pageId, objects);
      }
    }
    if (!changed.size) return result;
    return result.map(page => changed.has(page.id) ? { ...page, objects: [...changed.get(page.id).values()] } : page);
  }

  // The next saved state, the same one for an already known revision, or null after a missed one.
  function advance(snapshot, { revision, changes }) {
    if (revision <= snapshot.revision) return snapshot;
    if (revision !== snapshot.revision + 1) return null;
    return { revision, pages: apply(snapshot.pages, changes) };
  }

  const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

  function diffObject(pageId, before, object) {
    if (before === object) return null;
    // `set` cannot take a field away, so such an object is written again as a whole.
    if (!before || before.kind !== object.kind || Object.keys(before).some(key => !(key in object))) {
      return { kind: 'put', pageId, object };
    }
    const changed = Object.entries(object).filter(([key, value]) => !same(before[key], value));
    return changed.length ? { kind: 'set', pageId, objectId: object.id, fields: Object.fromEntries(changed) } : null;
  }

  // The changes that turn one state into the other. New pages always come last.
  function diff(from, to) {
    const changes = from.filter(page => !to.some(item => item.id === page.id))
      .map(page => ({ kind: 'remove-page', pageId: page.id }));
    for (const page of to) {
      const source = from.find(item => item.id === page.id);
      if (source === page) continue;
      if (!source) changes.push({ kind: 'add-page', pageId: page.id });
      const before = new Map(source?.objects.map(object => [object.id, object]));
      const after = new Set(page.objects.map(object => object.id));
      for (const id of before.keys()) {
        if (!after.has(id)) changes.push({ kind: 'remove', pageId: page.id, objectId: id });
      }
      for (const object of page.objects) {
        const change = diffObject(page.id, before.get(object.id), object);
        if (change) changes.push(change);
      }
    }
    return changes;
  }

  const BoardScene = { HOME, LIMIT, MAX_PAGES, MAX_OBJECTS, MAX_TEXT, COLORS,
    validId, validFields, validObject, mayBeBlank, hasTextSize, inOrder, newId, apply, advance, diff };
  if (typeof module !== 'undefined' && module.exports) module.exports = BoardScene;
  else root.BoardScene = BoardScene;
})(typeof window !== 'undefined' ? window : globalThis);
