/* «Копилка» of a class: words, explanations and pictures kept for the future.
   The same stash stands in the side panel of a lesson, on the student's class page and on a page of its own for the teacher.
   Its parts are in the other stash-*.js files, this one puts them together. */
(() => {
  'use strict';

  const { element, icon, words, comesBack } = window.StashKit;
  const { splitWords, cardKey, stateOf } = window.StashRules;
  const Saving = window.StashSaving, Review = window.StashReview;

  // How long the teacher's page gathers the news of others.
  const NEWS_DELAY = 3000;

  const isDrawing = ({ kind }) => kind === 'stroke' || kind === 'sticker';

  // `sessionId` is the lesson the page shows, if any: new cards are marked with it.
  // The stash is drawn inside `container` by the first refresh().
  function create({ classId, role, sessionId, container, notify }) {
    const teacher = role === 'teacher';
    const api = window.StashApi.connect({ classId, role, sessionId });
    let stash = null, requested = 0;

    const root = element('div', 'stash stash--loading'), main = element('div', 'stash__main'), status = element('p', 'stash__status', { textContent: 'Загружаем копилку…' });
    status.setAttribute('role', 'status');
    const overview = teacher ? window.StashOverview.create({ api, folded: Boolean(sessionId) || window.matchMedia('(max-width: 760px)').matches, refresh, notify }) : null;
    const list = window.StashList.create({ api, teacher, refresh, notify });
    const progress = element('div', 'stash__progress', { hidden: true });
    const addForm = window.StashForm.create({ submitLabel: 'Добавить', submit: addTyped, cancel: () => showForm(false) });
    const opener = element('button', 'stash__open', { type: 'button', textContent: 'Добавить карточку' });
    opener.addEventListener('click', () => showForm(true));
    const adding = element('div', 'stash__adding', { hidden: true });
    adding.append(opener, addForm.node);
    addForm.node.hidden = true;
    main.append(progress, adding, status, ...list.nodes);
    const body = element('div', 'stash__body');
    body.append(...[overview?.node, main].filter(Boolean));
    if (overview) overview.node.hidden = true;
    root.append(...[teacher && sessionId && wholeLink(), body].filter(Boolean));
    container.append(root);

    // From the narrow panel of a lesson to the page of the stash.
    function wholeLink() {
      const link = element('a', 'stash__whole', { href: `/classes/${classId}/stash`, target: '_blank', rel: 'noopener', textContent: 'Открыть целиком' });
      link.insertAdjacentHTML('beforeend', icon('open'));
      return link;
    }
    function showForm(open) {
      opener.hidden = open;
      addForm.node.hidden = !open;
      (open ? addForm : opener).focus();
    }

    // The card of the stash that is the same word or picture. What a student of a group keeps does not count for the teacher.
    function knownCards() {
      const known = new Map((stash?.cards ?? []).filter(card => !(teacher && card.studentName)).map(card => [cardKey(card), card]));
      return card => known.get(cardKey(card));
    }
    // Saves the cards the way the user chose and tells how it went; null when the choice was called off.
    async function save(cards) {
      const wanted = await Saving.choose(cards, knownCards());
      if (!wanted) return null;
      const result = await api.add(wanted);
      await refresh();
      return result;
    }
    async function addTyped({ text, note }, file) {
      const card = note.trim() ? { text, note } : splitWords(text);
      const result = file ? await api.addPicture(card, file) : await save([card]);
      if (file) await refresh();
      if (!result) return null;
      if (!result.added && !result.completed) throw new Error(Saving.describe(result));
      // A single new word is seen in the list anyway.
      return result.added === 1 && !result.known ? '' : Saving.describe(result);
    }

    // What the student has learned and what waits for repetition today.
    function renderProgress() {
      const { cards } = stash, states = cards.map(stateOf);
      const learning = cards.filter((_, index) => states[index] === 'learning');
      const learned = states.filter(state => state === 'learned').length;
      progress.hidden = !learning.length && !learned;
      if (progress.hidden) return;
      const due = Review.due(cards);
      const line = element('p', '', { textContent: [learning.length && `Учу ${words(learning.length)}`, learned && `выучено ${learned}`].filter(Boolean).join(' · ') });
      progress.replaceChildren(line);
      if (due.length) {
        const button = element('button', 'stash__review', { type: 'button', textContent: 'Повторить слова' });
        button.append(element('span', '', { textContent: due.length }));
        button.addEventListener('click', () => Review.open({ api, cards: stash.cards, onClose: refresh }));
        progress.append(button);
      } else if (learning.length) {
        const next = learning.map(card => card.progress.dueOn).sort()[0];
        progress.append(element('p', 'stash__next', { textContent: comesBack(next) === 'сегодня'
          ? `Повторение начнётся, когда в копилке будет хотя бы ${Review.WORDS_NEEDED} слова.`
          : `Следующее повторение ${comesBack(next)}.` }));
      }
    }

    function render() {
      const { cards, canAdd } = stash;
      root.classList.remove('stash--loading');
      status.textContent = cards.length ? '' : canAdd
        ? 'Здесь будут слова, пояснения и картинки, которые хочется запомнить. Выделите их на доске и нажмите «В копилку» или добавьте сами.'
        : 'Здесь появятся слова с занятий, которые стоит запомнить. Их добавляет учитель.';
      adding.hidden = !canAdd;
      if (overview) {
        overview.node.hidden = false;
        overview.render(stash);
      } else renderProgress();
      list.render(stash);
    }

    // Called at first and after every change, also by others.
    async function refresh() {
      const order = ++requested;
      let loaded;
      try { loaded = await api.load(); }
      catch (error) {
        if (stash) return;
        root.classList.remove('stash--loading');
        status.textContent = error.message;
        return;
      }
      // An answer that came late must not bring back the old list.
      if (order !== requested) return;
      stash = loaded;
      render();
    }

    let news = null;
    // Others have changed the stash. Students answer the review every few seconds, so the teacher reads their news together.
    function receiveNews() {
      if (!teacher) { refresh(); return; }
      news ??= setTimeout(() => { news = null; refresh(); }, NEWS_DELAY);
    }

    return {
      refresh, receiveNews,
      // Whether this participant may add cards now.
      canAdd: () => teacher || Boolean(stash?.canAdd),
      // Puts the objects selected on the board into the stash and says how it went.
      async saveObjects(objects) {
        const cards = Saving.cardsFrom(objects);
        if (!cards.length) { notify('В копилку можно положить слова, тексты и картинки.'); return; }
        try {
          const result = await save(cards);
          if (result) notify(`${Saving.describe(result)}${objects.some(isDrawing) ? ' Рисунки и наклейки остались на доске.' : ''}`);
        } catch (error) { notify(error.message); }
      },
    };
  }

  window.Stash = { create };
})();
