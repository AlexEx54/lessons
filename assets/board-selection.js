/* The selected objects: the frame around them, its handles and the panel with what can be done to them. */
(() => {
  'use strict';

  const { newId, hasTextSize } = window.BoardScene;
  const { union, contains, inside } = window.BoardGeometry;
  const Palettes = window.BoardPalettes;
  // An underline lies a little below its words, a circle goes a little around them.
  const LINE_REACH = 32;

  // `stash` keeps the selected words and pictures for the future, where the class has a place for them:
  // `save(objects)` puts them there, `canSave()` says whether this participant may do it now.
  function create({ camera, view, desk, edit, stash }) {
    const byId = id => document.getElementById('board-' + id);
    const outline = byId('outline'), panel = byId('selection');
    const colors = panel.querySelector('.board-colors'), sizes = panel.querySelector('.board-sizes');
    let ids = new Set();

    const objects = () => desk.objects().filter(object => ids.has(object.id));
    const single = () => ids.size === 1 ? objects()[0] : null;

    function set(next) {
      ids = new Set(next);
      refresh();
    }

    // A line belongs to what it marks when it hardly goes beyond its edges.
    function marks(stroke, area) {
      const reach = Math.max(stroke.width, LINE_REACH);
      return inside({ x: area.x - reach, y: area.y - reach, w: area.w + 2 * reach, h: area.h + 2 * reach }, view.bounds(stroke));
    }

    // A frame takes along everything that lies on it, other objects only the lines that mark them.
    function withContents() {
      const chosen = objects().filter(object => object.kind !== 'stroke').map(object => ({ kind: object.kind, area: view.bounds(object) }));
      return desk.objects().filter(object => ids.has(object.id) || chosen.some(({ kind, area }) =>
        kind === 'frame' ? contains(area, view.bounds(object)) : object.kind === 'stroke' && marks(object, area)));
    }

    // The box around everything that goes with the selection.
    const box = () => union(withContents().map(view.bounds));

    // Every palette has its own shades: ink for lines and text, light ones for paper.
    function paletteOf(chosen) {
      const names = new Set(chosen.map(object => Palettes.of(object)));
      return names.size === 1 ? [...names][0] : null;
    }

    function refresh() {
      const known = new Set(desk.objects().map(object => object.id));
      ids = new Set([...ids].filter(id => known.has(id)));
      const chosen = objects();
      outline.hidden = panel.hidden = !chosen.length || !desk.editable();
      if (outline.hidden) return;

      const box = union(chosen.map(view.bounds));
      const one = single();
      outline.dataset.handles = !one ? 'none' : one.kind === 'text' || one.kind === 'card' ? 'side' : 'corners';
      Object.assign(outline.style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' });

      const palette = paletteOf(chosen);
      Palettes.fill(colors, palette, chosen[0].color ?? 'ink');
      sizes.hidden = !chosen.every(object => hasTextSize(object.kind));
      for (const button of sizes.children) {
        button.setAttribute('aria-pressed', String(chosen.every(object => (object.size ?? 'm') === button.value)));
      }
      byId('edit').hidden = !one || !('text' in one);
      byId('keep').hidden = !stash?.canSave();
      placePanel(box);
    }

    // Over the selection, or under it when there is no room, always inside the visible part of the field.
    function placePanel(box) {
      const { scale } = camera, area = camera.area();
      const left = area.x, right = area.x + area.w, top = area.y, bottom = area.y + area.h;
      const height = panel.offsetHeight / scale, half = panel.offsetWidth / scale / 2, gap = 14 / scale;
      const above = box.y - gap - height, below = box.y + box.h + gap;
      const y = above >= top ? above : below + height <= bottom ? below : Math.max(box.y, top) + gap;
      const x = Math.max(Math.min(box.x + box.w / 2, right - half), left + half);
      Object.assign(panel.style, { left: x + 'px', top: y + 'px' });
    }

    // Typing goes on in the new colour or size.
    function restyle(fields) {
      if (desk.typing()) desk.changeTyped(fields);
      else desk.commit(objects().map(({ id }) => ({ kind: 'set', objectId: id, fields })));
    }

    function remove() {
      const removed = [...ids];
      set([]);
      desk.commit(removed.map(objectId => ({ kind: 'remove', objectId })));
    }

    // Put copies on top of the sheet and select them.
    function add(copies) {
      const top = desk.top();
      const added = copies.map((object, index) => ({ ...object, id: newId(), z: top + index }));
      if (!desk.commit(added.map(object => ({ kind: 'put', object })))) return;
      set(added.map(object => object.id));
      camera.reveal(union(objects().map(view.bounds)));
    }

    function shifted(chosen, dx, dy) {
      return chosen.map(object => ({ ...object,
        x: Math.round((object.x + dx) * 10) / 10,
        y: Math.round((object.y + dy) * 10) / 10 }));
    }

    const duplicate = () => add(shifted(withContents(), 24, 24));

    function nudge(dx, dy) {
      desk.commit(shifted(withContents(), dx, dy).map(object => ({ kind: 'put', object })));
    }

    function reorder(toFront) {
      const edge = toFront ? desk.top() : desk.bottom() - ids.size;
      desk.commit(objects().map(({ id }, index) => ({ kind: 'set', objectId: id, fields: { z: edge + index } })));
    }

    // Keep the focus where it was, so that a click does not end typing before the button works.
    panel.addEventListener('pointerdown', event => event.preventDefault());
    panel.addEventListener('mousedown', event => event.preventDefault());
    panel.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.color) return restyle({ color: button.dataset.color });
      if (button.parentElement === sizes) return restyle({ size: button.value });
      desk.finishTyping();
      if (!ids.size) return;
      ({
        'board-stash': () => stash.save(withContents()),
        'board-edit': () => edit(single()),
        'board-duplicate': duplicate,
        'board-front': () => reorder(true),
        'board-back': () => reorder(false),
        'board-remove': remove,
      })[button.id]?.();
    });

    return {
      set, refresh, objects, withContents, box, shifted, remove, add, duplicate, nudge, single,
      has: id => ids.has(id),
      clear: () => { if (ids.size) set([]); },
      toggle(id) { set(ids.has(id) ? [...ids].filter(item => item !== id) : [...ids, id]); },
      get size() { return ids.size; },
    };
  }

  window.BoardSelection = { create };
})();
