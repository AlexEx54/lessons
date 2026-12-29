/* The cards of «Копилка» by lessons: the search, the changes of a card and the choice of many for deleting. */
(() => {
  'use strict';

  const { element, iconButton, groupTitle, formatDay, words, comesBack } = window.StashKit;
  const { STEPS, isMultiline, stateOf } = window.StashRules;

  // «е» and «ё» are one letter for the search.
  const searchKey = text => text.toLocaleLowerCase('ru').replaceAll('ё', 'е');

  // `refresh()` reads the stash again after a change, `notify` tells what went wrong.
  // `nodes` go into the page one after another and are filled by the first render(stash).
  function create({ api, teacher, refresh, notify }) {
    // `chosen` holds the cards picked for deleting, or null outside of that mode.
    // `editing` is the card being changed: its id and the form, which stays the same when the list is drawn again.
    let stash = null, editing = null, chosen = null;
    // The groups the reader opened or closed; the others keep to the rule «the latest one is open».
    const opened = new Map();
    // The control of the list that gets the focus back once the list is drawn again.
    let focusKey = null;

    const search = element('input', 'stash__search', { type: 'search', placeholder: 'Найти слово' });
    search.setAttribute('aria-label', 'Найти слово');
    search.addEventListener('input', renderList);
    const choose = element('button', 'stash__choose', { type: 'button', textContent: 'Выбрать' });
    choose.addEventListener('click', () => setChosen(chosen ? null : new Set()));
    const tools = element('div', 'stash__search-line', { hidden: true });
    tools.append(search, ...(teacher ? [choose] : []));
    const list = element('div', 'stash__list'), chosenBar = createChosenBar();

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
      editing = null;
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
      if (editing?.id !== id) return;
      focusKey = `edit:${id}`;
      editing = null;
    }
    function startEditing(card) {
      const form = window.StashForm.create({ submitLabel: 'Сохранить', card, submit: fields => change(card, fields),
        cancel: () => { stopEditing(card.id); renderList(); } });
      editing = { id: card.id, form };
      renderList();
      form.focus();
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
        control(`edit:${card.id}`, iconButton('edit', 'Изменить', () => startEditing(card))),
        control(`remove:${card.id}`, iconButton('remove', 'Удалить', () => remove([card.id], card.text ? `Удалить «${card.text}» из копилки?` : 'Удалить картинку из копилки?'))),
      );
      return node;
    }

    function renderCard(card) {
      const item = element('li', 'stash__card');
      if (card.id === editing?.id) {
        item.append(editing.form.node);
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

    function render(loaded) {
      stash = loaded;
      tools.hidden = !stash.cards.length;
      const editable = new Set(stash.cards.filter(card => card.editable).map(({ id }) => id));
      if (!editable.has(editing?.id)) editing = null;
      if (chosen) chosen = new Set([...chosen].filter(id => editable.has(id)));
      // The form is not moved from under the hands of the one who types: the news wait until it is left.
      if (!editing?.form.node.contains(document.activeElement)) renderList();
    }

    return { nodes: [tools, list, chosenBar.node], render };
  }

  window.StashList = { create };
})();
