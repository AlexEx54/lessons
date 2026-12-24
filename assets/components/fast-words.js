(function initFastWords(root) {
  'use strict';
  const load = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const model = load('FastWordsModel', './fast-words-model.js');
  const exercises = load('ExerciseState', './exercise-state.js');
  const gameSound = load('GameSound', './game-sound.js');
  const speech = load('WordSpeech', './word-speech.js');
  const picturesEditor = load('ItemPicturesEditor', './item-pictures-editor.js');
  // How often the board looks at the clock while a game is on.
  const TICK_MS = 100;
  // The bar turns red when less than this is left.
  const LOW_LEVEL = .25;
  const SOUND_KEY = 'easyclass.fast-words.sound';
  const CATS = { idle: '/assets/anagrams/cat-idle.webp', happy: '/assets/sentence-builder/happy-cat.png',
    run: '/assets/fast-words/cat-run.webp', tired: '/assets/fast-words/cat-tired.webp' };
  // Each note: [frequency in Hz, start and length in seconds, volume, wave].
  const TUNES = {
    tick: [[1320, 0, .05, .06, 'sine']],
    right: [[880, 0, .14, .13], [1319, .07, .24, .13]],
    wrong: [[233, 0, .16, .12], [185, .1, .24, .12]],
    finish: [[523, 0, .2, .16], [659, .13, .2, .16], [784, .26, .2, .16], [1047, .39, .6, .18]],
    timeUp: [[392, 0, .22, .14], [330, .18, .22, .14], [262, .36, .5, .14]],
  };

  // Without `presentation` the component plays on its own (the draft); with it, a class session sends
  // each action through `onAction`, and the shared state comes back through `updateState`.
  // The board is a picture of that state at the current moment, so a timer only repaints it.
  function renderFastWords(data, options, documentRef) {
    const settings = options || {}, doc = documentRef || root.document;
    const author = settings.presentation ? null : model.normalizeFastWords(data);
    const task = settings.presentation || model.presentation(author, exercises.createLayout(author));
    const items = new Map(task.items.map(item => [item.id, item]));
    const teacher = settings.viewerRole === 'teacher';
    // In a class the word is said on the student's side only: two voices would echo through the call.
    const speaks = !(settings.presentation && teacher);
    const now = settings.now || (() => Date.now());
    let state = settings.exerciseState || {}, interactive = settings.interactive !== false, disposed = false, timer = null;

    const el = (tag, name, text) => {
      const node = doc.createElement(tag);
      if (name) node.className = `fast-words__${name}`;
      if (text != null) node.textContent = text;
      if (tag === 'button') node.type = 'button';
      return node;
    };
    const button = (name, text, onClick) => {
      const node = el('button', name, text);
      node.addEventListener('click', onClick);
      return node;
    };
    const image = (name, src) => Object.assign(el('img', name), { src, alt: '', draggable: false });
    // Repainting the same text would make a screen reader say it again.
    const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

    const section = el('section'); section.className = 'fast-words'; section.dataset.componentId = task.id;
    section.setAttribute('aria-label', task.title);
    const board = el('div', 'board');
    const sound = gameSound.createSoundToggle(doc, { className: 'fast-words__sound', storageKey: SOUND_KEY, tunes: TUNES });
    sound.button.addEventListener('click', () => { if (!sound.isOn()) speech.stopSpeech(); });
    const leave = button('leave', '✕', () => dispatch({ type: 'leave-game' }));
    leave.setAttribute('aria-label', 'Leave the game');
    const counter = el('div', 'counter'), score = el('div', 'score');
    const word = button('word', '', () => { if (shown) speech.speakWord(items.get(shown.question.itemId).word); });
    const ready = el('div', 'ready', 'Get ready!');
    const pictures = el('div', 'pictures');
    const track = el('div', 'track'), fill = el('div', 'fill'), runner = image('runner', CATS.run);
    track.append(fill, runner);
    const menu = el('div', 'menu'), menuTitle = el('strong', 'menu-title'), result = el('p', 'result'), menuCat = image('menu-cat', CATS.idle);
    const starts = [['fast', 'Fast', 'Beat the clock'], ['slow', 'Slow', 'No timer']].map(([mode, title, note]) => {
      const start = button('start', null, () => dispatch({ type: 'start-game', mode, game: (state.game || 0) + 1 }));
      start.classList.add(`fast-words__start--${mode}`);
      start.append(el('strong', '', title), el('span', '', note));
      return start;
    });
    const choice = el('div', 'choice'); choice.append(...starts);
    menu.append(menuTitle, result, choice, menuCat);
    board.append(leave, counter, score, sound.button, word, ready, pictures, track, menu);
    const status = el('p', 'status'); status.setAttribute('role', 'status');
    section.append(el('h2', 'title', task.title), el('p', 'instruction', task.instruction), board, status);
    const pace = teacher ? paceControl() : null;
    if (pace) section.append(pace.node);
    // Only the draft's editor passes `onUpload`: a class or library page never shows this list.
    if (author && typeof settings.onUpload === 'function') {
      section.append(picturesEditor.renderItemPicturesEditor(doc, author.items, {
        onUpload: (file, itemId) => settings.onUpload(file, task.id, itemId),
        onDelete: settings.onDelete && (itemId => settings.onDelete(task.id, itemId)),
        onMessage: settings.onMessage,
        onPictures(saved) {
          for (const { id, imageSrc } of saved) items.get(id).imageSrc = imageSrc;
          // The question on the board is drawn anew with the new pictures.
          shown = null;
          paint();
        },
      }));
    }

    function paceControl() {
      const node = el('div', 'pace'), value = el('output', 'pace-value');
      const step = (name, text, change) => {
        const control = button('pace-step', text, () => dispatch({ type: 'set-pace', pace: model.paceOf(state) + change }));
        control.setAttribute('aria-label', name); control.title = name;
        return control;
      };
      const { min, max, step: size } = model.PACE;
      const slower = step('Медленнее', `− ${size}%`, -size), faster = step('Быстрее', `+ ${size}%`, size);
      node.setAttribute('role', 'group'); node.setAttribute('aria-label', 'Темп игры');
      node.append(el('span', 'pace-label', 'Темп игры'), slower, value, faster, el('span', 'pace-note', 'Видите только вы'));
      return { node, paint() {
        const current = model.paceOf(state);
        node.hidden = state.mode === 'slow';
        setText(value, `${current}%`);
        slower.disabled = !interactive || current <= min;
        faster.disabled = !interactive || current >= max;
      } };
    }

    // The question on the board: `{ key, question, index }`, or null when there is none.
    let shown = null, spokenKey = null, shownPhase = null, dealt = { game: null, questions: [] };
    function questionOnBoard(phase) {
      if (phase !== 'question' && phase !== 'answered') return null;
      if (dealt.game !== state.game) dealt = { game: state.game, questions: model.gameQuestions(task, state.game) };
      // After an answer the question just answered stays on show.
      const index = phase === 'answered' ? state.index - 1 : state.index, key = `${state.game}:${index}`;
      return shown?.key === key ? shown : { key, index, question: dealt.questions[index] };
    }
    function makePicture(id, index) {
      const { word: name, imageSrc } = items.get(id);
      const picture = button('picture', null, () => dispatch({ type: 'pick-picture', itemId: id }));
      picture.dataset.itemId = id;
      picture.setAttribute('aria-label', `Picture ${index + 1}`);
      // A picture that is not drawn yet is replaced by its word, so the game still works.
      picture.append(imageSrc ? image('image', imageSrc) : el('span', 'picture-word', name));
      return picture;
    }
    function paintQuestion(phase) {
      const next = questionOnBoard(phase);
      if (next !== shown) {
        shown = next;
        pictures.replaceChildren(...(shown ? shown.question.optionIds.map(makePicture) : []));
        pictures.dataset.count = String(shown?.question.optionIds.length || 0);
        setText(word, shown ? items.get(shown.question.itemId).word : '');
        word.setAttribute('aria-label', shown ? `${word.textContent}. Listen again` : '');
      }
      if (!shown) return;
      const { itemId, optionIds } = shown.question, answered = phase === 'answered';
      const gone = answered ? optionIds.filter(id => id !== itemId) : model.goneOptions(shown.question, state, now());
      for (const picture of pictures.children) {
        const id = picture.dataset.itemId, wrong = !answered && state.wrong.includes(id);
        picture.classList.toggle('fast-words__picture--right', answered && id === itemId);
        picture.classList.toggle('fast-words__picture--wrong', wrong);
        picture.classList.toggle('fast-words__picture--gone', gone.includes(id) && !wrong);
        picture.disabled = !interactive || answered || gone.includes(id);
      }
    }
    function paintTrack() {
      const level = model.barLevel(task, state, now());
      // The slow game has no time to show, so the cat runs with the questions.
      const part = level ?? Math.min(1, (state.index || 0) / task.questions);
      track.style.setProperty('--fw-part', part.toFixed(3));
      track.classList.toggle('fast-words__track--slow', level === null);
      track.classList.toggle('fast-words__track--low', level !== null && level < LOW_LEVEL);
    }
    function paintMenu(phase) {
      const over = phase === 'over';
      setText(menuTitle, !over ? 'Fast words' : state.timeUp ? 'Time’s up!' : 'Well done!');
      setText(result, over ? `Score ${state.score} · ${state.clean} of ${task.questions} right first time` : '');
      result.hidden = !over;
      const cat = !over ? CATS.idle : state.timeUp ? CATS.tired : CATS.happy;
      if (menuCat.src !== cat) menuCat.src = cat;
      for (const start of starts) start.disabled = !interactive;
    }
    function paint() {
      if (disposed) return;
      const phase = model.phase(task, state, now()), playing = phase !== 'idle' && phase !== 'over';
      board.dataset.phase = phase;
      menu.hidden = playing;
      for (const node of [leave, counter, score, track]) node.hidden = !playing;
      ready.hidden = phase !== 'ready';
      paintQuestion(phase);
      word.hidden = pictures.hidden = !shown;
      leave.disabled = !interactive;
      if (playing) {
        setText(counter, `${Math.min(state.index + (phase === 'answered' ? 0 : 1), task.questions)}/${task.questions}`);
        setText(score, String(state.score));
        score.setAttribute('aria-label', `Score: ${state.score}`);
        paintTrack();
      } else paintMenu(phase);
      pace?.paint();
      if (phase !== shownPhase) enterPhase(phase);
      if (playing && !timer) timer = root.setInterval(tick, TICK_MS);
      if (!playing) stopTimer();
    }
    // Sounds and announcements of a phase that has just begun; a page opened in the middle of it is quiet.
    function enterPhase(phase) {
      const opened = shownPhase === null, finished = phase === 'over' && !opened;
      shownPhase = phase;
      if (phase === 'question' && spokenKey !== shown.key) {
        spokenKey = shown.key;
        if (speaks && sound.isOn() && !opened) speech.speakWord(word.textContent);
      }
      if (finished) sound.play(state.timeUp ? 'timeUp' : 'finish');
      setText(status, finished ? `${menuTitle.textContent} ${result.textContent}` : phase === 'question' ? word.textContent : '');
    }
    function stopTimer() { root.clearInterval(timer); timer = null; }
    function tick() {
      paint();
      if (interactive && model.phase(task, state, now()) === 'question' && model.barLevel(task, state, now()) === 0) dispatch({ type: 'end-time' });
    }

    function dispatch(action) {
      if (!interactive || disposed) return;
      const full = { game: state.game, index: state.index, ...action, at: now(), componentId: task.id, actionId: root.crypto.randomUUID() };
      if (settings.onAction) settings.onAction(full);
      else section.updateState(model.apply(task, state, full));
    }
    section.updateState = (nextState = {}) => {
      if (disposed) return;
      const previous = state;
      state = nextState;
      if (previous.mode && previous.game === state.game) {
        if (state.index > previous.index) sound.play('right');
        else if (state.wrong?.length > previous.wrong.length) sound.play('wrong');
      }
      paint();
    };
    section.setInteractive = value => { interactive = Boolean(value); paint(); };
    section.dispose = () => { disposed = true; stopTimer(); speech.stopSpeech(); };
    for (const press of ['pointerdown', 'keydown']) {
      section.addEventListener(press, () => { gameSound.unlockAudio(); if (speaks) speech.unlockSpeech(); });
    }
    paint();
    return section;
  }
  const api = { renderFastWords, normalizeFastWords: model.normalizeFastWords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FastWordsComponent = api;
})(typeof window !== 'undefined' ? window : globalThis);
