(function initAnagrams(root) {
  'use strict';
  const model = root.AnagramsModel || (typeof require === 'function' ? require('./anagrams-model.js') : null);
  const exercises = root.ExerciseState || (typeof require === 'function' ? require('./exercise-state.js') : null);
  const gameSound = root.GameSound || (typeof require === 'function' ? require('./game-sound.js') : null);
  // A solved word stays on the board this long before the next one comes.
  const CELEBRATION_MS = 1200;
  // After a round's last word the next round is announced for this long before its letters come.
  const ROUND_BREAK_MS = 2000;
  // A press that travels less than this is a tap, not a drag.
  const DRAG_THRESHOLD = 6;
  const SOUND_KEY = 'easyclass.anagrams.sound';
  const IDLE_CAT = '/assets/anagrams/cat-idle.webp', HAPPY_CAT = '/assets/sentence-builder/happy-cat.png';

  // Each note: [frequency in Hz, start and length in seconds, volume, wave].
  const TUNES = {
    tick: [[1320, 0, .05, .06, 'sine']],
    chime: [[784, 0, .3, .16], [988, .08, .3, .16], [1319, .16, .45, .16]],
    melody: [[523, 0, .2, .16], [659, .13, .2, .16], [784, .26, .2, .16], [1047, .39, .45, .18],
      [784, .62, .15, .14], [1047, .75, .7, .18]],
  };
  // "42" on the stopwatch, "0:42" in the round summaries; past a minute both read "2:04".
  function formatTime(milliseconds, { minutes = false } = {}) {
    const seconds = Math.max(0, Math.floor(milliseconds / 1000));
    return seconds < 60 && !minutes ? String(seconds) : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  // Without `presentation` the component plays on its own (the draft); with it, a class session
  // sends each move through `onAction` and the server's state comes back through `updateState`.
  function renderAnagrams(data, options, documentRef) {
    let settings = options || {}, doc = documentRef || root.document;
    if (options && typeof options.createElement === 'function') { doc = options; settings = {}; }
    const author = settings.presentation ? null : model.normalizeAnagrams(data);
    const layout = author ? exercises.createLayout(author) : null;
    const task = settings.presentation || model.presentation(author, layout);
    const roundItems = model.rounds(task);
    const roundIndex = new Map(roundItems.flatMap((items, round) => items.map(item => [item.id, round])));
    const roundOf = id => roundIndex.get(id);
    // Only the teacher's copy and the draft carry the words; a student's page never gets them.
    const answers = new Map(((author || data).items || []).filter(item => item.word).map(item => [item.id, item.word]));
    const now = settings.now || (() => Date.now());
    let state = settings.exerciseState || {}, interactive = settings.interactive !== false;
    // `breakRound` is the round being announced, at the end of the celebration of the round before.
    let pending = false, disposed = false, celebrating = false, breakRound = null;
    let selectedId = null, drag = null, suppressClick = false, celebrationTimer = null, clockTimer = null;
    // The places in the row where a phrase's next word begins: the tile there keeps a space before it.
    let tiles = new Map(), tilesOf = null, wordStarts = new Set();
    const itemOf = id => task.items.find(item => item.id === id);
    const currentId = () => state.currentItemId || task.items[0].id;
    const solvedIds = () => task.items.filter(item => state.items?.[item.id]?.solved).map(item => item.id);
    // Words already solved when the page opens are not celebrated again.
    const celebrated = new Set(solvedIds());
    let shownId = currentId();
    const reducedMotion = () => doc.hidden || Boolean(root.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const allowed = () => interactive && !pending && !disposed && !celebrating && !state.completed
      && !state.items?.[shownId]?.solved;

    const el = (tag, name, text) => {
      const node = doc.createElement(tag);
      if (name) node.className = `anagrams__${name}`;
      if (text != null) node.textContent = text;
      if (tag === 'button') node.type = 'button';
      return node;
    };
    const section = el('section'); section.className = 'anagrams'; section.dataset.componentId = task.id;
    section.setAttribute('aria-label', task.title);
    const board = el('div', 'board');
    const sound = gameSound.createSoundToggle(doc, { className: 'anagrams__sound', storageKey: SOUND_KEY, tunes: TUNES });
    const word = el('div', 'word'); word.setAttribute('role', 'group');
    const answer = el('div', 'answer'), done = el('div', 'done'), doneTimes = el('span', 'done-times');
    done.append(el('strong', 'done-title', 'Well done! All words solved.'), doneTimes);
    const idleCat = el('img', 'cat'), happyCat = el('img', 'cat');
    idleCat.src = IDLE_CAT; happyCat.src = HAPPY_CAT; happyCat.classList.add('anagrams__cat--happy');
    for (const cat of [idleCat, happyCat]) { cat.alt = ''; cat.draggable = false; }
    const pictures = el('ol', 'pictures');
    pictures.setAttribute('aria-label', 'Pictures');
    // A word's picture, or its number while it has none.
    function showPicture(holder, item, emptyClass) {
      const index = task.items.indexOf(item), image = item.imageSrc ? el('img') : null;
      if (image) { image.src = item.imageSrc; image.alt = `Picture ${index + 1}`; image.draggable = false; }
      holder.replaceChildren(image || doc.createTextNode(String(index + 1)));
      holder.classList.toggle(emptyClass, !image);
    }
    const thumbs = new Map(task.items.map(item => {
      const thumb = el('li', 'picture');
      showPicture(thumb, item, 'anagrams__picture--empty');
      pictures.append(thumb);
      return [item.id, thumb];
    }));
    const timer = el('div', 'timer'), score = el('div', 'score'), roundLabel = el('div', 'round');
    timer.setAttribute('role', 'timer');
    roundLabel.hidden = roundItems.length < 2;
    // The status line announces the next round; the banner is only for the eyes.
    const banner = el('div', 'break'), bannerTitle = el('strong', 'break-title'), bannerTime = el('span', 'break-time');
    banner.setAttribute('aria-hidden', 'true'); banner.append(bannerTitle, bannerTime);
    const status = el('p', 'status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    board.append(sound.button, word);
    if (answers.size) board.append(answer);
    board.append(done, idleCat, happyCat, pictures, timer, score, roundLabel, banner);
    section.append(el('h2', 'title', task.title), el('p', 'instruction', task.instruction), board, status);
    // Only the draft's editor passes `onUpload`: a class or library page never shows this list.
    if (author && typeof settings.onUpload === 'function') section.append(pictureEditor());

    // The pictures are put in by hand, one row per word, while the game on the board goes on.
    function pictureEditor() {
      const box = el('div', 'editor'), list = el('ol', 'edit-list');
      box.append(el('h3', 'edit-title', 'Картинки к словам'), list);
      const notify = message => settings.onMessage?.(message);
      let saving = false;
      const rows = author.items.map(source => {
        const item = itemOf(source.id);
        const row = el('li', 'edit-row'), picture = el('span', 'edit-picture'), text = el('div', 'edit-text');
        const copy = el('button', 'edit-action', 'Скопировать промт');
        const upload = el('button', 'edit-action'), remove = el('button', 'edit-action', 'Удалить');
        remove.classList.add('anagrams__edit-action--remove');
        const input = el('input'); input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp'; input.hidden = true;
        const actions = el('div', 'edit-actions');
        text.append(el('strong', 'edit-word', source.word), el('p', 'edit-prompt', source.imagePrompt));
        actions.append(copy, upload, remove, input);
        row.append(picture, text, actions);
        list.append(row);
        copy.addEventListener('click', async () => {
          try {
            await root.navigator.clipboard.writeText(source.imagePrompt);
            notify('Промт скопирован.');
          } catch {
            notify('Не удалось скопировать промт.');
          }
        });
        upload.addEventListener('click', () => input.click());
        input.addEventListener('change', () => {
          const file = input.files?.[0];
          input.value = '';
          if (file) save(() => settings.onUpload(file, task.id, item.id));
        });
        remove.addEventListener('click', () => {
          if (typeof root.confirm === 'function' && !root.confirm(`Удалить картинку к слову «${source.word}»?`)) return;
          save(() => settings.onDelete(task.id, item.id));
        });
        return { item, picture, upload, remove, buttons: [copy, upload, remove] };
      });
      function paintRows() {
        box.setAttribute('aria-busy', String(saving));
        for (const { item, picture, upload, remove, buttons } of rows) {
          showPicture(picture, item, 'anagrams__edit-picture--empty');
          upload.textContent = item.imageSrc ? 'Заменить' : 'Загрузить';
          remove.hidden = !item.imageSrc || typeof settings.onDelete !== 'function';
          for (const button of buttons) button.disabled = saving;
        }
      }
      // The saved component brings every word's picture: one file can stand for several words.
      async function save(change) {
        if (saving) return;
        saving = true; paintRows();
        try {
          const saved = model.normalizeAnagrams(await change());
          for (const { id, imageSrc } of saved.items) {
            const item = itemOf(id);
            if (!item || item.imageSrc === imageSrc) continue;
            if (imageSrc) item.imageSrc = imageSrc; else delete item.imageSrc;
            showPicture(thumbs.get(id), item, 'anagrams__picture--empty');
          }
        } catch {
          // The editor has already shown the error.
        } finally {
          saving = false; paintRows();
        }
      }
      paintRows();
      return box;
    }

    function makeTile(tile) {
      const node = el('button', 'tile', tile.letter); node.dataset.tileId = tile.id;
      node.addEventListener('click', event => {
        // The click that ends a drag is not a tap. A keyboard click (detail 0) always counts.
        if (suppressClick) { suppressClick = false; if (event.detail !== 0) return; }
        if (!allowed()) return;
        if (selectedId && selectedId !== tile.id) {
          const other = selectedId; selectedId = null;
          dispatch({ type: 'swap-tiles', tileId: other, otherTileId: tile.id });
          return;
        }
        selectedId = selectedId === tile.id ? null : tile.id;
        paint();
      });
      node.addEventListener('keydown', event => {
        if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key) || !allowed()) return;
        event.preventDefault();
        const order = shownOrder(), toIndex = order.indexOf(tile.id) + (event.key === 'ArrowLeft' ? -1 : 1);
        if (toIndex >= 0 && toIndex < order.length) dispatch({ type: 'move-tile', tileId: tile.id, toIndex });
      });
      node.addEventListener('pointerdown', event => startDrag(event, tile.id));
      return node;
    }
    function shownOrder() { return model.rowOrder(itemOf(shownId), state.items?.[shownId]); }
    // Puts the tiles in `order`; the tiles that change place glide there from where they were (FLIP).
    function arrange(order) {
      const nodes = order.map(id => tiles.get(id));
      if (nodes.every((node, index) => word.children[index] === node)) return;
      const glide = nodes.every(node => node.parentNode === word && typeof node.animate === 'function') && !reducedMotion();
      const before = glide ? new Map(nodes.map(node => [node, node.getBoundingClientRect().left])) : null;
      nodes.forEach((node, index) => {
        node.style.setProperty('--an-i', index);
        node.classList.toggle('anagrams__tile--word-start', wordStarts.has(index));
      });
      const active = doc.activeElement;
      nodes.forEach((node, index) => { if (word.children[index] !== node) word.insertBefore(node, word.children[index] || null); });
      // Moving a focused node in the DOM blurs it.
      if (active && active !== doc.activeElement && word.contains(active) && !active.disabled) active.focus({ preventScroll: true });
      if (!glide) return;
      for (const node of nodes) {
        const shift = before.get(node) - node.getBoundingClientRect().left;
        if (Math.abs(shift) > .5) {
          node.animate([{ transform: `translateX(${shift}px)` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.2, .7, .3, 1)' });
        }
      }
    }
    // The stopwatch of the round on the board: 0 before its first move, stopped on its last word.
    function tickClock() {
      const { startedAt, finishedAt } = state.rounds?.[roundOf(shownId)] || {};
      const running = startedAt != null && finishedAt == null && !disposed;
      const text = startedAt == null ? '0' : formatTime((finishedAt ?? now()) - startedAt);
      timer.textContent = text; timer.setAttribute('aria-label', `Time: ${text}`);
      if (running && !clockTimer) clockTimer = root.setInterval(tickClock, 500);
      if (!running && clockTimer) { root.clearInterval(clockTimer); clockTimer = null; }
    }
    // "Round 1: 0:42" once the round is over.
    function roundSummary(round) {
      const { startedAt, finishedAt } = state.rounds?.[round] || {};
      return startedAt != null && finishedAt != null ? `Round ${round + 1}: ${formatTime(finishedAt - startedAt, { minutes: true })}` : '';
    }
    function paint() {
      if (disposed) return;
      const item = itemOf(shownId), row = state.items?.[shownId], round = roundOf(shownId);
      if (tilesOf !== shownId) {
        tiles = new Map(item.tiles.map(tile => [tile.id, makeTile(tile)]));
        tilesOf = shownId; selectedId = null;
        const { lengths } = item;
        let start = 0;
        wordStarts = new Set(lengths.slice(0, -1).map(length => (start += length)));
        word.replaceChildren();
        word.style.setProperty('--an-count', item.tiles.length);
        word.style.setProperty('--an-spaces', wordStarts.size);
        const letters = lengths.length > 1 ? `Letters of ${lengths.length} words: ${lengths.join(' + ')}` : 'Letters';
        word.setAttribute('aria-label', `${letters}. Tap two letters to swap them, drag a letter, or use Alt + ← / →.`);
      }
      arrange(drag?.order || shownOrder());
      const locked = !allowed();
      word.classList.toggle('anagrams__word--solved', Boolean(row?.solved));
      word.classList.toggle('anagrams__word--locked', locked);
      for (const [id, tile] of tiles) {
        tile.disabled = !interactive;
        tile.classList.toggle('anagrams__tile--selected', id === selectedId);
        tile.classList.toggle('anagrams__tile--placeholder', id === drag?.tileId && Boolean(drag.ghost));
        tile.setAttribute('aria-pressed', String(id === selectedId));
      }
      answer.textContent = answers.get(shownId) || '';
      answer.hidden = Boolean(state.completed);
      done.hidden = !state.completed;
      doneTimes.textContent = state.completed && roundItems.length > 1 ? roundItems.map((_, i) => roundSummary(i)).filter(Boolean).join(' · ') : '';
      doneTimes.hidden = !doneTimes.textContent;
      banner.hidden = breakRound == null;
      if (breakRound != null) { bannerTitle.textContent = `Round ${breakRound + 1}`; bannerTime.textContent = roundSummary(breakRound - 1); }
      const happy = celebrating || Boolean(state.completed);
      idleCat.hidden = happy; happyCat.hidden = !happy;
      // The strip shows the pictures of the round on the board only.
      pictures.style.setProperty('--an-words', roundItems[round].length);
      for (const [id, thumb] of thumbs) {
        const solved = Boolean(state.items?.[id]?.solved);
        thumb.hidden = roundOf(id) !== round;
        thumb.classList.toggle('anagrams__picture--solved', solved);
        thumb.classList.toggle('anagrams__picture--current', id === shownId && !solved);
      }
      const solved = solvedIds().length;
      score.textContent = String(solved); score.setAttribute('aria-label', `Solved: ${solved} of ${task.items.length}`);
      roundLabel.textContent = `Round ${round + 1}/${roundItems.length}`;
      section.classList.toggle('anagrams--celebrating', celebrating);
      section.setAttribute('aria-busy', String(pending));
      tickClock();
    }
    function dispatch(action) {
      if (!allowed()) { paint(); return; }
      const full = { ...action, componentId: task.id, itemId: shownId, actionId: root.crypto.randomUUID() };
      sound.play('tick');
      if (settings.onAction) {
        // Only the move is predicted here: the check and the stopwatch belong to the server.
        section.updateState(model.apply(task, state, full), { pending: true });
        settings.onAction(full);
      } else section.updateState(model.apply(author, state, { ...full, at: now() }, layout));
    }
    function celebrate() {
      celebrating = true; selectedId = null; cancelDrag();
      status.textContent = state.completed ? 'Well done! All words solved.' : 'Solved!';
      sound.play(state.completed ? 'melody' : 'chime');
      celebrationTimer = root.setTimeout(() => {
        const next = roundOf(currentId());
        if (state.completed || next === roundOf(shownId)) { endCelebration(); return; }
        // A round's last word: the next round is announced before its letters come.
        breakRound = next;
        status.textContent = [roundSummary(next - 1), `Round ${next + 1}`].filter(Boolean).join('. ');
        paint();
        celebrationTimer = root.setTimeout(endCelebration, ROUND_BREAK_MS);
      }, CELEBRATION_MS);
    }
    function stopCelebration() { root.clearTimeout(celebrationTimer); celebrationTimer = null; celebrating = false; breakRound = null; }
    function endCelebration() { stopCelebration(); shownId = currentId(); paint(); }
    section.updateState = (nextState = {}, options = {}) => {
      if (disposed) return;
      state = nextState; pending = Boolean(options.pending);
      // A teacher's reset clears the solved words; a word solved again is celebrated again.
      for (const id of celebrated) if (!state.items?.[id]?.solved) celebrated.delete(id);
      if (celebrating && !state.items?.[shownId]?.solved) stopCelebration();
      // Someone else moved this row under the dragged tile: the drag no longer fits the row.
      if (drag && shownOrder().join() !== drag.from.join()) stopDrag();
      if (state.items?.[shownId]?.solved && !celebrated.has(shownId)) {
        celebrated.add(shownId);
        // A restored page (feedback off) goes straight to the current word.
        if (options.feedback !== false) celebrate();
      }
      if (!celebrating) shownId = currentId();
      paint();
    };
    section.setInteractive = value => {
      interactive = Boolean(value);
      if (!interactive) { selectedId = null; cancelDrag(); }
      paint();
    };

    // Dragging rearranges the tiles here only; the shared state gets the one move made on release.
    function startDrag(event, tileId) {
      suppressClick = false;
      if (!allowed() || drag || (event.button != null && event.button !== 0)) return;
      const from = shownOrder();
      drag = { tileId, pointerId: event.pointerId, x: event.clientX, y: event.clientY, from, order: from, ghost: null };
      doc.addEventListener('pointermove', moveDrag, { passive: false });
      doc.addEventListener('pointerup', endDrag);
      doc.addEventListener('pointercancel', endDrag);
    }
    // The tile leaves a dashed gap in the row, and a copy of it follows the pointer.
    function lift() {
      const tile = tiles.get(drag.tileId), box = tile.getBoundingClientRect(), frame = word.getBoundingClientRect();
      drag.slots = drag.from.map(id => { const rect = tiles.get(id).getBoundingClientRect(); return rect.left + rect.width / 2; });
      drag.centre = box.left + box.width / 2;
      drag.left = box.left - frame.left; drag.top = box.top - frame.top;
      drag.ghost = el('span', 'tile', tile.textContent);
      drag.ghost.classList.add('anagrams__tile--dragging'); drag.ghost.setAttribute('aria-hidden', 'true');
      word.append(drag.ghost);
      selectedId = null;
    }
    function moveDrag(event) {
      if (event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      const lifting = !drag.ghost;
      if (lifting) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        lift();
      }
      if (event.cancelable) event.preventDefault();
      drag.ghost.style.left = `${drag.left + dx}px`; drag.ghost.style.top = `${drag.top + dy}px`;
      // The gap goes to the place whose centre is nearest to the held tile.
      const centre = drag.centre + dx;
      const toIndex = drag.slots.reduce((best, slot, index) => Math.abs(slot - centre) < Math.abs(drag.slots[best] - centre) ? index : best, 0);
      const order = drag.from.filter(id => id !== drag.tileId);
      order.splice(toIndex, 0, drag.tileId);
      const moved = order.join() !== drag.order.join();
      if (moved) drag.order = order;
      if (lifting || moved) paint();
    }
    function stopDrag() {
      doc.removeEventListener('pointermove', moveDrag);
      doc.removeEventListener('pointerup', endDrag);
      doc.removeEventListener('pointercancel', endDrag);
      const finished = drag; drag = null;
      finished?.ghost?.remove();
      return finished;
    }
    function cancelDrag() { if (drag) { stopDrag(); paint(); } }
    function endDrag(event) {
      if (event.pointerId !== drag.pointerId) return;
      const finished = stopDrag();
      // A press without travel is a tap: the click that follows selects the tile.
      if (!finished.ghost) return;
      suppressClick = true;
      const toIndex = finished.order.indexOf(finished.tileId);
      if (event.type === 'pointerup' && toIndex !== finished.from.indexOf(finished.tileId)) {
        dispatch({ type: 'move-tile', tileId: finished.tileId, toIndex });
      } else paint();
    }

    // A press on the board outside the tiles drops the selection.
    board.addEventListener('click', event => {
      if (selectedId && !event.target?.closest?.('.anagrams__tile')) { selectedId = null; paint(); }
    });
    section.addEventListener('pointerdown', gameSound.unlockAudio);
    section.addEventListener('keydown', event => {
      gameSound.unlockAudio();
      if (event.key === 'Escape' && (drag || selectedId)) { selectedId = null; cancelDrag(); paint(); }
    });
    const visibility = () => { if (doc.hidden) cancelDrag(); };
    doc.addEventListener('visibilitychange', visibility);
    section.dispose = () => {
      stopDrag(); stopCelebration();
      disposed = true;
      root.clearInterval(clockTimer); clockTimer = null;
      doc.removeEventListener('visibilitychange', visibility);
    };
    paint();
    return section;
  }
  const api = { renderAnagrams, normalizeAnagrams: model.normalizeAnagrams };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.AnagramsComponent = api;
})(typeof window !== 'undefined' ? window : globalThis);
