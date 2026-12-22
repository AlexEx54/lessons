/* Boxes on the sheet: around several objects, of a dragged corner and what lies inside. */
(function (root) {
  'use strict';

  const { WIDTH, HEIGHT } = root.SessionBoardScene ?? require('./session-board-scene.js');

  function union(boxes) {
    const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
    const right = Math.max(...boxes.map(box => box.x + box.w)), bottom = Math.max(...boxes.map(box => box.y + box.h));
    return { x, y, w: right - x, h: bottom - y };
  }

  const between = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  // Whether the middle of the box lies in the area.
  function contains(area, { x, y, w, h }) {
    const middleX = x + w / 2, middleY = y + h / 2;
    return middleX >= area.x && middleX <= area.x + area.w && middleY >= area.y && middleY <= area.y + area.h;
  }

  const inside = (area, box) => box.x >= area.x && box.y >= area.y &&
    box.x + box.w <= area.x + area.w && box.y + box.h <= area.y + area.h;

  // The box after dragging one of its corners. `corner` is like 'top left', the opposite corner stays.
  function dragCorner(box, corner, point, { min, keepRatio }) {
    const left = corner.includes('left'), top = corner.includes('top');
    const anchorX = left ? box.x + box.w : box.x, anchorY = top ? box.y + box.h : box.y;
    const roomX = left ? anchorX : WIDTH - anchorX, roomY = top ? anchorY : HEIGHT - anchorY;
    let w = Math.min(Math.max(left ? anchorX - point.x : point.x - anchorX, min), roomX);
    let h = Math.min(Math.max(top ? anchorY - point.y : point.y - anchorY, min), roomY);
    if (keepRatio) {
      const scale = Math.min(Math.max(w / box.w, h / box.h), roomX / box.w, roomY / box.h);
      w = box.w * scale;
      h = box.h * scale;
    }
    return { x: left ? anchorX - w : anchorX, y: top ? anchorY - h : anchorY, w, h };
  }

  const SessionBoardGeometry = { union, between, overlap, contains, inside, dragCorner };
  if (typeof module !== 'undefined' && module.exports) module.exports = SessionBoardGeometry;
  else root.SessionBoardGeometry = SessionBoardGeometry;
})(typeof window !== 'undefined' ? window : globalThis);
