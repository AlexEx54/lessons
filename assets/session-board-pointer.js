/* The teacher's pointer: a bright spot on the sheet that the class sees moving. Nobody keeps it. */
(() => {
  'use strict';

  const { WIDTH, HEIGHT } = window.SessionBoardScene;
  // The class sees the spot move about 20 times a second.
  const SEND_INTERVAL_MS = 50;
  // A lifted finger cannot keep pointing, so its spot stays long enough to be noticed.
  const TOUCH_MS = 2000;

  function create({ spot, send }) {
    // The place is on a certain sheet, a viewer can look at another one.
    let place = null, openPage, sendTimer, touchTimer;

    function paint() {
      spot.hidden = !place || place.pageId !== openPage;
      if (spot.hidden) return;
      spot.style.left = place.x + 'px';
      spot.style.top = place.y + 'px';
    }

    function show(next) {
      place = next;
      paint();
    }

    function point(next) {
      window.clearTimeout(touchTimer);
      if (!next && !place) return;
      show(next);
      sendTimer ??= window.setTimeout(() => {
        sendTimer = null;
        send({ type: 'board-point', ...place });
      }, SEND_INTERVAL_MS);
    }

    // The teacher's side: the spot follows the mouse or a finger while `active` allows it.
    function follow(canvas, { active, toSheet }) {
      function move(event) {
        // The second finger zooms the sheet.
        if (!active() || event.isPrimary === false) return;
        const { x, y } = toSheet(event.clientX, event.clientY);
        point({ pageId: openPage, x: Math.round(Math.min(Math.max(x, 0), WIDTH)), y: Math.round(Math.min(Math.max(y, 0), HEIGHT)) });
      }
      canvas.addEventListener('pointerdown', move);
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerleave', event => {
        if (event.pointerType === 'mouse') point(null);
        else touchTimer = window.setTimeout(point, TOUCH_MS, null);
      });
    }

    return { follow,
      hide: () => point(null),
      receive({ pageId, x, y }) { show(pageId ? { pageId, x, y } : null); },
      clear: () => show(null),
      setPage(pageId) { openPage = pageId; paint(); } };
  }

  window.SessionBoardPointer = { create };
})();
