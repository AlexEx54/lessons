/* «Копилка» of a class: words, explanations and pictures kept for the future.
   The same list stands in the side panel of a lesson, on the student's class page and in the teacher's «Классы». */
(() => {
  'use strict';

  const { element, icon, iconButton, art, groupTitle, formatDay, words, comesBack } = window.StashKit;
  const { STEPS, splitWords, isMultiline, cardKey, stateOf } = window.StashRules;
  const Saving = window.StashSaving, Review = window.StashReview;

  const isDrawing = ({ kind }) => kind === 'stroke' || kind === 'sticker';
  // «е» and «ё» are one letter for the search.
  const searchKey = text => text.toLocaleLowerCase('ru').replaceAll('ё', 'е');

  // `sessionId` is the lesson the page shows, if any: new cards are marked with it.
  // The list is drawn inside `container` by the first refresh().
  function create({ classId, role, sessionId, container, notify }) {
    const teacher = role === 'teacher';
    const api = window.StashApi.connect({ classId, role, sessionId });
    // `chosen` holds the cards picked for deleting, or null outside of that mode.
    let stash = null, editedId = null, chosen = null, requested = 0;
    // The groups the reader opened or closed; the others keep to the rule «the latest one is open».
    const opened = new Map();
    // The control of the list that gets the focus back once the list is drawn again.
    let focusKey = null;

    const root = element('div', 'stash stash--loading'), main = element('div', 'stash__main'), status = element('p', 'stash__status', { textContent: 'Загружаем копилку…' });
    status.setAttribute('role', 'status');
    const overview = teacher ? window.StashOverview.create({ api, folded: Boolean(sessionId) || window.matchMedia('(max-width: 760px)').matches, refresh, notify }) : null;
    const progress = element('div', 'stash__progress', { hidden: true });
    const addForm = window.StashForm.create({ submitLabel: 'Добавить', submit: addTyped, cancel: () => showForm(false) });
    const opener = element('button', 'stash__open', { type: 'button', textContent: 'Добавить карточку' });
    opener.addEventListener('click', () => showForm(true));
    const adding = element('div', 'stash__adding', { hidden: true });
    adding.append(opener, addForm.node);
    addForm.node.hidden = true;
    const search = element('input', 'stash__search', { type: 'search', placeholder: 'Найти слово' });
    search.setAttribute('aria-label', 'Найти слово');
    search.addEventListener('input', renderList);
    const choose = element('button', 'stash__choose', { type: 'button', textContent: 'Выбрать' });
    choose.addEventListener('click', () => setChosen(chosen ? null : new Set()));
    const tools = element('div', 'stash__search-line', { hidden: true });
    tools.append(search, ...(teacher ? [choose] : []));
    const list = element('div', 'stash__list'), chosenBar = createChosenBar();
    main.append(progress, adding, status, tools, list, chosenBar.node);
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
    async function change(card, fields) {
      await api.change(card.id, fields);
      stopEditing(card.id);
      await refresh();
    }
    async function remove(ids, question) {
      if (!window.confirm(question)) return false;
      try {
        await api.remove(ids);
        await refresh();
        return true;
      } catch (error) { notify(error.message); return false; }
    }

    function createChosenBar() {
      const node = element('div', 'stash__chosen', { hidden: true }), count = element('span', '');
      const removeButton = element('button', 'stash__remove', { type: 'button', textContent: 'Удалить' });
      const cancel = element('button', 'stash__cancel', { type: 'button', textContent: 'Отмена' });
      removeButton.addEventListener('click', async () => {
        const ids = [...chosen];
        if (await remove(ids, `Удалить из копилки ${words(ids.length)}?`)) setChosen(null);
      });
      cancel.addEventListener('click', () => setChosen(null));
      node.append(count, cancel, removeButton);
      return { node, show() {
        node.hidden = !chosen;
        count.textContent = chosen?.size ? `Выбрано: ${chosen.size}` : 'Отметьте карточки';
        removeButton.disabled = !chosen?.size;
      } };
    }
    function setChosen(next) {
      chosen = next;
      editedId = null;
      renderList();
    }
    function checkbox(key, label, ids) {
      const input = control(key, element('input', '', { type: 'checkbox', checked: ids.every(id => chosen.has(id)) }));
      input.setAttribute('aria-label', label);
      input.addEventListener('change', () => {
        ids.forEach(id => input.checked ? chosen.add(id) : chosen.delete(id));
        renderList();
      });
      return input;
    }

    // Marks a control that can be found again after the list is drawn anew.
    function control(key, node) {
      node.dataset.key = key;
      return node;
    }
    // The focus returns to the pencil of the card that was being edited.
    function stopEditing(id) {
      if (editedId === id) focusKey = `edit:${id}`;
      editedId = null;
    }

    function ownerLabel(card) {
      if (!stash.isGroup) return '';
      if (teacher) return card.studentName ?? '';
      return card.studentName ? '' : 'От учителя';
    }

    // How well the word is learned: a dot for each time it was remembered in a row.
    function steps({ step }) {
      const node = element('span', 'stash__steps', { title: `Повторений: ${step} из ${STEPS.length}` });
      node.setAttribute('role', 'img');
      node.setAttribute('aria-label', node.title);
      node.append(...STEPS.map((_, index) => element('i', index < step ? 'stash__step-done' : '')));
      return node;
    }
    // The teacher reads when the word comes back, the student sees the dots.
    function stateLabel(card) {
      const state = stateOf(card);
      if (!teacher) return state === 'learning' ? steps(card.progress) : null;
      const label = state === 'off' ? 'не повторяется' : state === 'missing' ? (card.text ? 'без перевода' : 'без слова')
        : state === 'learning' && card.progress ? comesBack(card.progress.dueOn) : '';
      return label ? element('span', 'stash__state', { textContent: label }) : null;
    }

    function repeatButton(card) {
      const button = control(`repeat:${card.id}`, iconButton('repeat', card.repeats ? 'Не повторять' : 'Повторять', async () => {
        try { await change(card, { repeats: !card.repeats }); } catch (error) { notify(error.message); }
      }));
      button.classList.toggle('stash__icon--off', !card.repeats);
      return button;
    }
    function cardTools(card) {
      const node = element('div', 'stash__tools');
      if (teacher && !['text', 'missing'].includes(stateOf(card))) node.append(repeatButton(card));
      node.append(
        control(`edit:${card.id}`, iconButton('edit', 'Изменить', () => { editedId = card.id; renderList(); list.querySelector('.stash__form textarea').focus(); })),
        control(`remove:${card.id}`, iconButton('remove', 'Удалить', () => remove([card.id], card.text ? `Удалить «${card.text}» из копилки?` : 'Удалить картинку из копилки?'))),
      );
      return node;
    }

    function renderCard(card) {
      const item = element('li', 'stash__card');
      if (card.id === editedId) {
        const form = window.StashForm.create({ submitLabel: 'Сохранить', card, submit: fields => change(card, fields),
          cancel: () => { stopEditing(card.id); renderList(); } });
        item.append(form.node);
        return item;
      }
      if (chosen) item.append(checkbox(`choose:${card.id}`, `Выбрать «${card.text || 'картинку'}»`, [card.id]));
      if (card.picture) {
        const source = api.pictureUrl(card.picture);
        const link = element('a', 'stash__picture', { href: source, target: '_blank', rel: 'noopener' });
        link.append(element('img', '', { src: source, alt: card.text || 'Картинка', loading: 'lazy' }));
        item.append(link);
      }
      const text = element('div', 'stash__words');
      if (card.text) text.append(element('strong', isMultiline(card.text) ? 'stash__text' : '', { textContent: card.text }));
      if (card.note) text.append(element('p', '', { textContent: card.note }));
      const owner = ownerLabel(card);
      if (owner) text.append(element('small', '', { textContent: owner }));
      item.append(text);
      const label = stateLabel(card);
      if (label) item.append(label);
      if (card.editable && !chosen) item.append(cardTools(card));
      return item;
    }

    // Learned words leave their lessons. The other cards of one lesson stand together, the rest go by the day they were added.
    function groupOf(card) {
      if (stateOf(card) === 'learned') return { key: 'learned', title: 'Выучено', date: '', picture: 'cup' };
      if (card.lesson) return { key: card.lesson.id, title: card.lesson.title, date: formatDay(card.lesson.scheduledAt) };
      return { key: formatDay(card.createdAt), title: formatDay(card.createdAt), date: '' };
    }
    function renderGroup({ key, title, date, picture, cards }, isOpen) {
      const node = element('details', 'stash__group', { open: isOpen });
      const summary = control(`group:${key}`, groupTitle(title, { aside: [date, words(cards.length)].filter(Boolean).join(' · '), picture }));
      summary.addEventListener('click', () => { opened.set(key, !node.open); });
      const items = element('ul', '');
      if (chosen) {
        const label = element('label', 'stash__all');
        label.append(checkbox(`all:${key}`, `Выбрать все: ${title}`, cards.map(({ id }) => id)), 'Выбрать все');
        node.append(summary, label, items);
      } else node.append(summary, items);
      items.append(...cards.map(renderCard));
      return node;
    }

    function renderList() {
      const key = focusKey ?? (list.contains(document.activeElement) ? document.activeElement.dataset.key : null);
      focusKey = null;
      const query = searchKey(search.value.trim());
      const found = stash.cards.filter(({ text, note }) => searchKey(`${text} ${note}`).includes(query));
      const groups = new Map();
      for (const card of found) {
        const group = groupOf(card);
        if (!groups.has(group.key)) groups.set(group.key, { ...group, cards: [] });
        groups.get(group.key).cards.push(card);
      }
      const learned = groups.get('learned');
      groups.delete('learned');
      const ordered = [...groups.values(), ...(learned ? [learned] : [])];
      list.replaceChildren(...ordered.map((group, index) =>
        renderGroup(group, Boolean(query) || (opened.get(group.key) ?? (index === 0 && group !== learned)))));
      if (query && !found.length) list.append(element('p', 'stash__status', { textContent: 'Такого слова в копилке нет.' }));
      if (key) [...list.querySelectorAll('[data-key]')].find(node => node.dataset.key === key)?.focus({ preventScroll: true });
      choose.hidden = Boolean(chosen);
      chosenBar.show();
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
      tools.hidden = !cards.length;
      if (overview) {
        overview.node.hidden = false;
        overview.render(stash);
      } else renderProgress();
      if (!editedId) renderList();
    }

    // Called at first and after every change, also by others. A card being edited keeps its form until it is finished.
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
      const editable = new Set(stash.cards.filter(card => card.editable).map(({ id }) => id));
      if (!editable.has(editedId)) editedId = null;
      if (chosen) chosen = new Set([...chosen].filter(id => editable.has(id)));
      render();
    }

    return {
      refresh,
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
