/* The review of «Копилка»: a word is asked by its translation, explanation or picture and chosen from four words of
   the same stash. The window works alike on the class page and in a lesson. */
(() => {
  'use strict';

  const { element, icon, art, today, words, comesBack } = window.StashKit;
  const Rules = window.StashRules;
  // As many as a student goes through in one sitting.
  const BATCH = 15;
  const OTHERS = 3;
  // How long the window waits for the last answers before it asks whether to close without them.
  const PATIENCE = 3000;

  const shuffle = list => list.map(value => [Math.random(), value]).sort((a, b) => a[0] - b[0]).map(([, value]) => value);
  const isPhrase = text => text.trim().includes(' ');

  // The words to choose from, each once.
  function vocabulary(cards) {
    const known = new Map();
    for (const { text, note } of cards) {
      const key = Rules.wordKey(text);
      if (key && Rules.isWord(text) && !known.has(key)) known.set(key, { key, text, meaning: Rules.wordKey(note) });
    }
    return [...known.values()];
  }
  // Another word with the same translation would be right as well.
  const othersFor = (card, all) => {
    const key = Rules.wordKey(card.text), meaning = Rules.wordKey(card.note);
    return all.filter(word => word.key !== key && !(meaning && word.meaning === meaning));
  };

  // The cards to ask today, those that waited longest first. New words wait for the ones already being learned, or in a
  // large stash a forgotten word would come back only after all of them. A word without three others to choose from is not asked.
  function due(cards) {
    const day = today(), waiting = cards.filter(card => Rules.isDue(card, day));
    if (!waiting.length) return [];
    const all = vocabulary(cards);
    return waiting.filter(card => othersFor(card, all).length >= OTHERS)
      .sort((a, b) => Boolean(a.progress.isNew) - Boolean(b.progress.isNew) || a.progress.dueOn.localeCompare(b.progress.dueOn));
  }

  // Phrases go with phrases and single words with single ones, or the length would tell the answer.
  function optionsFor(card, all) {
    const alike = word => isPhrase(word.text) === isPhrase(card.text);
    const others = shuffle(othersFor(card, all)).sort((a, b) => alike(b) - alike(a)).slice(0, OTHERS);
    return shuffle([card.text, ...others.map(({ text }) => text)]);
  }

  // `api` saves the answers, `cards` is the whole stash the student sees, `onClose` runs once the window is closed.
  function open({ api, cards, onClose }) {
    cards = cards.map(card => ({ ...card }));
    const all = vocabulary(cards);
    // The window itself takes the focus, or its close button would look chosen.
    const dialog = element('dialog', 'stash-review', { autofocus: true });
    dialog.setAttribute('aria-label', 'Повторение слов');
    let batch, queue, passed, forgotten;
    // The answers that did not reach the server yet. They go again with every next one.
    let unsaved = [], saving = Promise.resolve();

    function save(answer) {
      if (answer) unsaved.push(answer);
      saving = saving.then(async () => {
        while (unsaved.length) {
          const [{ id, remembered, day }] = unsaved;
          try { await api.answer(id, remembered, day); } catch (error) {
            // A card deleted meanwhile needs no answer and must not hold the others.
            if (error.status !== 404) return error.message;
          }
          unsaved.shift();
        }
        return '';
      });
      return saving;
    }

    let leaving = false;
    // Answers are not dropped without a word: the student may wait for the connection.
    async function leave() {
      if (leaving) return;
      if (unsaved.length) {
        leaving = true;
        const problem = await Promise.race([save(), new Promise(resolve => { setTimeout(resolve, PATIENCE, 'Сервер не отвечает.'); })]);
        leaving = false;
        if (problem && !window.confirm(`${problem}\n\nЗакрыть без последних ответов?`)) return;
      }
      dialog.close();
    }

    function start() {
      batch = due(cards).slice(0, BATCH);
      queue = [...batch];
      passed = 0;
      forgotten = new Set();
      ask();
    }

    function head() {
      const node = element('div', 'stash-review__head'), bar = element('div', 'stash-review__bar'), count = element('span', '');
      const close = element('button', '', { type: 'button', title: 'Закончить', innerHTML: icon('close') });
      close.setAttribute('aria-label', 'Закончить повторение');
      close.addEventListener('click', leave);
      bar.append(element('i', ''));
      const show = () => {
        bar.firstChild.style.width = `${passed / batch.length * 100}%`;
        count.textContent = `${passed} из ${batch.length}`;
      };
      show();
      node.append(close, bar, count);
      return { node, show };
    }

    function question({ note, picture }) {
      const node = element('div', 'stash-review__question');
      if (picture) node.append(element('img', '', { src: api.pictureUrl(picture), alt: note ? '' : 'Картинка к слову' }));
      if (note) node.append(element('p', note.length > 32 ? 'stash-review__long' : '', { textContent: note }));
      return node;
    }

    function ask() {
      const card = queue[0], progress = head();
      const options = element('div', 'stash-review__options'), result = element('div', 'stash-review__result');
      options.setAttribute('role', 'group');
      options.setAttribute('aria-label', 'Выберите слово');
      result.setAttribute('aria-live', 'polite');
      options.append(...optionsFor(card, all).map(text => {
        const button = element('button', '', { type: 'button', textContent: text });
        button.addEventListener('click', () => {
          const right = text === card.text;
          for (const option of options.children) {
            option.disabled = true;
            if (option.textContent === card.text) option.classList.add('stash-review__right');
          }
          if (!right) button.classList.add('stash-review__wrong');
          const verdict = judge(card, right);
          progress.show();
          const next = element('button', 'stash-review__next', { type: 'button', textContent: queue.length ? 'Дальше' : 'Готово' });
          next.addEventListener('click', () => queue.length ? ask() : finish());
          result.append(verdict, next);
          next.focus({ preventScroll: true });
        });
        return button;
      }));
      dialog.replaceChildren(progress.node, question(card), options, result);
    }

    // The first answer decides when the word comes back. A forgotten word is asked again at the end until it is right.
    function judge(card, right) {
      const day = today(), again = forgotten.has(card.id);
      queue.shift();
      if (!again) {
        card.progress = Rules.nextProgress(card.progress, right, day);
        save({ id: card.id, remembered: right, day });
      }
      if (right) passed++;
      else { forgotten.add(card.id); queue.push(card); }
      const node = element('p', right ? '' : 'stash-review__no');
      const learned = Rules.stateOf(card) === 'learned';
      node.append(element('strong', '', { textContent: !right ? `Правильно: ${card.text}` : learned ? 'Выучено!' : 'Верно!' }),
        !right ? 'Спросим ещё раз в конце' : learned ? 'Слово больше не будет повторяться' : `Вернётся ${comesBack(card.progress.dueOn)}`);
      return node;
    }

    function tomorrow() {
      if (!forgotten.size) return ' без единой ошибки';
      return forgotten.size === 1 ? ', одно вернётся уже завтра' : `, ${forgotten.size} вернутся уже завтра`;
    }

    function finish() {
      const left = due(cards).length;
      const title = element('h2', '', { textContent: left ? 'Отлично!' : 'На сегодня всё' });
      const summary = element('p', 'stash-review__summary', { textContent: `Повторили ${words(batch.length)}${tomorrow()}.${left ? ` Ждут ещё ${left}.` : ''}` });
      const problem = element('p', 'stash-review__problem');
      problem.setAttribute('role', 'alert');
      const list = element('ul', '');
      list.append(...batch.map(card => {
        const item = element('li', ''), learned = Rules.stateOf(card) === 'learned';
        item.append(element('strong', '', { textContent: card.text }),
          element('span', learned ? 'stash-review__learned' : '', { textContent: learned ? 'выучено' : comesBack(card.progress.dueOn) }));
        return item;
      }));
      const actions = element('div', 'stash-review__actions');
      const button = (className, textContent, onClick) => {
        const node = element('button', className, { type: 'button', textContent });
        node.addEventListener('click', onClick);
        actions.append(node);
        return node;
      };
      const retry = button('stash-review__next', 'Сохранить ещё раз', () => settle(save()));
      retry.hidden = true;
      const more = left ? button('stash-review__next', 'Повторить ещё', start) : null;
      const close = button(left ? 'stash-review__later' : 'stash-review__next', left ? 'Хватит на сегодня' : 'Закрыть', leave);
      async function settle(attempt) {
        problem.textContent = await attempt;
        retry.hidden = !problem.textContent;
      }
      dialog.replaceChildren(art('cup'), title, summary, problem, element('h3', '', { textContent: 'Когда слова вернутся' }), list, actions);
      (more ?? close).focus({ preventScroll: true });
      dialog.scrollTop = 0;
      settle(save());
    }

    // Esc is caught as a key, because a browser lets a page refuse `cancel` only once; `cancel` is the back gesture of a phone.
    dialog.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); leave(); } });
    dialog.addEventListener('cancel', event => { event.preventDefault(); leave(); });
    dialog.addEventListener('close', async () => {
      dialog.remove();
      await saving;
      onClose?.();
    });
    document.body.append(dialog);
    dialog.showModal();
    start();
  }

  window.StashReview = { due, open, WORDS_NEEDED: OTHERS + 1 };
})();
