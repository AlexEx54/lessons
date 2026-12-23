/* The eraser: it wipes the parts of lines it goes over or removes whole objects.
   Like every tool it answers a press with a gesture, see session-board-gestures.js. */
(() => {
  'use strict';

  const { newId, diff } = window.SessionBoardScene;
  const { between, overlap } = window.SessionBoardGeometry;
  const { bounds, erase: eraseInk } = window.SessionBoardInk;

  const STEP_PX = 5;

  // The places on the way from one point to another, the end included. A fast hand reports only a few.
  function path(from, to, step) {
    const count = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / step) || 1;
    return Array.from({ length: count }, (_, i) => ({
      x: from.x + (to.x - from.x) * (i + 1) / count,
      y: from.y + (to.y - from.y) * (i + 1) / count,
    }));
  }

  function create({ zoom, view, desk }) {
    // Only the pen and the highlighter are wiped. What is left of a line are ordinary lines, the first keeps its ID.
    function wipe(start, size) {
      const radius = zoom.toSheet(size / 2, 0).x - zoom.toSheet(0, 0).x;
      const before = desk.objects();
      let objects = before, last = start;
      const changes = () => diff([{ id: desk.pageId(), objects: before }], [{ id: desk.pageId(), objects }]);

      function wipeStroke(stroke, way) {
        const pieces = way.reduce((left, center) => left.flatMap(piece => eraseInk(piece, center, radius)), [stroke]);
        return pieces.map((piece, i) => i ? { ...piece, id: newId() } : piece);
      }
      function sweep(point) {
        const { x, y, w, h } = between(last, point);
        const area = { x: x - radius, y: y - radius, w: w + 2 * radius, h: h + 2 * radius };
        const way = path(last, point, radius / 2);
        objects = objects.flatMap(object =>
          object.kind === 'stroke' && overlap(area, bounds(object)) ? wipeStroke(object, way) : object);
        last = point;
        desk.preview(changes());
      }
      sweep(start);
      return { move: sweep, end: () => { desk.commit(changes()); } };
    }

    // The first touched object decides what a pass removes: lines or everything else, so wiping a highlight
    // keeps the words under it. Frames always stay, they lie under everything.
    function remove(event) {
      const removed = new Set();
      const kindOf = id => view.node(id).dataset.kind;
      const place = ({ clientX, clientY }) => ({ x: clientX, y: clientY });
      let last = place(event), lines = null;
      const changes = () => [...removed].map(objectId => ({ kind: 'remove', objectId }));

      function touch({ x, y }) {
        const id = document.elementsFromPoint(x, y).map(view.idAt).find(item =>
          item && kindOf(item) !== 'frame' && (lines === null || (kindOf(item) === 'stroke') === lines));
        if (!id) return;
        lines ??= kindOf(id) === 'stroke';
        removed.add(id);
      }
      function sweep(next) {
        const before = removed.size;
        path(last, place(next), STEP_PX).forEach(touch);
        last = place(next);
        if (removed.size > before) desk.preview(changes());
      }
      sweep(event);
      return { move: (_point, next) => sweep(next), end: () => { desk.commit(changes()); } };
    }

    return (start, event, { size, whole }) => whole ? remove(event) : wipe(start, size);
  }

  window.SessionBoardEraser = { create };
})();
