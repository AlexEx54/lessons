(function initTaskCards(root) {
  'use strict';
  const model = root.TaskCardsModel || (typeof require === 'function' ? require('./task-cards-model.js') : null);
  const studentHelp = root.StudentHelpComponent || (typeof require === 'function' ? require('./student-help.js') : null);
  // Seven colours over rows of three or two never put one colour next to itself.
  const COLORS = ['#b5d9f8', '#b5e0c5', '#f4c6e2', '#d8cefa', '#f8c6c6', '#f7e999', '#ffdd9e'];

  // Without `presentation` the cards turn on their own (the draft and the library); with it, a class
  // session sends each turn through `onAction` and shows the shared state through `updateState`.
  function renderTaskCards(data, options, documentRef) {
    const settings = options || {}, doc = documentRef || root.document;
    const task = settings.presentation || model.normalizeTaskCards(data);
    let state = settings.exerciseState || {}, interactive = settings.interactive !== false;

    const el = (tag, name, text) => {
      const node = doc.createElement(tag);
      node.className = `task-cards__${name}`;
      if (text != null) node.textContent = text;
      return node;
    };
    const isOpen = id => Boolean(state.opened?.[id]);
    const section = doc.createElement('section');
    section.className = 'task-cards'; section.dataset.componentId = task.id;
    section.setAttribute('aria-label', task.instruction);
    const grid = el('div', 'grid');
    const cards = task.items.map((item, index) => {
      const button = el('button', 'card'), sides = el('span', 'sides');
      button.type = 'button';
      button.dataset.itemId = item.id;
      button.style.setProperty('--tc-color', COLORS[index % COLORS.length]);
      sides.append(el('span', 'number', String(index + 1)), el('span', 'task', item.task));
      button.append(sides);
      button.addEventListener('click', () => turn(item.id));
      grid.append(button);
      return { item, button, name: `Card ${index + 1}` };
    });
    section.append(el('p', 'instruction', task.instruction), grid);
    if (task.help) section.append(studentHelp.renderStudentHelp(task.help, doc));

    function paint() {
      for (const { item, button, name } of cards) {
        const open = isOpen(item.id);
        button.classList.toggle('task-cards__card--open', open);
        button.setAttribute('aria-expanded', String(open));
        // Both sides are always in the button, so its name says only what is on view.
        button.setAttribute('aria-label', open ? `${name}: ${item.task}` : name);
        button.setAttribute('aria-disabled', String(!interactive));
      }
    }
    function turn(itemId) {
      if (!interactive) return;
      const action = { type: 'set-card-open', componentId: task.id, itemId, open: !isOpen(itemId) };
      if (settings.onAction) settings.onAction(action);
      else section.updateState(model.apply(task, state, action));
    }
    section.updateState = (next = {}) => { state = next; paint(); };
    section.setInteractive = value => { interactive = Boolean(value); paint(); };
    paint();
    return section;
  }
  const api = { renderTaskCards, normalizeTaskCards: model.normalizeTaskCards };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TaskCardsComponent = api;
})(typeof window !== 'undefined' ? window : globalThis);
