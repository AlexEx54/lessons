(function initTaskCardsModel(root) {
  'use strict';
  // Task cards: a grid of numbered cards, each with one short speaking task on its back, and one Student Help
  // for all of them. Both roles turn the cards, and a turned card stays open until someone turns it back.
  const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  const MIN_CARDS = 3;
  const MAX_CARDS = 12;
  const TASK_LENGTH = 120;
  const HELP_LISTS = ['vocabulary', 'phrases', 'sentenceStarters'];
  const MAX_HELP_LINES = 12;
  const HELP_LINE_LENGTH = 80;
  function fail(message) { throw Object.assign(new Error(message), { statusCode: 400 }); }
  function keys(value, allowed) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !allowed.includes(key))) fail('Некорректные поля карточек с заданиями.');
  }
  function plain(value, maximum, what) {
    if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[<>\r\n]/.test(value)) {
      fail(`${what}: нужен обычный текст длиной до ${maximum} символов.`);
    }
    return value.trim().replace(/\s+/g, ' ');
  }
  function normalizeHelp(help) {
    keys(help, HELP_LISTS);
    return Object.fromEntries(HELP_LISTS.map((name, column) => {
      const lines = help[name];
      if (!Array.isArray(lines) || !lines.length || lines.length > MAX_HELP_LINES) {
        fail(`В каждой колонке Student Help должно быть от 1 до ${MAX_HELP_LINES} строк.`);
      }
      return [name, lines.map((line, i) => plain(line, HELP_LINE_LENGTH, `Student Help, колонка ${column + 1}, строка ${i + 1}`))];
    }));
  }
  // `help` is optional: without it the cards stand alone.
  function normalizeTaskCards(data) {
    keys(data, ['type', 'id', 'instruction', 'items', 'help']);
    if (data.type !== 'taskCards' || typeof data.id !== 'string' || !ID.test(data.id)) fail('Некорректный id карточек с заданиями.');
    if (!Array.isArray(data.items) || data.items.length < MIN_CARDS || data.items.length > MAX_CARDS) {
      fail(`Карточек с заданиями должно быть от ${MIN_CARDS} до ${MAX_CARDS}.`);
    }
    const ids = new Set();
    const items = data.items.map((item, index) => {
      keys(item, ['id', 'task']);
      if (typeof item.id !== 'string' || !ID.test(item.id) || ids.has(item.id)) fail('Id карточек должны быть уникальными.');
      ids.add(item.id);
      return { id: item.id, task: plain(item.task, TASK_LENGTH, `Карточка ${index + 1}`) };
    });
    return { type: data.type, id: data.id, instruction: plain(data.instruction, 500, 'Инструкция'), items,
      ...(data.help === undefined ? {} : { help: normalizeHelp(data.help) }) };
  }
  // The action names the side it wants, not a flip, so two people opening one card at once leave it open.
  function apply(component, previous = {}, action) {
    if (action.type !== 'set-card-open') fail('Неизвестное действие карточек.');
    if (!component.items.some(item => item.id === action.itemId) || typeof action.open !== 'boolean') fail('Некорректная карточка.');
    return { ...previous, opened: { ...previous.opened, [action.itemId]: action.open } };
  }
  const api = { MIN_CARDS, MAX_CARDS, TASK_LENGTH, HELP_LISTS, MAX_HELP_LINES, HELP_LINE_LENGTH, normalizeTaskCards, apply };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TaskCardsModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
