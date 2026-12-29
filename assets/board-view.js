/* Draws the objects of one sheet. An object that did not change keeps its element. */
(() => {
  'use strict';

  const { inOrder } = window.BoardScene;
  const { outline, bounds: inkBounds } = window.BoardInk;
  const Stickers = window.BoardStickers;
  const SVG = 'http://www.w3.org/2000/svg';
  // A note shows its text as large as fits.
  const NOTE_FONTS = [52, 44, 38, 32, 28, 24, 20, 17, 14];

  function element(className, tag = 'div') {
    const node = document.createElement(tag);
    node.className = className;
    return node;
  }

  function writeText(node, text) {
    node.replaceChildren();
    window.CallChatLinks.appendLinkedText(node, text);
    for (const link of node.querySelectorAll('a')) link.draggable = false;
    // An empty last line is invisible without it, and the editor above would be one line taller.
    if (!text || text.endsWith('\n')) node.append('\u200b');
  }

  const NOTE_PADDING = 18;

  function fitNote(node) {
    const text = node.firstElementChild;
    // A hidden board has no sizes. It is fitted when it opens.
    if (!node.clientHeight) return;
    const room = node.clientHeight - 2 * NOTE_PADDING;
    // Rather a smaller font than a broken word. Only a word too long for any font, like a link, is broken.
    for (const wrap of ['normal', '']) {
      text.style.overflowWrap = wrap;
      for (const size of NOTE_FONTS) {
        text.style.fontSize = size + 'px';
        if (text.offsetHeight <= room && text.scrollWidth <= text.clientWidth) return;
      }
    }
  }

  const place = (node, { x, y }) => {
    node.style.left = x + 'px';
    node.style.top = y + 'px';
  };
  const resize = (node, { w, h }) => {
    node.style.width = w + 'px';
    node.style.height = h + 'px';
  };

  // How each kind is built once and then updated to the current state of its object.
  const label = {
    build: () => element('board-label board-text'),
    update(node, object, before) {
      // Without a width of its own a label is as wide as its words, up to the limit in board.css.
      node.style.width = object.w ? object.w + 'px' : '';
      node.style.maxWidth = object.w ? 'none' : '';
      node.dataset.size = object.size ?? 'm';
      if (object.text !== before?.text) writeText(node, object.text);
    },
  };
  const boxed = {
    build() {
      const node = element('board-box');
      node.append(element('board-text'));
      return node;
    },
    update(node, object, before) {
      resize(node, object);
      if (object.text !== before?.text) writeText(node.firstElementChild, object.text);
    },
  };
  const KINDS = {
    text: label,
    card: label,
    frame: {
      build: boxed.build,
      update(node, object, before) {
        boxed.update(node, object, before);
        node.dataset.size = object.size ?? 'm';
      },
    },
    note: {
      build: boxed.build,
      update(node, object, before) {
        boxed.update(node, object, before);
        if (object.text !== before?.text || object.w !== before.w || object.h !== before.h) fitNote(node);
      },
    },
    stroke: {
      build() {
        const node = document.createElementNS(SVG, 'svg');
        // The second line is wider and invisible, so that thin ink is easy to grab.
        node.append(document.createElementNS(SVG, 'path'), document.createElementNS(SVG, 'path'));
        return node;
      },
      update(node, object, before) {
        node.classList.toggle('board-marker', Boolean(object.marker));
        const [ink, touch] = node.children;
        // The place is a part of the line. With a place of its own every line would be one more layer for the browser,
        // which compares them all in every frame as soon as there is a highlighter on the sheet.
        if (object.points !== before?.points || object.x !== before.x || object.y !== before.y) {
          const path = outline(object);
          for (const line of [ink, touch]) line.setAttribute('d', path);
        }
        ink.setAttribute('stroke-width', object.width);
        touch.setAttribute('stroke-width', object.width + 16);
      },
    },
    sticker: {
      build: () => element('board-sticker'),
      update(node, object, before) {
        node.style.width = object.w + 'px';
        // An emoji is a little wider than its font size.
        node.style.fontSize = object.w * 0.78 + 'px';
        if (object.sticker !== before?.sticker) Stickers.draw(node, object.sticker);
      },
    },
    image: {
      build() {
        const node = element('board-image', 'img');
        node.alt = 'Картинка на доске';
        node.draggable = false;
        return node;
      },
      update(node, object, before, imageUrl) {
        resize(node, object);
        if (object.asset !== before?.asset) node.src = imageUrl(object.asset);
      },
    },
  };

  function create({ sheet, imageUrl }) {
    // What is on the sheet now, by the ID of an object.
    let shown = new Map();

    function draw(object) {
      const known = shown.get(object.id);
      if (known?.object === object) return known;
      const kind = KINDS[object.kind];
      const entry = known?.object.kind === object.kind ? known : { node: kind.build() };
      const { node, object: before } = entry;
      if (!before) {
        node.dataset.id = object.id;
        node.dataset.kind = object.kind;
        if (known) known.node.replaceWith(node);
        else sheet.append(node);
      }
      node.dataset.color = object.color ?? 'ink';
      if (object.kind !== 'stroke') place(node, object);
      kind.update(node, object, before, imageUrl);
      return { node, object };
    }

    function render(objects) {
      const next = new Map();
      for (const object of objects) next.set(object.id, draw(object));
      for (const [id, { node }] of shown) if (!next.has(id)) node.remove();
      shown = next;
      let expected = sheet.firstElementChild;
      for (const { id } of inOrder(objects)) {
        const { node } = shown.get(id);
        if (node === expected) expected = node.nextElementSibling;
        else sheet.insertBefore(node, expected);
      }
    }

    function bounds(object) {
      if (object.kind === 'stroke') return inkBounds(object);
      const { x, y, w } = object;
      if (object.kind === 'sticker') return { x, y, w, h: w * Stickers.ratio(object.sticker) };
      if (object.h) return { x, y, w, h: object.h };
      const { offsetWidth, offsetHeight } = shown.get(object.id).node;
      // The real width may be a fraction larger. One unit more keeps the words from wrapping at the edge.
      return { x, y, w: offsetWidth + 1, h: offsetHeight };
    }

    function fitNotes() {
      for (const { node, object } of shown.values()) if (object.kind === 'note') fitNote(node);
    }
    // The first texts may be measured before the web font arrives.
    document.fonts?.ready.then(fitNotes);

    return {
      render, bounds, fitNotes,
      node: id => shown.get(id)?.node,
      // The element with the words themselves. The text editor is laid exactly over it.
      textNode(id) {
        const node = shown.get(id)?.node;
        return node?.matches('.board-text') ? node : node?.querySelector('.board-text');
      },
      // The object under a pointer event.
      idAt: target => target.closest?.('[data-id]')?.dataset.id,
    };
  }

  window.BoardView = { create };
})();
