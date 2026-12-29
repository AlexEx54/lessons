/* Keys and the clipboard on the open board. Letters are read by their place, so they work in any layout. */
(() => {
  'use strict';

  const { newId, validObject } = window.BoardScene;
  const { overlap } = window.BoardGeometry;
  const TOOL_KEYS = { KeyV: 'select', KeyL: 'point', KeyP: 'pen', KeyH: 'marker', KeyE: 'erase', KeyT: 'text', KeyC: 'card', KeyN: 'note', KeyF: 'frame', KeyS: 'stick' };
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  // How far an arrow moves the field, in pixels.
  const PAN_PX = 80;
  // Copied objects keep their form between sheets, tabs and boards.
  const CLIPBOARD_TYPE = 'application/x-easyclass-board';

  // `origin` tells one board from another.
  function create({ origin, board, frame, camera, desk, selection, toolbar, gestures, images }) {
    // Typing, the exercise next to the board and the other panels keep their own keys.
    function mine({ target }) {
      if (board.hidden || !desk.editable()) return false;
      if (target.closest?.('input, textarea, select, [contenteditable]')) return false;
      return target === document.body || target.id === 'board-toggle' || board.contains(target);
    }

    function command(event) {
      const action = {
        KeyZ: event.shiftKey ? desk.redo : desk.undo,
        KeyY: desk.redo,
        KeyA: () => { toolbar.select('select'); selection.set(desk.objects().map(object => object.id)); },
        KeyD: () => { if (selection.size) selection.duplicate(); },
      }[event.code];
      if (!action) return;
      event.preventDefault();
      action();
    }

    function escape() {
      if (gestures.busy) gestures.cancel();
      else if (toolbar.popoverOpen) toolbar.closePopover();
      else if (selection.size) selection.clear();
      else if (toolbar.tool.name !== 'select') toolbar.select('select');
      else return false;
      return true;
    }

    document.addEventListener('keydown', event => {
      if (!mine(event)) return;
      if (event.key === 'Escape') { if (escape()) event.stopPropagation(); return; }
      if (gestures.busy || event.altKey) return;
      if (event.ctrlKey || event.metaKey) { command(event); return; }
      const tool = TOOL_KEYS[event.code], onButton = event.target.closest?.('button');
      if (tool && !event.repeat && !event.shiftKey) { toolbar.select(tool); return; }
      // Space presses a button that was reached with Tab. A button that was only clicked before gives it to the field.
      if (event.code === 'Space' && !onButton?.matches(':focus-visible')) {
        gestures.grab(true);
        event.preventDefault();
        return;
      }
      const arrow = !onButton && ARROWS[event.key];
      if (!selection.size) {
        // Next to the exercise the arrows scroll the page until the board is pressed.
        if (!arrow || !frame.contains(event.target)) return;
        camera.moveBy(arrow[0] * PAN_PX / camera.scale, arrow[1] * PAN_PX / camera.scale);
      } else if (event.key === 'Delete' || event.key === 'Backspace') selection.remove();
      else if (arrow) {
        const step = event.shiftKey ? 40 : 8;
        selection.nudge(arrow[0] * step, arrow[1] * step);
      } else if (event.key === 'Enter' && !onButton && selection.single()) gestures.edit(selection.single());
      else return;
      event.preventDefault();
    }, true);
    document.addEventListener('keyup', event => {
      if (event.code !== 'Space' || !gestures.grabbing) return;
      gestures.grab(false);
      // Otherwise the browser would press the button that still has the focus.
      event.preventDefault();
    }, true);
    window.addEventListener('blur', () => gestures.grab(false));

    function copy(event) {
      if (!mine(event) || !selection.size) return;
      const objects = selection.withContents();
      event.clipboardData.setData(CLIPBOARD_TYPE, JSON.stringify({ origin, objects, box: selection.box() }));
      event.clipboardData.setData('text/plain', objects.map(object => object.text).filter(Boolean).join('\n'));
      event.preventDefault();
      if (event.type === 'cut') selection.remove();
    }
    document.addEventListener('copy', copy);
    document.addEventListener('cut', copy);

    function pasteObjects(json) {
      const copied = JSON.parse(json);
      // Pictures belong to their board.
      const objects = copied.objects.filter(object => validObject(object) && (object.kind !== 'image' || copied.origin === origin));
      if (!objects.length) return;
      toolbar.select('select');
      // The same place on another sheet, or the middle of the view when that place is out of sight.
      const { box } = copied, area = camera.area();
      let dx = 0, dy = 0;
      if (!overlap(area, box)) {
        dx = area.x + (area.w - box.w) / 2 - box.x;
        dy = area.y + (area.h - box.h) / 2 - box.y;
      }
      // A little aside from the original and from every earlier copy.
      const shifted = () => selection.shifted(objects, dx, dy);
      const isTaken = ({ x, y }) => desk.objects().some(object => object.x === x && object.y === y);
      while (isTaken(shifted()[0])) { dx += 24; dy += 24; }
      selection.add(shifted());
    }
    document.addEventListener('paste', event => {
      if (!mine(event)) return;
      const { files } = event.clipboardData;
      const objects = event.clipboardData.getData(CLIPBOARD_TYPE), text = event.clipboardData.getData('text/plain').trim();
      if (!objects && !text && !files.length) return;
      event.preventDefault();
      if (objects) pasteObjects(objects);
      else if (files.length) images.add(files);
      else desk.place({ id: newId(), kind: 'text', ...desk.freePlace(), text: [...text].slice(0, 1000).join(''), color: 'ink' });
    });
  }

  window.BoardKeyboard = { create };
})();
