/* What gets into «Копилка»: the objects of the board as cards, the question about a text of several lines and
   the words about what was saved. */
(() => {
  'use strict';

  const { element, icon, counted } = window.StashKit;
  const { MAX_TEXT, MAX_BATCH, splitWords, splitLines, isMultiline } = window.StashRules;
  // A longer list would hide the second choice on a phone.
  const shownCards = () => window.matchMedia('(max-width: 760px)').matches ? 4 : 6;

  // What was selected on the board, from top to bottom, as cards. A single picture takes the words next to it.
  // Lines, frames and stickers stay on the board.
  function cardsFrom(objects) {
    const sorted = [...objects].sort((a, b) => a.y - b.y || a.x - b.x);
    const words = sorted.filter(({ kind, text }) => ['text', 'card', 'note'].includes(kind) && text.trim()).map(({ text }) => text.trim());
    const pictures = sorted.filter(({ kind }) => kind === 'image').map(({ asset }) => asset);
    if (pictures.length === 1) return [{ ...splitWords(words.join('\n')), picture: pictures[0] }];
    return [...words.map(splitWords), ...pictures.map(picture => ({ text: '', note: '', picture }))];
  }

  // The same cards with every line on its own.
  const apart = cards => cards.flatMap(card => isMultiline(card.text)
    ? [...splitLines(card.text), ...(card.picture ? [{ text: '', note: '', picture: card.picture }] : [])]
    : [card]);

  const countCards = count => count === 1 ? 'Одна карточка' : counted(count, 'карточка', 'карточки', 'карточек');

  function preview({ text, note, picture }, mark) {
    const node = element('span', `stash-choice__card${mark ? ' stash-choice__card--known' : ''}${isMultiline(text) ? ' stash-choice__card--text' : ''}`);
    const words = element('span', '');
    if (text) words.append(element('strong', '', { textContent: text }));
    if (note) words.append(element('span', '', { textContent: note }));
    if (picture) words.append(element('span', '', { textContent: 'Картинка' }));
    node.append(words);
    if (mark) node.append(element('em', '', { textContent: mark }));
    return node;
  }

  // One way to save: how many cards it makes and what they look like. A click on it saves at once.
  function way({ cards, hint, marks, problem, onChoose }) {
    const node = element('button', 'stash-choice__way', { type: 'button', disabled: Boolean(problem) });
    const list = element('span', 'stash-choice__cards'), shown = shownCards();
    // The new cards go first, so that they are not lost behind the ones the stash has already.
    const ordered = [...cards].sort((a, b) => Boolean(marks.get(a)) - Boolean(marks.get(b)));
    list.append(...ordered.slice(0, shown).map(card => preview(card, marks.get(card))));
    if (cards.length > shown) list.append(element('span', 'stash-choice__more', { textContent: `и ещё ${cards.length - shown}` }));
    node.append(element('b', '', { textContent: countCards(cards.length) }), element('small', '', { textContent: problem || hint }), list);
    node.addEventListener('click', () => onChoose(cards));
    return node;
  }

  // Asks how to save a text of several lines. Only the teacher knows whether it is a list of words or a rule.
  // Resolves with the cards, or with null when the window was closed. `known(card)` finds the card the stash has.
  function choose(whole, known) {
    if (!whole.some(card => isMultiline(card.text))) return Promise.resolve(whole);
    const lines = apart(whole);
    const marks = new Map([...whole, ...lines].map(card => {
      const same = known(card);
      return [card, !same ? '' : !same.note && card.note ? 'добавим перевод' : 'уже есть'];
    }));
    return new Promise(resolve => {
      // The window itself takes the focus, or its close button would look chosen.
      const dialog = element('dialog', 'stash-choice', { autofocus: true }), head = element('div', 'stash-choice__head');
      dialog.setAttribute('aria-labelledby', 'stash-choice-title');
      const close = element('button', '', { type: 'button', title: 'Закрыть', innerHTML: icon('close') });
      close.setAttribute('aria-label', 'Закрыть');
      close.addEventListener('click', () => dialog.close());
      head.append(element('h2', '', { id: 'stash-choice-title', textContent: 'Как сохранить?' }), close);
      let chosen = null;
      const onChoose = cards => { chosen = cards; dialog.close(); };
      const ways = element('div', 'stash-choice__ways');
      ways.append(
        way({ cards: lines, hint: 'Каждая строка отдельно', marks, onChoose,
          problem: lines.length > MAX_BATCH && `За один раз можно сохранить до ${MAX_BATCH} строк` }),
        way({ cards: whole, hint: whole.length === 1 ? 'Весь текст вместе' : 'Каждый текст целиком', marks, onChoose,
          problem: whole.some(({ text }) => text.length > MAX_TEXT) && `Текст длиннее ${MAX_TEXT} символов` }),
      );
      dialog.append(head, ways);
      dialog.addEventListener('close', () => { dialog.remove(); resolve(chosen); });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  // «Добавлено 2, уже были 4.»
  function describe({ added, completed, known }) {
    if (!completed && !known) return added === 1 ? 'Добавлено в копилку.' : `Добавлено в копилку: ${added}.`;
    if (!added && !completed) return known === 1 ? 'Это уже есть в копилке.' : `Нового нет: все ${known} уже в копилке.`;
    const parts = [added && `добавлено ${added}`, completed && `дополнено ${completed}`, known && (known === 1 ? 'одно уже было' : `уже были ${known}`)];
    const line = parts.filter(Boolean).join(', ');
    return `${line[0].toUpperCase()}${line.slice(1)}.`;
  }

  window.StashSaving = { cardsFrom, choose, describe };
})();
