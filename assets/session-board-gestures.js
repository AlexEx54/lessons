/* What a press, a drag and a release on the sheet do with each tool.
   A tool answers a press with a gesture: `move` while the pointer goes, `end` on release, `cancel` when it is
   interrupted. Until the release everything is only a draft. */
(() => {
  'use strict';

  const { WIDTH, HEIGHT, newId } = window.SessionBoardScene;
  const { between, overlap, inside, dragCorner } = window.SessionBoardGeometry;
  const { toStroke } = window.SessionBoardInk;
  const Stickers = window.SessionBoardStickers;

  // A hand may tremble during a click.
  const CLICK_PX = 4;
  const ERASER_STEP_PX = 5;
  const NOTE = { w: 240, h: 240, min: 100 }, FRAME = { w: 640, h: 480, min: 120 };
  const LABEL_HALF_LINE = 26, MIN_LABEL_WIDTH = 80, MIN_SIZE = 40;

  const round = value => Math.round(value * 10) / 10;
  const roundBox = ({ x, y, w, h }) => ({ x: round(x), y: round(y), w: round(w), h: round(h) });
  const clamp = (value, max) => Math.min(Math.max(value, 0), max);

  function create({ canvas, zoom, view, desk, selection, editor, toolbar }) {
    const marquee = document.getElementById('board-marquee');
    let active = null, dragged = false;

    function pointOf(event) {
      const { x, y } = zoom.toSheet(event.clientX, event.clientY);
      return { x: clamp(x, WIDTH), y: clamp(y, HEIGHT) };
    }
    const put = object => ({ kind: 'put', object });

    // The pen and the highlighter.
    function draw(start, _event, { color, width, marker }) {
      const id = newId(), z = desk.top();
      const points = [start];
      function stroke() {
        return { id, kind: 'stroke', ...toStroke(points), color, width, ...(marker ? { marker: true } : {}), z };
      }
      return {
        move(point, event) {
          if (event.shiftKey) points.splice(1, Infinity, point);
          else {
            // The browser joins several positions of a fast hand into one event.
            const steps = event.getCoalescedEvents?.() ?? [];
            for (const step of steps.length ? steps : [event]) {
              // Follow the hand a little behind, this removes the shake of a mouse.
              const last = points.at(-1), next = pointOf(step);
              points.push({ x: (last.x + next.x) / 2, y: (last.y + next.y) / 2 });
            }
          }
          desk.preview([put(stroke())]);
        },
        end(point, isDrag) {
          if (isDrag) points.push(point);
          desk.commit([put(stroke())]);
        },
      };
    }

    // The first touched object decides what a pass removes: lines or everything else, so wiping a highlight
    // keeps the words under it. Frames always stay, they lie under everything.
    function erase(_start, event) {
      const removed = new Set();
      const kindOf = id => view.node(id).dataset.kind;
      let last = event, lines = null;
      function touch(x, y) {
        const id = document.elementsFromPoint(x, y).map(view.idAt).find(item =>
          item && kindOf(item) !== 'frame' && (lines === null || (kindOf(item) === 'stroke') === lines));
        if (!id) return;
        lines ??= kindOf(id) === 'stroke';
        removed.add(id);
      }
      const changes = () => [...removed].map(objectId => ({ kind: 'remove', objectId }));
      function sweep(next) {
        const { clientX, clientY } = last;
        const steps = Math.ceil(Math.hypot(next.clientX - clientX, next.clientY - clientY) / ERASER_STEP_PX) || 1;
        const before = removed.size;
        for (let step = 1; step <= steps; step++) {
          touch(clientX + (next.clientX - clientX) * step / steps, clientY + (next.clientY - clientY) * step / steps);
        }
        last = next;
        if (removed.size > before) desk.preview(changes());
      }
      sweep(event);
      return {
        move: (_point, next) => sweep(next),
        end: () => { if (removed.size) desk.commit(changes()); },
      };
    }

    // A new label opens for typing right where the sheet was pressed.
    function write(kind, color) {
      return start => ({
        move() {},
        end() {
          toolbar.select('select');
          typeAt(kind, color, start);
        },
      });
    }
    function typeAt(kind, color, { x, y }) {
      const object = { id: newId(), kind, x: Math.round(Math.min(x, WIDTH - 320)),
        y: Math.round(clamp(y - LABEL_HALF_LINE, HEIGHT - 160)), text: '', color, z: desk.top() };
      if (!desk.hasRoom()) return;
      editor.open(object, { isNew: true });
      selection.set([object.id]);
    }

    // A note or a frame: a click puts one of the usual size, a drag sets its corners.
    function box(kind, color, size) {
      return start => {
        const id = newId(), z = desk.top();
        const shape = area => ({ id, kind, ...roundBox(area), text: '', color, z });
        const usual = { x: clamp(start.x - size.w / 2, WIDTH - size.w), y: clamp(start.y - size.h / 2, HEIGHT - size.h), w: size.w, h: size.h };
        let area = usual;
        return {
          move(point) {
            const drawn = between(start, point);
            area = drawn.w >= size.min && drawn.h >= size.min ? drawn : usual;
            if (area === drawn) desk.preview([put(shape(area))]);
          },
          end() {
            toolbar.select('select');
            if (!desk.hasRoom()) return desk.preview([]);
            editor.open(shape(area), { isNew: true });
            selection.set([id]);
          },
        };
      };
    }

    function stick(start, _event, { sticker, size }) {
      return {
        move() {},
        end() {
          const h = size * Stickers.ratio(sticker);
          desk.commit([put({ id: newId(), kind: 'sticker', sticker, w: size, z: desk.top(),
            x: round(clamp(start.x - size / 2, WIDTH - size)), y: round(clamp(start.y - h / 2, HEIGHT - h)) })]);
        },
      };
    }

    function dragSelected(start) {
      const moving = selection.withContents();
      let changes = [];
      return {
        move(point) {
          changes = selection.shifted(moving, point.x - start.x, point.y - start.y).map(put);
          desk.preview(changes);
        },
        end() { desk.commit(changes); },
      };
    }

    function resize(handle) {
      const object = selection.single(), box = view.bounds(object);
      let changes = [];
      function resized(point) {
        if (handle === 'side') return { ...object, w: round(Math.max(point.x - object.x, MIN_LABEL_WIDTH)) };
        const keepRatio = !['note', 'frame'].includes(object.kind);
        const min = { note: NOTE.min, frame: FRAME.min }[object.kind] ?? MIN_SIZE;
        const area = dragCorner(box, handle, point, { min, keepRatio });
        if (object.kind === 'sticker') return { ...object, x: round(area.x), y: round(area.y), w: round(area.w) };
        if (object.kind !== 'stroke') return { ...object, ...roundBox(area) };
        const scale = area.w / box.w;
        return { ...object, x: round(area.x + object.width / 2), y: round(area.y + object.width / 2),
          points: object.points.map(value => round(value * scale)) };
      }
      return {
        move(point) {
          changes = [put(resized(point))];
          desk.preview(changes);
        },
        end() { desk.commit(changes); },
      };
    }

    function selectArea(start) {
      return {
        move(point) {
          const area = between(start, point);
          marquee.hidden = false;
          Object.assign(marquee.style, { left: area.x + 'px', top: area.y + 'px', width: area.w + 'px', height: area.h + 'px' });
          // A frame is a background for other objects, so it has to be enclosed completely.
          selection.set(desk.objects().filter(object =>
            (object.kind === 'frame' ? inside : overlap)(area, view.bounds(object))).map(object => object.id));
        },
        end() { marquee.hidden = true; },
        cancel() { marquee.hidden = true; },
      };
    }

    function select(start, event) {
      const handle = event.target.closest('[data-handle]')?.dataset.handle;
      if (handle) return resize(handle);
      const id = view.idAt(event.target);
      if (!id) {
        if (!event.shiftKey) selection.clear();
        // A finger scrolls the page, and a mouse moves an enlarged sheet by its empty space.
        const free = event.pointerType !== 'touch' && (!zoom.enlarged || event.shiftKey);
        return free ? selectArea(start) : null;
      }
      if (event.shiftKey) { selection.toggle(id); return null; }
      const wasSelected = selection.has(id);
      if (!wasSelected) selection.set([id]);
      const gesture = dragSelected(start);
      return { ...gesture, end(point, isDrag) {
        if (isDrag) gesture.end();
        else if (wasSelected) selection.set([id]);
      } };
    }

    const TOOLS = {
      // The pointer only follows the hand, see session-board-pointer.js.
      point: () => null,
      select, erase, stick, pen: draw, marker: draw,
      text: write('text', 'ink'),
      card: write('card', 'purple'),
      note: box('note', 'yellow', NOTE),
      frame: box('frame', 'blue', FRAME),
    };

    const mine = event => Boolean(active) && event.pointerId === active.pointerId;
    function stop(finish) {
      const { gesture, pointerId } = active;
      active = null;
      canvas.classList.remove('board-dragged');
      if (canvas.hasPointerCapture?.(pointerId)) canvas.releasePointerCapture(pointerId);
      finish(gesture);
    }
    function cancel() {
      if (!active) return;
      stop(gesture => { gesture.cancel?.(); desk.preview([]); });
    }

    canvas.addEventListener('pointerdown', event => {
      if (active) {
        // The second finger zooms the sheet instead.
        if (!mine(event)) cancel();
        return;
      }
      dragged = false;
      if (event.button || !desk.editable() || event.target.closest('textarea, .board-panel')) return;
      editor.finish();
      canvas.focus({ preventScroll: true });
      const { name, options } = toolbar.tool;
      const point = pointOf(event);
      const gesture = TOOLS[name](point, event, options);
      if (gesture) active = { gesture, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      if (gesture && name !== 'select') toolbar.closePopover();
    });
    canvas.addEventListener('pointermove', event => {
      if (!mine(event)) return;
      if (!dragged) {
        if (Math.hypot(event.clientX - active.x, event.clientY - active.y) < CLICK_PX) return;
        dragged = true;
        canvas.classList.add('board-dragged');
        canvas.setPointerCapture(event.pointerId);
      }
      active.gesture.move(pointOf(event), event);
    });
    canvas.addEventListener('pointerup', event => {
      if (mine(event)) stop(gesture => gesture.end(pointOf(event), dragged));
    });
    canvas.addEventListener('pointercancel', event => { if (mine(event)) cancel(); });
    // After a tap the browser also sends a mouse press. It must not take the focus from the words opened by the tap.
    canvas.addEventListener('mousedown', event => {
      if (editor.id && !event.target.closest('textarea')) event.preventDefault();
    });
    // A drag that began on a link does not follow it, and other tools never do.
    canvas.addEventListener('click', event => {
      if (event.target.closest('a') && (dragged || toolbar.tool.name !== 'select')) event.preventDefault();
    }, true);
    canvas.addEventListener('dblclick', event => {
      if (toolbar.tool.name !== 'select' || !desk.editable() || event.target.closest('a, textarea, .board-panel')) return;
      const id = view.idAt(event.target);
      const object = id && desk.objects().find(item => item.id === id);
      if (object) edit(object);
      else typeAt('text', 'ink', pointOf(event));
    });

    function edit(object) {
      if (!('text' in object)) return;
      selection.set([object.id]);
      editor.open(object);
    }

    return { cancel, edit, get busy() { return Boolean(active); },
      // From the keyboard a tool works at the given place instead of a press.
      use(name, point) {
        TOOLS[name](point).end(point, false);
      } };
  }

  window.SessionBoardGestures = { create };
})();
