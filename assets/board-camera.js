/* The view of the endless field of a sheet: which part of it is in the frame and how large.
   The frame stands still. The camera moves and scales the layer with the objects under it.
   Here are the wheel, the trackpad and two fingers. One pointer moves the field as a gesture, see board-gestures.js. */
(() => {
  'use strict';

  const { HOME, LIMIT } = window.BoardScene;
  // By hand. A sheet that is too large for it is shown whole all the same, see `fit`.
  const MIN_SCALE = 0.1, MAX_SCALE = 4;
  // The view stays this near to the start. It is half of the limit of coordinates: nothing can be put beyond the limit,
  // and everything between the edges fits into one view.
  const EDGE = LIMIT / 2;
  // The dots lie on a grid of the field. Far away only every second, fourth… of them is left.
  const GRID = 40, MIN_GRID_PX = 18;
  // Free space around what the camera moves to, in pixels.
  const MARGIN_PX = 24;

  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

  // The shortest way along one axis to see all of an object, or to have it across the whole view when it is larger.
  function way(start, size, from, room) {
    const toStart = start - from, toEnd = start + size - from - room;
    return clamp(0, Math.min(toStart, toEnd), Math.max(toStart, toEnd));
  }

  // `onChange` hears about every new view, `onMove` only about those made by the viewer.
  function create(frame, { onChange, onMove }) {
    const layer = frame.querySelector('.board-canvas');
    // The field point in the top left corner of the frame and the pixels in one unit of the field.
    let x = 0, y = 0, scale = 1;
    let width = 0, height = 0;
    // The area the viewer chose last. A frame of another size shows it again, with a little more around it.
    let chosen = HOME;

    function paint() {
      const left = -x * scale, top = -y * scale;
      layer.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
      let grid = GRID * scale;
      while (grid < MIN_GRID_PX) grid *= 2;
      frame.style.backgroundSize = `${grid}px ${grid}px`;
      frame.style.backgroundPosition = `${left - grid / 2}px ${top - grid / 2}px`;
      // Lines and handles keep their size on the screen, see board.css.
      if (Number(frame.style.getPropertyValue('--board-scale')) !== scale) frame.style.setProperty('--board-scale', scale);
      onChange();
    }

    // Put the middle of the view on this point.
    function centre(middleX, middleY) {
      const w = width / scale, h = height / scale;
      x = clamp(middleX - w / 2, -EDGE, EDGE - w);
      y = clamp(middleY - h / 2, -EDGE, EDGE - h);
      paint();
    }

    // The visible part of the field, or the one that will be visible when the frame appears.
    const area = () => width ? { x, y, w: width / scale, h: height / scale } : chosen;

    // Show the whole area in the middle of the frame.
    function fit(box) {
      chosen = box;
      if (!width) return;
      // No view is larger than the field between its edges.
      scale = clamp(Math.min(width / box.w, height / box.h), Math.max(width, height) / LIMIT, MAX_SCALE);
      centre(box.x + box.w / 2, box.y + box.h / 2);
    }

    // From now on everything in the frame belongs to the chosen area.
    function chooseAll() {
      chosen = area();
      onMove();
    }

    function moveBy(dx, dy) {
      centre(x + dx + width / scale / 2, y + dy + height / scale / 2);
      chooseAll();
    }

    // From the screen to the units of the field.
    function toField(clientX, clientY) {
      const { left, top } = frame.getBoundingClientRect();
      return { x: x + (clientX - left) / scale, y: y + (clientY - top) / scale };
    }

    // Move the field so that its point lies at this place of the screen, like under a finger that holds it.
    function hold(point, clientX, clientY) {
      const now = toField(clientX, clientY);
      moveBy(point.x - now.x, point.y - now.y);
    }

    function zoomAt(value, point, clientX, clientY) {
      // From a smaller scale there is only the way back, without a jump.
      scale = clamp(value, Math.min(scale, MIN_SCALE), MAX_SCALE);
      hold(point, clientX, clientY);
    }

    function zoomBy(factor) {
      const { left, top } = frame.getBoundingClientRect();
      const clientX = left + width / 2, clientY = top + height / 2;
      zoomAt(scale * factor, toField(clientX, clientY), clientX, clientY);
    }

    // Move just enough to see the box.
    function reveal(box) {
      if (!width) return;
      const margin = MARGIN_PX / scale, view = area();
      const dx = way(box.x - margin, box.w + 2 * margin, view.x, view.w);
      const dy = way(box.y - margin, box.h + 2 * margin, view.y, view.h);
      if (dx || dy) moveBy(dx, dy);
    }

    // The observer also fires when a hidden board appears, before it is painted.
    new ResizeObserver(([{ borderBoxSize: [{ inlineSize, blockSize }] }]) => {
      if (!inlineSize) return;
      width = inlineSize;
      height = blockSize;
      fit(chosen);
    }).observe(frame, { box: 'border-box' });

    const camera = { fit, chooseAll, hold, moveBy, zoomAt, zoomBy, reveal, toField, area,
      get scale() { return scale; },
      get chosen() { return chosen; } };
    listenToWheel(frame, camera);
    listenToPinch(frame, camera);
    return camera;
  }

  // A wheel and two fingers on a trackpad move the field, with Ctrl or Cmd they scale it.
  function listenToWheel(frame, camera) {
    const LINE_PX = 16;

    frame.addEventListener('wheel', event => {
      event.preventDefault();
      const { clientX, clientY, deltaMode, shiftKey } = event;
      const unit = deltaMode === 0 ? 1 : deltaMode === 1 ? LINE_PX : frame.clientHeight;
      let dx = event.deltaX * unit, dy = event.deltaY * unit;
      // Chrome and Firefox report a trackpad pinch as a wheel with Ctrl.
      if (event.ctrlKey || event.metaKey) {
        // One notch of a mouse wheel is much larger than one step of a pinch.
        const factor = Math.exp(-clamp(dy, -30, 30) / 100);
        camera.zoomAt(camera.scale * factor, camera.toField(clientX, clientY), clientX, clientY);
        return;
      }
      // Some browsers leave it to the page to turn the wheel sideways with Shift.
      if (shiftKey && !dx) [dx, dy] = [dy, 0];
      camera.moveBy(dx / camera.scale, dy / camera.scale);
    }, { passive: false });
  }

  // Two fingers move and scale the field at once.
  function listenToPinch(frame, camera) {
    let pinch, gesture;

    function fingers([a, b]) {
      return {
        x: (a.clientX + b.clientX) / 2,
        y: (a.clientY + b.clientY) / 2,
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      };
    }
    function trackFingers({ touches }) {
      pinch = null;
      if (touches.length !== 2) return;
      const { x, y, distance } = fingers(touches);
      pinch = { scale: camera.scale, distance, point: camera.toField(x, y) };
    }
    for (const type of ['touchstart', 'touchend', 'touchcancel']) {
      frame.addEventListener(type, trackFingers, { passive: true });
    }
    frame.addEventListener('touchmove', event => {
      if (!pinch) return;
      event.preventDefault();
      const { x, y, distance } = fingers(event.touches);
      camera.zoomAt(pinch.scale * distance / pinch.distance, pinch.point, x, y);
    }, { passive: false });

    // Safari on a Mac has its own events for a trackpad pinch. On an iPhone they accompany the touches above.
    frame.addEventListener('gesturestart', event => {
      event.preventDefault();
      gesture = { scale: camera.scale, point: camera.toField(event.clientX, event.clientY) };
    });
    frame.addEventListener('gesturechange', event => {
      event.preventDefault();
      if (!pinch) camera.zoomAt(gesture.scale * event.scale, gesture.point, event.clientX, event.clientY);
    });
  }

  window.BoardCamera = { create };
})();
