/* Lines of the pen and the highlighter: from the points of a moving hand to a stored stroke and its outline. */
(function (root) {
  'use strict';

  // A stroke with so many points still fits into one 8 KB message of the lesson socket.
  const MAX_POINTS = 500;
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

  // A smooth curve through the middles between neighbouring points.
  function outline(points) {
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

  const SessionBoardInk = { toStroke, outline, bounds };
  if (typeof module !== 'undefined' && module.exports) module.exports = SessionBoardInk;
  else root.SessionBoardInk = SessionBoardInk;
})(typeof window !== 'undefined' ? window : globalThis);
