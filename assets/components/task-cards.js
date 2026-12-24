(function initTaskCards(root) {
  'use strict';
  const model = root.TaskCardsModel || (typeof require === 'function' ? require('./task-cards-model.js') : null);
  const studentHelp = root.StudentHelpComponent || (typeof require === 'function' ? require('./student-help.js') : null);
  // Seven colours over rows of three or two never put one colour next to itself.
  const COLORS = ['#b5d9f8', '#b5e0c5', '#f4c6e2', '#d8cefa', '#f8c6c6', '#f7e999', '#ffdd9e'];

  function freeId(items) {
    let number = 1;
    while (items.some(item => item.id === `card-${number}`)) number += 1;
    return `card-${number}`;
  }

  // Without `presentation` the cards turn on their own (the draft and the library); with it, a class
  // session sends each turn through `onAction` and shows the shared state through `updateState`.
  // `onSave` adds the form of the draft editor.
  function renderTaskCards(data, options, documentRef) {
    const settings = options || {}, doc = documentRef || root.document;
    let task = settings.presentation || model.normalizeTaskCards(data), cards = [];
    let state = settings.exerciseState || {}, interactive = settings.interactive !== false;

    const el = (tag, name, text) => {
      const node = doc.createElement(tag);
      node.className = `task-cards__${name}`;
      if (text != null) node.textContent = text;
      return node;
    };
    const button = (name, text, onClick) => {
      const node = el('button', name, text);
      node.type = 'button';
      node.addEventListener('click', onClick);
      return node;
    };
    const colorOf = index => COLORS[index % COLORS.length];
    const isOpen = id => Boolean(state.opened?.[id]);
    const section = doc.createElement('section');
    section.className = 'task-cards'; section.dataset.componentId = task.id;

    function showCards() {
      section.setAttribute('aria-label', task.instruction);
      const heading = el('div', 'heading'), grid = el('div', 'grid');
      heading.append(el('p', 'instruction', task.instruction));
      if (settings.onSave && !settings.presentation) heading.append(button('edit', 'Редактировать', showEditor));
      cards = task.items.map((item, index) => {
        const card = button('card', null, () => turn(item.id)), sides = el('span', 'sides');
        card.dataset.itemId = item.id;
        card.style.setProperty('--tc-color', colorOf(index));
        sides.append(el('span', 'number', String(index + 1)), el('span', 'task', item.task));
        card.append(sides);
        grid.append(card);
        return { item, card, name: `Card ${index + 1}` };
      });
      section.replaceChildren(heading, grid, ...(task.help ? [studentHelp.renderStudentHelp(task.help, doc)] : []));
      paint();
    }
    function paint() {
      for (const { item, card, name } of cards) {
        const open = isOpen(item.id);
        card.classList.toggle('task-cards__card--open', open);
        card.setAttribute('aria-expanded', String(open));
        // Both sides are always in the button, so its name says only what is on view.
        card.setAttribute('aria-label', open ? `${name}: ${item.task}` : name);
        card.setAttribute('aria-disabled', String(!interactive));
      }
    }
    function turn(itemId) {
      if (!interactive) return;
      const action = { type: 'set-card-open', componentId: task.id, itemId, open: !isOpen(itemId) };
      if (settings.onAction) settings.onAction(action);
      else section.updateState(model.apply(task, state, action));
    }

    // Draft editor: the tasks of the cards and the lines of Student Help in one form.
    function showEditor() {
      const form = el('form', 'form'), list = el('ol', 'form-cards'), error = el('p', 'form-error');
      const items = task.items.map(item => ({ ...item }));
      const field = (tag, name, label, value, onInput) => {
        const wrapper = el('label', name, label), input = el(tag, 'form-input');
        input.value = value;
        input.addEventListener('input', () => { onInput?.(input.value); changed(); });
        wrapper.append(input);
        return { wrapper, input };
      };
      const instruction = field('input', 'form-field', 'Инструкция', task.instruction);
      const help = studentHelp.COLUMNS.map(([name, title]) => ({ name,
        ...field('textarea', 'form-field', title, (task.help?.[name] || []).join('\n')) }));
      const add = button('form-add', '+ карточка', () => {
        items.push({ id: freeId(items), task: '' });
        paintCards(); changed();
        list.querySelectorAll('textarea')[items.length - 1].focus();
      });

      function paintCards() {
        list.replaceChildren(...items.map((item, index) => {
          const row = el('li', 'form-card');
          row.style.setProperty('--tc-color', colorOf(index));
          const { wrapper, input } = field('textarea', 'form-card-field', `Карточка ${index + 1}`, item.task, value => { item.task = value; });
          input.maxLength = model.TASK_LENGTH;
          const remove = button('form-remove', '×', () => {
            items.splice(index, 1);
            paintCards(); changed();
            list.querySelectorAll('textarea')[Math.min(index, items.length - 1)].focus();
          });
          remove.setAttribute('aria-label', `Удалить карточку ${index + 1}`);
          remove.disabled = items.length <= model.MIN_CARDS;
          row.append(wrapper, remove);
          return row;
        }));
        add.disabled = items.length >= model.MAX_CARDS;
      }
      // Empty columns together mean no Student Help; one empty column among filled ones is a mistake.
      function read() {
        const lines = help.map(({ name, input }) => [name, input.value.split('\n').map(line => line.trim()).filter(Boolean)]);
        return { instruction: instruction.input.value, items: items.map(item => ({ ...item, task: item.task.replace(/\s+/g, ' ') })),
          ...(lines.some(([, list]) => list.length) ? { help: Object.fromEntries(lines) } : {}) };
      }
      const changed = () => {
        error.textContent = '';
        settings.onDirtyChange?.(JSON.stringify(read()) !== initial, task.id);
      };
      const close = () => { settings.onDirtyChange?.(false, task.id); showCards(); };
      async function save(event) {
        event.preventDefault();
        if (form.inert) return;
        try {
          const { type, id, ...changes } = model.normalizeTaskCards({ type: task.type, id: task.id, ...read() });
          form.inert = true;
          task = model.normalizeTaskCards(await settings.onSave(changes, id));
          state = {};
          close();
        } catch (failure) {
          error.textContent = failure.message || 'Не удалось сохранить карточки.';
        } finally {
          form.inert = false;
        }
      }

      error.setAttribute('role', 'alert');
      const helpFields = el('div', 'form-help'), actions = el('div', 'form-actions'), submit = el('button', 'form-save', 'Сохранить');
      helpFields.append(...help.map(({ wrapper }) => wrapper));
      submit.type = 'submit';
      actions.append(submit, button('form-cancel', 'Отмена', close));
      form.append(instruction.wrapper, list, add, el('p', 'form-title', 'Student Help'), helpFields,
        el('p', 'form-note', 'Одна строка — один пункт. Чтобы убрать Student Help, очистите все три колонки.'), error, actions);
      form.addEventListener('submit', save);
      paintCards();
      const initial = JSON.stringify(read());
      section.replaceChildren(form);
      instruction.input.focus();
    }

    section.updateState = (next = {}) => { state = next; paint(); };
    section.setInteractive = value => { interactive = Boolean(value); paint(); };
    showCards();
    return section;
  }
  const api = { renderTaskCards, normalizeTaskCards: model.normalizeTaskCards };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TaskCardsComponent = api;
})(typeof window !== 'undefined' ? window : globalThis);
