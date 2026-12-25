/* «Копилка» of a class: words, explanations and pictures kept for the future.
   The same list stands in the side panel of a lesson, on the student's class page and in the teacher's «Классы». */
(() => {
  'use strict';

  const LOAD_FAILED = 'Не удалось открыть копилку.', SAVE_FAILED = 'Не удалось сохранить. Проверьте связь и попробуйте ещё раз.';
  const day = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });
  const dayOfYear = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' });
  // The year is shown only when it is not the current one.
  function formatDay(value) {
    const date = new Date(value);
    return (date.getFullYear() === new Date().getFullYear() ? day : dayOfYear).format(date);
  }

  function element(tag, className, fields) {
    return Object.assign(document.createElement(tag), { className, ...fields });
  }
  const ICONS = {
    edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
    remove: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
    picture: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M4 18l5.5-5 3.5 3 3-2.5 4.5 4"/>',
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

  // «umbrella — зонт» on one line is a word with its translation.
  function splitWords(value) {
    const text = value.trim();
    const [, word, note] = text.match(/^([^\n]+?)\s+[—–=-]\s+([^\n]+)$/) ?? [];
    return word ? { text: word, note } : { text, note: '' };
  }

  // What was selected on the board, from top to bottom, as cards. A single picture takes the words next to it.
  // Lines, frames and stickers stay on the board.
  function cardsFrom(objects) {
    const sorted = [...objects].sort((a, b) => a.y - b.y || a.x - b.x);
    const words = sorted.filter(({ kind, text }) => ['text', 'card', 'note'].includes(kind) && text.trim()).map(({ text }) => text.trim());
    const pictures = sorted.filter(({ kind }) => kind === 'image').map(({ asset }) => asset);
    if (pictures.length === 1) return [{ ...splitWords(words.join('\n')), picture: pictures[0] }];
    return [...words.map(splitWords), ...pictures.map(picture => ({ text: '', note: '', picture }))];
  }

  const isDrawing = ({ kind }) => kind === 'stroke' || kind === 'sticker';

  // `sessionId` is the lesson the page shows, if any: new cards are marked with it.
  // The list is drawn inside `container` by the first refresh().
  function create({ classId, role, sessionId, container, notify }) {
    let cards = null, editedId = null, requested = 0;
    const root = element('div', 'stash'), status = element('p', 'stash__status', { textContent: 'Загружаем копилку…' });
    status.setAttribute('role', 'status');
    const list = element('div', 'stash__list');
    const addForm = createForm({ submitLabel: 'Добавить', withPicture: true, submit: addTyped });
    const opener = element('button', 'stash__open', { type: 'button', textContent: 'Добавить карточку' });
    opener.addEventListener('click', () => { showForm(true); });
    showForm(false);
    root.append(opener, addForm.node, status, list);
    container.append(root);

    const address = (path = '', query = {}) => `/api/classes/${classId}/stash${path}?${new URLSearchParams({ role, ...query })}`;
    // Every failure ends as an Error with words for the reader.
    async function request(url, { method = 'GET', body, failure = SAVE_FAILED } = {}) {
      let response;
      try {
        response = await fetch(url, { method, cache: 'no-store',
          // The browser itself names the type of a form.
          ...(body instanceof FormData ? { body }
            : body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
      } catch { throw new Error(failure); }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || failure);
      return payload;
    }

    // The word with an optional explanation, for a new card and for a changed one.
    function createForm({ submitLabel, withPicture = false, card = { text: '', note: '' }, submit, cancel }) {
      const node = element('form', 'stash__form', { noValidate: true });
      const text = element('textarea', '', { rows: 1, maxLength: 1000, placeholder: 'Слово или фраза', value: card.text });
      const note = element('textarea', '', { rows: 2, maxLength: 1000, placeholder: 'Перевод или пояснение', value: card.note });
      text.setAttribute('aria-label', 'Слово или фраза');
      note.setAttribute('aria-label', 'Перевод или пояснение');
      const error = element('p', 'stash__error');
      error.setAttribute('role', 'alert');
      const actions = element('div', 'stash__form-actions');
      const file = element('input', '', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true });
      const pick = element('button', 'stash__pick', { type: 'button', title: 'Выбрать картинку', innerHTML: `${icon('picture')}<span></span>` });
      pick.setAttribute('aria-label', 'Выбрать картинку');
      const pickLabel = pick.querySelector('span');
      pick.addEventListener('click', () => file.click());
      const showPicked = () => { pickLabel.textContent = file.files[0]?.name ?? ''; };
      file.addEventListener('change', showPicked);
      const cancelButton = element('button', 'stash__cancel', { type: 'button', textContent: 'Отмена' });
      cancelButton.addEventListener('click', () => cancel ? cancel() : showForm(false));
      const save = element('button', 'stash__save', { type: 'submit', textContent: submitLabel });
      if (withPicture) actions.append(pick, file);
      actions.append(cancelButton, save);
      node.append(text, note, error, actions);
      node.addEventListener('submit', async event => {
        event.preventDefault();
        const controls = [...node.querySelectorAll('button, textarea')];
        error.textContent = '';
        if (!text.value.trim() && !card.picture && !file.files[0]) { error.textContent = 'Введите слово или фразу.'; text.focus(); return; }
        controls.forEach(control => { control.disabled = true; });
        try {
          await submit({ text: text.value, note: note.value }, file.files[0]);
          node.reset();
          showPicked();
        } catch (failure) { error.textContent = failure.message; }
        controls.forEach(control => { control.disabled = false; });
        if (node.isConnected && !node.hidden) text.focus();
      });
      // Enter finishes a word as in any short form, Shift+Enter starts a new line.
      text.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        node.requestSubmit();
      });
      return { node, focus: () => text.focus() };
    }

    function showForm(open) {
      opener.hidden = open;
      addForm.node.hidden = !open;
      if (open) addForm.focus();
      else if (root.isConnected) opener.focus();
    }

    async function save(added) {
      await request(address(), { method: 'POST', body: { cards: added, sessionId } });
      await refresh();
    }
    async function addTyped({ text, note }, file) {
      const words = note.trim() ? { text, note } : splitWords(text);
      if (!file) { await save([words]); return; }
      const form = new FormData();
      form.append('text', words.text);
      form.append('note', words.note);
      form.append('picture', file);
      await request(address('/pictures', sessionId ? { session: sessionId } : {}), { method: 'POST', body: form });
      await refresh();
    }
    async function change(card, words) {
      await request(address(`/${card.id}`), { method: 'PATCH', body: words });
      editedId = null;
      await refresh();
    }
    async function remove(card) {
      if (!window.confirm(card.text ? `Удалить «${card.text}» из копилки?` : 'Удалить картинку из копилки?')) return;
      try {
        await request(address(`/${card.id}`), { method: 'DELETE' });
        await refresh();
      } catch (error) { notify(error.message); }
    }

    function iconButton(name, label, onClick) {
      const button = element('button', 'stash__icon', { type: 'button', title: label, innerHTML: icon(name) });
      button.setAttribute('aria-label', label);
      button.addEventListener('click', onClick);
      return button;
    }

    function ownerLabel(card) {
      if (card.studentName === undefined) return '';
      if (role === 'teacher') return card.studentName ?? '';
      return card.editable ? '' : 'От учителя';
    }

    function renderCard(card) {
      const item = element('li', 'stash__card');
      if (card.id === editedId) {
        const form = createForm({ submitLabel: 'Сохранить', card, submit: words => change(card, words), cancel: () => { editedId = null; render(); } });
        item.append(form.node);
        return item;
      }
      if (card.picture) {
        const source = address(`/pictures/${card.picture}`);
        const link = element('a', 'stash__picture', { href: source, target: '_blank', rel: 'noopener' });
        link.append(element('img', '', { src: source, alt: card.text || 'Картинка', loading: 'lazy' }));
        item.append(link);
      }
      const words = element('div', 'stash__words');
      if (card.text) words.append(element('strong', '', { textContent: card.text }));
      if (card.note) words.append(element('p', '', { textContent: card.note }));
      const owner = ownerLabel(card);
      if (owner) words.append(element('small', '', { textContent: owner }));
      item.append(words);
      if (card.editable) {
        const tools = element('div', 'stash__tools');
        tools.append(
          iconButton('edit', 'Изменить', () => { editedId = card.id; render(); list.querySelector('.stash__form textarea').focus(); }),
          iconButton('remove', 'Удалить', () => remove(card)),
        );
        item.append(tools);
      }
      return item;
    }

    // Cards of one lesson stand together, the others go by the day they were added.
    function groupOf({ lesson, createdAt }) {
      if (lesson) return { key: lesson.id, title: lesson.title, date: formatDay(lesson.scheduledAt) };
      return { key: formatDay(createdAt), title: formatDay(createdAt), date: '' };
    }

    function render() {
      status.textContent = cards.length ? '' : 'Здесь будут слова, пояснения и картинки, которые хочется запомнить. Выделите их на доске и нажмите «В копилку» или добавьте сами.';
      const groups = new Map();
      for (const card of cards) {
        const group = groupOf(card);
        if (!groups.has(group.key)) {
          const section = element('section', 'stash__group'), heading = element('h4', '', { textContent: group.title });
          if (group.date) heading.append(element('span', '', { textContent: group.date }));
          const items = element('ul', '');
          section.append(heading, items);
          groups.set(group.key, { section, items });
        }
        groups.get(group.key).items.append(renderCard(card));
      }
      list.replaceChildren(...[...groups.values()].map(({ section }) => section));
    }

    // Called at first and after every change, also by others. A card being edited keeps its form until it is finished.
    async function refresh() {
      const order = ++requested;
      let loaded;
      try {
        ({ cards: loaded } = await request(address(), { failure: LOAD_FAILED }));
      } catch (error) {
        if (!cards) status.textContent = error.message;
        return;
      }
      // An answer that came late must not bring back the old list.
      if (order !== requested) return;
      cards = loaded;
      if (!cards.some(card => card.id === editedId)) editedId = null;
      if (!editedId) render();
    }

    return {
      refresh,
      // Puts the objects selected on the board into the stash and says how it went.
      async saveObjects(objects) {
        const added = cardsFrom(objects);
        if (!added.length) { notify('В копилку можно положить слова, тексты и картинки.'); return; }
        try {
          await save(added);
          const done = added.length === 1 ? 'Добавлено в копилку.' : `Добавлено в копилку: ${added.length}.`;
          notify(objects.some(isDrawing) ? `${done} Рисунки и наклейки остались на доске.` : done);
        } catch (error) { notify(error.message); }
      },
    };
  }

  window.Stash = { create, cardsFrom };
})();
