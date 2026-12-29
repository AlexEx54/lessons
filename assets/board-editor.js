/* Typing on the board. The text field lies exactly over the words of the object, which stays on the sheet
   underneath and gives the field its place, size and font. */
(() => {
  'use strict';

  const { MAX_TEXT, mayBeBlank } = window.BoardScene;
  const SAVE_DELAY_MS = 500;

  function create({ field, camera, view, desk }) {
    let editing = null, timer;

    // Lay the field over the words and hide them. Called after every redraw of the sheet.
    function place() {
      if (!editing) return;
      const words = view.textNode(editing.object.id);
      const node = view.node(editing.object.id);
      if (!node) return;
      const inner = words === node ? { left: 0, top: 0 } : { left: words.offsetLeft, top: words.offsetTop };
      const { fontSize, color, fontWeight, textAlign, padding } = window.getComputedStyle(words);
      node.classList.add('board-editing');
      field.dataset.kind = editing.object.kind;
      Object.assign(field.style, { fontSize, color, fontWeight, textAlign, padding,
        left: node.offsetLeft + node.clientLeft + inner.left + 'px',
        top: node.offsetTop + node.clientTop + inner.top + 'px',
        // The real width may be a fraction larger. One unit more keeps the last word on its line.
        width: words.clientWidth + 1 + 'px',
        height: words.clientHeight + 'px' });
    }

    const show = () => desk.preview([{ kind: 'put', object: editing.object }]);

    // Words may grow over the edge of the view.
    const follow = () => camera.reveal({ x: field.offsetLeft, y: field.offsetTop, w: field.offsetWidth, h: field.offsetHeight });

    function open(object, { isNew = false } = {}) {
      finish();
      // A blank note is worth keeping, a label without words is not.
      editing = { object, before: desk.kept(object.id), changed: isNew && mayBeBlank(object.kind) };
      field.value = object.text;
      show();
      field.hidden = false;
      place();
      follow();
      field.focus({ preventScroll: true });
      field.setSelectionRange(field.value.length, field.value.length);
    }

    function save() {
      window.clearTimeout(timer);
      if (!editing.changed) return;
      editing.changed = false;
      const { object } = editing;
      if (object.text.trim() || mayBeBlank(object.kind)) desk.edit([{ kind: 'put', object }]);
      else if (desk.kept(object.id).length) desk.edit([{ kind: 'remove', objectId: object.id }]);
    }

    function finish() {
      if (!editing) return;
      save();
      const { object, before } = editing;
      editing = null;
      view.node(object.id)?.classList.remove('board-editing');
      field.hidden = true;
      desk.preview([]);
      // The whole visit to the text is one step to undo. Meanwhile others may have changed the rest of the sheet.
      desk.remember(before, desk.kept(object.id));
    }

    function input(event) {
      const chars = [...field.value];
      if (chars.length > MAX_TEXT) {
        field.value = chars.slice(0, MAX_TEXT).join('');
        desk.notify(`В одной надписи помещается до ${MAX_TEXT} символов.`);
      }
      change({ text: field.value });
      // An unfinished character of an input method is not saved.
      if (event.isComposing) window.clearTimeout(timer);
    }

    // The words, or their look while they are being typed.
    function change(fields) {
      editing.object = { ...editing.object, ...fields };
      editing.changed = true;
      show();
      follow();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { save(); show(); }, SAVE_DELAY_MS);
    }

    field.addEventListener('input', input);
    field.addEventListener('compositionend', input);
    field.addEventListener('blur', finish);
    field.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      // A card holds a word or two, so there Enter means that it is ready.
      const ready = event.key === 'Enter' && !event.shiftKey && editing.object.kind === 'card';
      if (ready) event.preventDefault();
      if (ready || event.key === 'Escape') finish();
    });

    return { open, finish, place, change, get id() { return editing?.object.id; } };
  }

  window.BoardEditor = { create };
})();
