/* What a press, a drag and a release on the board do with each tool or with the field itself.
   A tool answers a press with a gesture: `move` while the pointer goes, `end` on release, `cancel` when it is
   interrupted. Until the release everything is only a draft. */
(() => {
  'use strict';

  const { newId } = window.BoardScene;
  const { between, overlap, inside, dragCorner } = window.BoardGeometry;
  const { toStroke } = window.BoardInk;
  const Stickers = window.BoardStickers;

  // A hand may tremble during a click.
  const CLICK_PX = 4;
  const NOTE = { w: 240, h: 240, min: 100 }, FRAME = { w: 640, h: 480, min: 120 };
  const LABEL_HALF_LINE = 26, MIN_LABEL_WIDTH = 80, MIN_SIZE = 40;

  const round = value => Math.round(value * 10) / 10;
  const roundBox = ({ x, y, w, h }) => ({ x: round(x), y: round(y), w: round(w), h: round(h) });

  function create({ frame, camera, view, desk, selection, editor, toolbar }) {
    const marquee = document.getElementById('board-marquee');
    const erase = window.BoardEraser.create({ camera, view, desk });
    // `grabbing` while Space is held.
    let active = null, dragged = false, grabbing = false;

    const pointOf = event => camera.toField(event.clientX, event.clientY);
    const put = object => ({ kind: 'put', object });
    const choosing = () => desk.editable() && toolbar.tool.name === 'select';

    // A frame is a background for other objects. Until it is chosen, it moves with the field like an empty place.
    function onField({ target }) {
      if (target.closest('[data-handle]')) return false;
      const id = view.idAt(target);
      return !id || (view.node(id).dataset.kind === 'frame' && !selection.has(id));
    }

    // The field follows the pointer that holds it. A click chooses the frame under it or nothing.
    function pan(start, { target }) {
      const stop = () => frame.classList.remove('board-panning');
      return {
        move(_point, event) {
          // The button can be released where the page does not see it, for example over a context menu.
          if (!event.buttons) { cancel(); return; }
          frame.classList.add('board-panning');
          camera.hold(start, event.clientX, event.clientY);
        },
        end(_point, isDrag) {
          stop();
          if (!isDrag && choosing()) selection.set([view.idAt(target)].filter(Boolean));
        },
        cancel: stop,
      };
    }

    // The middle button and Space move the field with any tool, without them it is moved by an empty place.
    // Who cannot draw now moves it with any tool as well, and a finger even by the objects.
    function takesField(event) {
      if (event.button === 1 || (grabbing && !event.button)) return true;
      if (event.button) return false;
      if (!desk.editable()) return onField(event) || event.pointerType === 'touch';
      return choosing() && onField(event) && !event.shiftKey;
    }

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
      const object = { id: newId(), kind, x: Math.round(x),
        y: Math.round(y - LABEL_HALF_LINE), text: '', color, z: desk.top() };
      if (!desk.hasRoom()) return;
      editor.open(object, { isNew: true });
      selection.set([object.id]);
    }

    // A note or a frame: a click puts one of the usual size, a drag sets its corners.
    function box(kind, color, size) {
      return start => {
        const id = newId(), z = desk.top();
        const shape = area => ({ id, kind, ...roundBox(area), text: '', color, z });
        const usual = { x: start.x - size.w / 2, y: start.y - size.h / 2, w: size.w, h: size.h };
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
            x: round(start.x - size / 2), y: round(start.y - h / 2) })]);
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

    function selectArea(start, { target }) {
      return {
        move(point) {
          const area = between(start, point);
          marquee.hidden = false;
          Object.assign(marquee.style, { left: area.x + 'px', top: area.y + 'px', width: area.w + 'px', height: area.h + 'px' });
          // A frame is a background for other objects, so it has to be enclosed completely.
          selection.set(desk.objects().filter(object =>
            (object.kind === 'frame' ? inside : overlap)(area, view.bounds(object))).map(object => object.id));
        },
        end(_point, isDrag) {
          marquee.hidden = true;
          const id = view.idAt(target);
          if (!isDrag && id) selection.toggle(id);
        },
        cancel() { marquee.hidden = true; },
      };
    }

    function select(start, event) {
      const handle = event.target.closest('[data-handle]')?.dataset.handle;
      if (handle) return resize(handle);
      if (onField(event)) return selectArea(start, event);
      const id = view.idAt(event.target);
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
      // The pointer only follows the hand, see board-pointer.js.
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
      frame.classList.remove('board-dragged');
      if (frame.hasPointerCapture?.(pointerId)) frame.releasePointerCapture(pointerId);
      finish(gesture);
    }
    function cancel() {
      if (!active) return;
      stop(gesture => { gesture.cancel?.(); desk.preview([]); });
    }

    frame.addEventListener('pointerdown', event => {
      if (active) {
        // The second finger moves the field instead.
        if (!mine(event)) cancel();
        return;
      }
      dragged = false;
      if (event.target.closest('textarea, button, .board-panel')) return;
      const field = takesField(event);
      if (!field && (event.button || !desk.editable())) return;
      editor.finish();
      frame.focus({ preventScroll: true });
      const { name, options } = toolbar.tool;
      const point = pointOf(event);
      const gesture = field ? pan(point, event) : TOOLS[name](point, event, options);
      if (gesture) active = { gesture, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      if (gesture && !field && name !== 'select') toolbar.closePopover();
    });
    frame.addEventListener('pointermove', event => {
      if (!mine(event)) return;
      if (!dragged) {
        if (Math.hypot(event.clientX - active.x, event.clientY - active.y) < CLICK_PX) return;
        dragged = true;
        frame.classList.add('board-dragged');
        frame.setPointerCapture(event.pointerId);
      }
      active.gesture.move(pointOf(event), event);
    });
    frame.addEventListener('pointerup', event => {
      if (mine(event)) stop(gesture => gesture.end(pointOf(event), dragged));
    });
    frame.addEventListener('pointercancel', event => { if (mine(event)) cancel(); });
    frame.addEventListener('mousedown', event => {
      // After a tap the browser also sends a mouse press. It must not take the focus from the words opened by the tap.
      const typing = editor.id && !event.target.closest('textarea');
      // The middle button would start the browser's own scrolling.
      if (typing || event.button === 1) event.preventDefault();
    });
    // The words of a board under the lock can be selected, but not while the field moves.
    frame.addEventListener('selectstart', event => { if (active) event.preventDefault(); });
    // A drag that began on a link does not follow it, and other tools never do.
    frame.addEventListener('click', event => {
      const otherTool = desk.editable() && !choosing();
      if (event.target.closest('a') && (dragged || otherTool)) event.preventDefault();
    }, true);
    frame.addEventListener('dblclick', event => {
      if (!choosing() || event.target.closest('a, textarea, .board-panel')) return;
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
      // Space turns any tool into a hand while it is held.
      get grabbing() { return grabbing; },
      grab(on) {
        grabbing = on;
        frame.classList.toggle('board-grab', on);
      },
      // From the keyboard a tool works at the given place instead of a press.
      use(name, point) {
        TOOLS[name](point).end(point, false);
      } };
  }

  window.BoardGestures = { create };
})();
