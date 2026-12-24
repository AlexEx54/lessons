/* Keys and the clipboard on the open board. Letters are read by their place, so they work in any layout. */
(() => {
  'use strict';

  const { newId, validObject, WIDTH, HEIGHT } = window.BoardScene;
  const TOOL_KEYS = { KeyV: 'select', KeyL: 'point', KeyP: 'pen', KeyH: 'marker', KeyE: 'erase', KeyT: 'text', KeyC: 'card', KeyN: 'note', KeyF: 'frame', KeyS: 'stick' };
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  // Copied objects keep their form between sheets, tabs and boards.
  const CLIPBOARD_TYPE = 'application/x-easyclass-board';

  // `origin` tells one board from another.
  function create({ origin, board, desk, selection, toolbar, gestures, images }) {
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
      if (!selection.size) return;
      if (event.key === 'Delete' || event.key === 'Backspace') selection.remove();
      else if (event.key in ARROWS && !onButton) {
        const step = event.shiftKey ? 40 : 8;
        const [x, y] = ARROWS[event.key];
        selection.nudge(x * step, y * step);
      } else if (event.key === 'Enter' && !onButton && selection.single()) gestures.edit(selection.single());
      else return;
      event.preventDefault();
    }, true);

    function copy(event) {
      if (!mine(event) || !selection.size) return;
      const objects = selection.withContents();
      event.clipboardData.setData(CLIPBOARD_TYPE, JSON.stringify({ origin, objects }));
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
      // The same place on another sheet, a little aside from the original and from every earlier copy.
      const [{ x, y }] = objects;
      let shift = 0;
      while (desk.objects().some(object => object.x === x + shift && object.y === y + shift)) shift += 24;
      const within = (start, size = 80, max) => Math.max(Math.min(start + shift, max - size), 0);
      selection.add(objects.map(object => ({ ...object, x: within(object.x, object.w, WIDTH), y: within(object.y, object.h, HEIGHT) })));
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
