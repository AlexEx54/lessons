/* Lines of the pen and the highlighter: from the points of a moving hand to a stored stroke and its outline. */
(function (root) {
  'use strict';

  // A stroke with so many points fits into one 8 KB message of the socket, however far it goes.
  const MAX_POINTS = 440;
  const round = value => Math.round(value * 10) / 10;

  // Keep the points at least `gap` apart and always the last one.
  function thin(points, gap) {
    const kept = [points[0]];
    for (const point of points) {
      const last = kept.at(-1);
      if (Math.hypot(point.x - last.x, point.y - last.y) >= gap) kept.push(point);
    }
    const end = points.at(-1);
    if (kept.at(-1) !== end) kept.push(end);
    return kept;
  }

  // The stored fields of a stroke. An extremely long line keeps fewer points.
  function toStroke(points) {
    let kept = thin(points, 3);
    for (let gap = 5; kept.length > MAX_POINTS; gap *= 1.5) kept = thin(kept, gap);
    const x = round(Math.min(...kept.map(point => point.x)));
    const y = round(Math.min(...kept.map(point => point.y)));
    return { x, y, points: kept.flatMap(point => [round(Math.max(point.x - x, 0)), round(Math.max(point.y - y, 0))]) };
  }

  // A smooth curve through the middles between neighbouring points, in the units of the field.
  function outline({ x: left, y: top, points: local }) {
    const points = local.map((value, i) => round(value + (i % 2 ? top : left)));
    let path = `M${points[0]} ${points[1]}`;
    // A dot is a line of no length with round ends.
    if (points.length === 2) return path + 'h0.01';
    for (let i = 2; i < points.length - 2; i += 2) {
      const [x, y, nextX, nextY] = points.slice(i, i + 4);
      path += `Q${x} ${y} ${round((x + nextX) / 2)} ${round((y + nextY) / 2)}`;
    }
    return path + `L${points.at(-2)} ${points.at(-1)}`;
  }

  // The box around the ink itself, not only around the middle of the line.
  function bounds({ x, y, points, width }) {
    let right = 0, bottom = 0;
    for (let i = 0; i < points.length; i += 2) {
      right = Math.max(right, points[i]);
      bottom = Math.max(bottom, points[i + 1]);
    }
    return { x: x - width / 2, y: y - width / 2, w: right + width, h: bottom + width };
  }

  // The parts of a line of points outside a circle, or null when the circle does not reach it.
  function outside(points, { x, y }, radius) {
    const parts = [];
    let part = [], cut = false;
    function split() {
      if (part.length) parts.push(part);
      part = [];
      cut = true;
    }
    if (Math.hypot(points[0].x - x, points[0].y - y) < radius) cut = true;
    else part.push(points[0]);
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1], to = points[i];
      const dx = to.x - from.x, dy = to.y - from.y, fromX = from.x - x, fromY = from.y - y;
      const at = share => ({ x: from.x + dx * share, y: from.y + dy * share });
      // The line enters and leaves the circle where |from + share * (to - from)| equals the radius.
      const a = dx * dx + dy * dy, b = fromX * dx + fromY * dy;
      const root = Math.sqrt(b * b - a * (fromX * fromX + fromY * fromY - radius * radius));
      const enter = (-b - root) / a, leave = (-b + root) / a;
      // Without a root there is no number to compare: the line passes the circle by.
      if (!(leave > 0 && enter < 1)) { part.push(to); continue; }
      if (enter > 0) part.push(at(enter));
      split();
      if (leave < 1) part.push(at(leave), to);
    }
    if (part.length) parts.push(part);
    return cut ? parts : null;
  }

  const lengthOf = points => points.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - points[i].x, point.y - points[i].y), 0);

  // What a round eraser leaves of a stroke: the same stroke when it does not touch the ink, otherwise its pieces.
  function erase(stroke, center, radius) {
    const { x, y, points, width } = stroke;
    const line = [];
    for (let i = 0; i < points.length; i += 2) line.push({ x: x + points[i], y: y + points[i + 1] });
    // The new ends are round as well, so the middle of the line ends half a width before the eraser.
    const parts = outside(line, center, radius + width / 2);
    if (!parts) return [stroke];
    // A tiny piece would stay as a dot.
    return parts.filter(part => lengthOf(part) >= width / 2).map(part => ({ ...stroke, ...toStroke(part) }));
  }

  const BoardInk = { toStroke, outline, bounds, erase };
  if (typeof module !== 'undefined' && module.exports) module.exports = BoardInk;
  else root.BoardInk = BoardInk;
})(typeof window !== 'undefined' ? window : globalThis);
