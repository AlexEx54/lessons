(function initSpinWheelModel(root) {
  'use strict';
  // Spin the wheel: each sector has a short label for the wheel and the full task shown where it stops.
  // The order the sectors come up in is dealt once per class, so the server decides every stop and all screens agree.
  // A round goes through every sector once; then the next round follows the same order.
  const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  const MIN_SECTORS = 4;
  const MAX_SECTORS = 8;
  const LABEL_LENGTH = 24;
  const TASK_LENGTH = 200;
  function fail(message) { throw Object.assign(new Error(message), { statusCode: 400 }); }
  // Another participant got there first: the page shows the fresh state instead of an error.
  function conflict(message) { throw Object.assign(new Error(message), { statusCode: 409 }); }
  function keys(value, allowed) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !allowed.includes(key))) fail('Некорректные поля колеса.');
  }
  function plain(value, maximum) {
    if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[<>\r\n]/.test(value)) {
      fail(`Нужен обычный текст длиной до ${maximum} символов.`);
    }
    return value.trim().replace(/\s+/g, ' ');
  }
  function normalizeSpinWheel(data) {
    keys(data, ['type', 'id', 'title', 'instruction', 'items']);
    if (data.type !== 'spinWheel' || typeof data.id !== 'string' || !ID.test(data.id)) fail('Некорректный id колеса.');
    if (!Array.isArray(data.items) || data.items.length < MIN_SECTORS || data.items.length > MAX_SECTORS) {
      fail(`На колесе должно быть от ${MIN_SECTORS} до ${MAX_SECTORS} секторов.`);
    }
    const ids = new Set();
    const items = data.items.map(item => {
      keys(item, ['id', 'label', 'task']);
      if (typeof item.id !== 'string' || !ID.test(item.id) || ids.has(item.id)) fail('Id секторов должны быть уникальными.');
      ids.add(item.id);
      return { id: item.id, label: plain(item.label, LABEL_LENGTH), task: plain(item.task, TASK_LENGTH) };
    });
    return { type: data.type, id: data.id, title: plain(data.title, 200), instruction: plain(data.instruction, 500), items };
  }
  function createLayout(component, shuffle) {
    return { order: shuffle(component.items.map(item => item.id)) };
  }
  // Every sector is on view to everyone; only the dealt order stays on the server.
  function presentation(component) {
    const { type, id, title, instruction, items } = component;
    return { type, id, title, instruction, items };
  }
  // `spin` is the number of the spin the page asks for, so two clicks at once make one spin.
  // A page without the layout cannot know where the wheel stops and leaves that to the server.
  function apply(component, previous = {}, action, layout) {
    if (action.type !== 'spin-wheel') fail('Неизвестное действие колеса.');
    const spins = previous.spins || 0;
    if (action.spin !== spins + 1) conflict('Колесо уже повернули.');
    if (!layout) return previous;
    const resultId = layout.order[spins % layout.order.length];
    const used = spins % layout.order.length ? [...previous.used, resultId] : [resultId];
    return { spins: spins + 1, resultId, used };
  }
  const api = { MIN_SECTORS, MAX_SECTORS, LABEL_LENGTH, TASK_LENGTH, normalizeSpinWheel, createLayout, presentation, apply };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SpinWheelModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
