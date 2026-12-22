/* The enlarged view of the board sheet: the button, a pinch, Ctrl with the wheel and dragging with a mouse.
   The scale is the one at which the whole sheet fits the frame, multiplied by the viewer's own zoom.
   Moving around the enlarged sheet is ordinary scrolling of the frame. */
(() => {
  'use strict';

  const { WIDTH, HEIGHT } = window.SessionBoardScene;
  const { overlap } = window.SessionBoardGeometry;
  const MAX_ZOOM = 4;

  // `canDrag` tells whether a mouse may move the sheet by this event, `onChange` hears about every new scale.
  function create(frame, { onChange, canDrag }) {
    const canvas = frame.querySelector('.board-canvas');
    let fit = 1, zoom = 1;
    // The last seen view: the sheet point in the corner of the frame and the frame width it belongs to.
    let corner = { x: 0, y: 0 }, width;

    // From the screen to the sheet's own units.
    function toSheet(x, y) {
      const rect = canvas.getBoundingClientRect();
      return { x: (x - rect.left) / rect.width * WIDTH, y: (y - rect.top) / rect.height * HEIGHT };
    }

    function set(value) {
      zoom = Math.min(Math.max(value, 1), MAX_ZOOM);
      frame.style.setProperty('--board-zoom', zoom);
      onChange(zoom > 1);
    }

    function remember() {
      const { left, top } = frame.getBoundingClientRect();
      corner = toSheet(left, top);
    }

    // Scroll the given point of the sheet to the given place of the screen.
    function show(point, x, y) {
      const now = toSheet(x, y);
      frame.scrollLeft += (point.x - now.x) * fit * zoom;
      frame.scrollTop += (point.y - now.y) * fit * zoom;
      remember();
    }

    // The visible part of the sheet.
    function area() {
      const { left, top } = frame.getBoundingClientRect();
      const start = toSheet(left, top), end = toSheet(left + frame.clientWidth, top + frame.clientHeight);
      const x = Math.max(start.x, 0), y = Math.max(start.y, 0);
      return { x, y, w: Math.min(end.x, WIDTH) - x, h: Math.min(end.y, HEIGHT) - y };
    }

    // Move an enlarged sheet to the box when nothing of it is in sight.
    function reveal(box) {
      if (zoom === 1 || overlap(area(), box)) return;
      const { left, top } = frame.getBoundingClientRect();
      show({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, left + frame.clientWidth / 2, top + frame.clientHeight / 2);
    }

    // Keep the point under the fingers or the cursor.
    function zoomAt(value, point, x, y) {
      set(value);
      show(point, x, y);
    }

    // The observer also fires when a hidden board appears, before it is painted.
    new ResizeObserver(([{ borderBoxSize: [{ inlineSize, blockSize }] }]) => {
      if (!inlineSize) return;
      fit = Math.min(inlineSize / WIDTH, blockSize / HEIGHT);
      width = frame.offsetWidth;
      frame.style.setProperty('--board-fit', fit);
      const { left, top } = frame.getBoundingClientRect();
      show(corner, left, top);
      onChange(zoom > 1);
    }).observe(frame, { box: 'border-box' });

    // In a resized frame the browser may scroll the old scale before the observer runs. That is not a new view.
    frame.addEventListener('scroll', () => { if (frame.offsetWidth === width) remember(); }, { passive: true });

    const view = { get zoom() { return zoom; }, toSheet, show, zoomAt };
    listenToPinch(frame, view);
    listenToMouse(frame, canvas, view, canDrag);

    return { toSheet, area, reveal, set, toggle: () => set(zoom > 1 ? 1 : 2), get enlarged() { return zoom > 1; } };
  }

  function listenToPinch(frame, view) {
    let pinch, gesture;

    // Chrome and Firefox report a trackpad pinch as a wheel with Ctrl.
    frame.addEventListener('wheel', event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      // One notch of a mouse wheel is much larger than one step of a pinch.
      const delta = Math.min(Math.max(event.deltaY, -30), 30);
      const { clientX: x, clientY: y } = event;
      view.zoomAt(view.zoom * Math.exp(-delta / 100), view.toSheet(x, y), x, y);
    }, { passive: false });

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
      pinch = { zoom: view.zoom, distance, point: view.toSheet(x, y) };
    }
    for (const type of ['touchstart', 'touchend', 'touchcancel']) {
      frame.addEventListener(type, trackFingers, { passive: true });
    }
    frame.addEventListener('touchmove', event => {
      if (!pinch) return;
      event.preventDefault();
      const { x, y, distance } = fingers(event.touches);
      view.zoomAt(pinch.zoom * distance / pinch.distance, pinch.point, x, y);
    }, { passive: false });

    // Safari on a Mac has its own events for a trackpad pinch. On an iPhone they accompany the touches above.
    frame.addEventListener('gesturestart', event => {
      event.preventDefault();
      gesture = { zoom: view.zoom, point: view.toSheet(event.clientX, event.clientY) };
    });
    frame.addEventListener('gesturechange', event => {
      event.preventDefault();
      if (!pinch) view.zoomAt(gesture.zoom * event.scale, gesture.point, event.clientX, event.clientY);
    });
  }

  // A mouse drags an enlarged sheet by its empty space or the spare room below it.
  // Fingers and trackpads scroll it by themselves.
  function listenToMouse(frame, canvas, view, canDrag) {
    const empty = [canvas, canvas.querySelector('#board-sheet')];
    let drag, dragged = false;

    frame.addEventListener('pointerdown', event => {
      dragged = false;
      if (view.zoom === 1 || event.pointerType !== 'mouse' || event.button || !empty.includes(event.target) || !canDrag(event)) return;
      const { clientX: x, clientY: y } = event;
      drag = { x, y, point: view.toSheet(x, y) };
      // The browser would scroll the frame after an existing selection.
      window.getSelection().removeAllRanges();
    });
    function drop() {
      drag = null;
      frame.classList.remove('board-dragging');
    }
    frame.addEventListener('pointermove', event => {
      // The button can be released where the frame does not see it, for example over a context menu.
      if (!event.buttons) drop();
      if (!drag) return;
      const { clientX: x, clientY: y } = event;
      if (!dragged) {
        // A hand may tremble during a click.
        if (Math.hypot(x - drag.x, y - drag.y) < 4) return;
        dragged = true;
        frame.setPointerCapture(event.pointerId);
        frame.classList.add('board-dragging');
      }
      view.show(drag.point, x, y);
    });
    frame.addEventListener('pointerup', drop);
    frame.addEventListener('pointercancel', drop);
    frame.addEventListener('selectstart', event => { if (drag) event.preventDefault(); });
    // The end of a drag is not a click on the sheet. A click from the keyboard has no detail.
    frame.addEventListener('click', event => { if (dragged && event.detail) event.stopPropagation(); }, true);
  }

  window.SessionBoardZoom = { create };
})();
