(function initSpinWheel(root) {
  'use strict';
  const model = root.SpinWheelModel || (typeof require === 'function' ? require('./spin-wheel-model.js') : null);
  const exercises = root.ExerciseState || (typeof require === 'function' ? require('./exercise-state.js') : null);
  const gameSound = root.GameSound || (typeof require === 'function' ? require('./game-sound.js') : null);
  const SVG = 'http://www.w3.org/2000/svg';
  const SOUND_KEY = 'easyclass.spin-wheel.sound';
  const SPIN_MS = 4200;
  const TURNS = 5;
  // The wheel is drawn in a 220 × 220 box around its centre; the pointer sits on the right.
  const RADIUS = 96;
  const LABEL_END = RADIUS - 12;
  const LABEL_ROOM = LABEL_END - 28;
  const LINE_LENGTH = 12;
  const COLORS = ['#bfe6fb', '#fdd0cc', '#fdeec8', '#d3f5df', '#e9dafb', '#fde08e', '#cbd8fc', '#ffd8b5'];
  const TUNES = {
    tick: [[1150, 0, .035, .05, 'sine']],
    ding: [[1047, 0, .5, .16], [1568, .07, .7, .12]],
  };
  const mod = angle => ((angle % 360) + 360) % 360;
  const easeOut = progress => 1 - (1 - progress) ** 4;
  // A long label goes on two lines, split at the space nearest its middle.
  function labelLines(label) {
    if (label.length <= LINE_LENGTH || !label.includes(' ')) return [label];
    const middle = label.length / 2;
    let split = -1;
    for (let i = label.indexOf(' '); i !== -1; i = label.indexOf(' ', i + 1)) {
      if (split === -1 || Math.abs(i - middle) < Math.abs(split - middle)) split = i;
    }
    return [label.slice(0, split), label.slice(split + 1)];
  }

  // Without `presentation` the wheel spins on its own (the draft and the library); with it, a class
  // session sends each spin through `onAction` and the server says where the wheel stops.
  function renderSpinWheel(data, options, documentRef) {
    let settings = options || {}, doc = documentRef || root.document;
    if (options && typeof options.createElement === 'function') { doc = options; settings = {}; }
    const author = settings.presentation ? null : model.normalizeSpinWheel(data);
    const layout = author ? exercises.createLayout(author) : null;
    const task = settings.presentation || model.presentation(author);
    const ids = task.items.map(item => item.id);
    const step = 360 / ids.length;
    let state = settings.exerciseState || {}, interactive = settings.interactive !== false;
    // `shown` is the stop on screen: while the wheel turns it is still the previous one.
    let shown = state, angle = restAngle(shown), pending = false, disposed = false, animation = null;
    const spinning = () => animation !== null;
    const allowed = () => interactive && !pending && !disposed && !spinning();
    const reducedMotion = () => doc.hidden || Boolean(root.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    // Where the wheel rests with `view`'s sector under the pointer. Each spin stops a little off the
    // sector's middle; the spin number sets how far, so every screen stops at the same place.
    function restAngle(view) {
      if (!view.resultId) return step / 2;
      return -ids.indexOf(view.resultId) * step + ((view.spins * 5 % 7) / 6 - .5) * step * .6;
    }
    const sectorAt = turn => Math.floor(mod(step / 2 - turn) / step);

    const el = (tag, name, text) => {
      const node = doc.createElement(tag);
      if (name) node.className = `spin-wheel__${name}`;
      if (text != null) node.textContent = text;
      if (tag === 'button') node.type = 'button';
      return node;
    };
    const svg = (tag, attributes) => {
      const node = doc.createElementNS(SVG, tag);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      return node;
    };
    const section = el('section'); section.className = 'spin-wheel'; section.dataset.componentId = task.id;
    section.setAttribute('aria-label', task.title);
    const stage = el('div', 'stage'), wheel = el('div', 'wheel');
    const sound = gameSound.createSoundToggle(doc, { className: 'spin-wheel__sound', storageKey: SOUND_KEY, tunes: TUNES });
    const picture = svg('svg', { class: 'spin-wheel__picture', viewBox: '-110 -110 220 220', role: 'img',
      'aria-label': `Wheel: ${task.items.map(item => item.label).join(', ')}` });
    const dial = svg('g', { class: 'spin-wheel__dial' });
    const lines = task.items.map(item => labelLines(item.label));
    const longest = Math.max(...lines.flat().map(line => line.length));
    const fontSize = Math.min(11, LABEL_ROOM / (longest * .6));
    const sectors = new Map(task.items.map((item, index) => {
      const from = (index - .5) * step * Math.PI / 180, to = (index + .5) * step * Math.PI / 180;
      const point = turn => `${(RADIUS * Math.cos(turn)).toFixed(2)} ${(RADIUS * Math.sin(turn)).toFixed(2)}`;
      const sector = svg('g', { class: 'spin-wheel__sector', style: `--sw-color:${COLORS[index]}` });
      const label = svg('text', { class: 'spin-wheel__label', transform: `rotate(${index * step})`, 'font-size': fontSize.toFixed(1),
        'text-anchor': 'end', 'dominant-baseline': 'central' });
      lines[index].forEach((line, row) => {
        const span = svg('tspan', { x: LABEL_END, y: ((row - (lines[index].length - 1) / 2) * 1.15 * fontSize).toFixed(2) });
        span.textContent = line;
        label.append(span);
      });
      sector.append(svg('path', { class: 'spin-wheel__slice', d: `M0 0L${point(from)}A${RADIUS} ${RADIUS} 0 0 1 ${point(to)}Z` }), label);
      dial.append(sector);
      return [item.id, sector];
    }));
    picture.append(svg('circle', { class: 'spin-wheel__rim', r: RADIUS + 8 }), dial,
      svg('path', { class: 'spin-wheel__pointer', d: 'M93 0L110 -8.5V8.5Z' }));
    const spin = el('button', 'spin');
    const play = svg('svg', { class: 'spin-wheel__spin-icon', viewBox: '0 0 10 10', 'aria-hidden': 'true' });
    play.append(svg('path', { d: 'M2 1.2L8.6 5L2 8.8Z' }));
    spin.append(play, doc.createTextNode('Spin'));
    wheel.append(picture, spin, sound.button);
    stage.append(wheel);
    const card = el('div', 'card'); card.setAttribute('aria-live', 'polite');
    section.append(el('h2', 'title', task.title), el('p', 'instruction', task.instruction), stage, card);

    let cardSpins = null;
    function paintCard() {
      if (cardSpins === (shown.spins || 0)) return;
      cardSpins = shown.spins || 0;
      const item = task.items.find(entry => entry.id === shown.resultId);
      card.classList.toggle('spin-wheel__card--empty', !item);
      if (!item) { card.replaceChildren(el('p', 'hint', 'Press Spin to get a task.')); return; }
      card.style.setProperty('--sw-color', COLORS[ids.indexOf(item.id)]);
      const head = el('div', 'card-head');
      head.append(el('span', 'card-label', item.label), el('span', 'card-count', `${shown.used.length} / ${ids.length}`));
      card.replaceChildren(head, el('p', 'card-task', item.task));
      if (shown.used.length === ids.length) card.append(el('p', 'card-note', 'That was the last one. The next spin starts a new round.'));
    }
    function paint() {
      if (disposed) return;
      dial.setAttribute('transform', `rotate(${angle.toFixed(2)})`);
      for (const [id, sector] of sectors) {
        const current = id === shown.resultId && !spinning();
        sector.classList.toggle('spin-wheel__sector--current', current);
        sector.classList.toggle('spin-wheel__sector--used', !current && Boolean(shown.used?.includes(id)));
      }
      spin.disabled = !allowed();
      section.classList.toggle('spin-wheel--spinning', spinning());
      section.setAttribute('aria-busy', String(pending || spinning()));
      paintCard();
    }

    // The wheel turns a few times and slows down onto `target`'s sector, ticking past each border.
    function spinTo(target) {
      root.cancelAnimationFrame(animation);
      const from = angle, to = from + TURNS * 360 + mod(restAngle(target) - from);
      let started = null, sector = sectorAt(from);
      const frame = time => {
        started ??= time;
        const progress = Math.min(1, (time - started) / SPIN_MS);
        angle = from + (to - from) * easeOut(progress);
        dial.setAttribute('transform', `rotate(${angle.toFixed(2)})`);
        if (sectorAt(angle) !== sector) { sector = sectorAt(angle); sound.play('tick'); }
        if (progress < 1) { animation = root.requestAnimationFrame(frame); return; }
        animation = null; angle = mod(angle); shown = state;
        sound.play('ding');
        paint();
        if (!reducedMotion()) {
          card.animate?.([{ opacity: 0, transform: 'translateY(8px) scale(.97)' }, { opacity: 1, transform: 'none' }],
            { duration: 320, easing: 'cubic-bezier(.2, .8, .2, 1.2)' });
        }
      };
      animation = root.requestAnimationFrame(frame);
    }
    function stopSpin() { if (spinning()) { root.cancelAnimationFrame(animation); animation = null; } }
    function dispatch() {
      if (!allowed()) return;
      const action = { type: 'spin-wheel', spin: (state.spins || 0) + 1, componentId: task.id, actionId: root.crypto.randomUUID() };
      if (settings.onAction) {
        // Where the wheel stops is the server's to say; until it answers, the button waits.
        section.updateState(model.apply(task, state, action), { pending: true });
        settings.onAction(action);
      } else section.updateState(model.apply(author, state, action, layout));
    }
    section.updateState = (nextState = {}, options = {}) => {
      if (disposed) return;
      state = nextState; pending = Boolean(options.pending);
      const spins = state.spins || 0, before = shown.spins || 0;
      const animate = spins > before && options.feedback !== false && !reducedMotion()
        && typeof root.requestAnimationFrame === 'function';
      if (animate) spinTo(state);
      // A restored page, a teacher's reset or a wheel nobody can watch turning jumps straight to the stop.
      else if (spins !== before || !spinning()) { stopSpin(); shown = state; angle = restAngle(shown); }
      paint();
    };
    section.setInteractive = value => { interactive = Boolean(value); paint(); };
    section.dispose = () => { stopSpin(); disposed = true; };

    spin.addEventListener('click', dispatch);
    section.addEventListener('pointerdown', gameSound.unlockAudio);
    section.addEventListener('keydown', gameSound.unlockAudio);
    paint();
    return section;
  }
  const api = { renderSpinWheel, normalizeSpinWheel: model.normalizeSpinWheel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SpinWheelComponent = api;
})(typeof window !== 'undefined' ? window : globalThis);
