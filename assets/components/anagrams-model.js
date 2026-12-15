(function initAnagramsModel(root) {
  'use strict';
  // Anagrams: the letters of each word lie shuffled in one row and are put in order in place.
  // The word is checked after every move, so there is no "wrong" answer, only "not yet".
  // A "word" may be a short phrase: its spaces stay in place, and its letters are shuffled across it.
  const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  const WORD = /^[a-z]+(?: [a-z]+){0,2}$/;
  const MIN_LETTERS = 3, MAX_LETTERS = 12;
  const MAX_WORDS = 10;
  const lettersOf = word => word.replaceAll(' ', '');
  function fail(message) { throw Object.assign(new Error(message), { statusCode: 400 }); }
  // Another participant got there first: the page shows the fresh state instead of an error.
  function conflict(message) { throw Object.assign(new Error(message), { statusCode: 409 }); }
  function keys(value, allowed) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !allowed.includes(key))) fail('Некорректные поля анаграмм.');
  }
  function plain(value, maximum = 200) {
    if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[<>\r\n]/.test(value)) {
      fail(`Нужен обычный текст длиной до ${maximum} символов.`);
    }
    return value.trim().replace(/\s+/g, ' ');
  }
  function normalizeAnagrams(data) {
    keys(data, ['type', 'id', 'title', 'instruction', 'items']);
    if (data.type !== 'anagrams' || typeof data.id !== 'string' || !ID.test(data.id)) fail('Некорректный id анаграмм.');
    if (!Array.isArray(data.items) || data.items.length < 1 || data.items.length > MAX_WORDS) {
      fail(`Добавьте от 1 до ${MAX_WORDS} слов.`);
    }
    const ids = new Set();
    const items = data.items.map(item => {
      keys(item, ['id', 'word', 'imagePrompt', 'imageSrc']);
      if (typeof item.id !== 'string' || !ID.test(item.id) || ids.has(item.id)) fail('Id слов должны быть уникальными.');
      ids.add(item.id);
      const word = typeof item.word === 'string' ? item.word.trim().toLowerCase().replace(/\s+/g, ' ') : '';
      const letters = lettersOf(word);
      if (!WORD.test(word) || letters.length < MIN_LETTERS || letters.length > MAX_LETTERS) {
        fail(`Слово «${word}» не подходит: нужно английское слово или сочетание до трёх слов, ${MIN_LETTERS}–${MAX_LETTERS} букв.`);
      }
      // A word of one repeated letter cannot be shuffled into anything else.
      if (new Set(letters).size < 2) fail(`Слово «${word}» нельзя перемешать.`);
      return { id: item.id, word, imagePrompt: plain(item.imagePrompt, 500),
        ...(item.imageSrc != null ? { imageSrc: plain(item.imageSrc, 500) } : {}) };
    });
    return { type: data.type, id: data.id, title: plain(data.title), instruction: plain(data.instruction, 500), items };
  }
  // Tile ids are random, so the order of ids tells nothing about the word.
  // The dealt order never spells the word already.
  function createLayout(component, id, shuffle) {
    return { items: Object.fromEntries(component.items.map(({ id: itemId, word }) => {
      const letters = lettersOf(word), indexes = [...letters].map((_, i) => i);
      let order;
      do order = shuffle(indexes); while (order.map(i => letters[i]).join('') === letters);
      return [itemId, { tileIds: indexes.map(() => id()), order }];
    })) };
  }
  // Each item gets its tiles in the dealt order. The author data keeps its word for the check.
  function taskWithLayout(component, layout) {
    if (!layout) return component;
    return { ...component, items: component.items.map(item => {
      const row = layout.items[item.id], letters = lettersOf(item.word);
      return { ...item, tiles: row.order.map(i => ({ id: row.tileIds[i], letter: letters[i] })) };
    }) };
  }
  // What a participant's page gets: no words and no prompts, which would name the words.
  // `lengths` are the letters in each word of a phrase, so the row can leave the spaces between them.
  function presentation(component, layout) {
    const task = taskWithLayout(component, layout);
    return { type: task.type, id: task.id, title: task.title, instruction: task.instruction,
      items: task.items.map(({ id, word, tiles, imageSrc }) => ({ id, tiles,
        lengths: word.split(' ').map(part => part.length), ...(imageSrc ? { imageSrc } : {}) })) };
  }
  // The order of tiles the row shows now.
  function rowOrder(item, row) { return row?.order || item.tiles.map(tile => tile.id); }
  function moved(order, action) {
    const from = order.indexOf(action.tileId);
    if (from < 0) fail('Буква не найдена.');
    const next = [...order];
    if (action.type === 'swap-tiles') {
      const to = order.indexOf(action.otherTileId);
      if (to < 0 || to === from) fail('Выберите другую букву.');
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    }
    if (action.type !== 'move-tile') fail('Неизвестное действие анаграмм.');
    if (!Number.isInteger(action.toIndex) || action.toIndex < 0 || action.toIndex >= order.length || action.toIndex === from) {
      fail('Некорректная позиция буквы.');
    }
    next.splice(action.toIndex, 0, ...next.splice(from, 1));
    return next;
  }
  // `at` is the server's clock when the action arrived. The clients' pages predict moves without it,
  // and without the words, so they leave the check and the stopwatch to the server.
  function apply(component, previous = {}, action, layout) {
    const task = taskWithLayout(component, layout);
    const itemId = previous.currentItemId || task.items[0].id;
    const index = task.items.findIndex(item => item.id === itemId);
    const item = task.items[index];
    if (previous.completed || action.itemId !== itemId) conflict('Слово уже изменилось.');
    const order = moved(rowOrder(item, previous.items?.[itemId]), action);
    const row = { order, moves: (previous.items?.[itemId]?.moves || 0) + 1, solved: false };
    const at = Number.isFinite(action.at) ? action.at : null;
    const next = { ...previous, currentItemId: itemId, items: { ...previous.items, [itemId]: row },
      ...(previous.startedAt == null && at != null ? { startedAt: at } : {}) };
    if (!item.word) return next;
    const letters = Object.fromEntries(item.tiles.map(tile => [tile.id, tile.letter]));
    // Equal letters are interchangeable: the word counts, not which tile holds which letter.
    row.solved = order.map(id => letters[id]).join('') === lettersOf(item.word);
    if (!row.solved) return next;
    const following = task.items[index + 1];
    if (following) return { ...next, currentItemId: following.id };
    return { ...next, completed: true, ...(at != null ? { finishedAt: at } : {}) };
  }
  const api = { MAX_WORDS, normalizeAnagrams, createLayout, presentation, rowOrder, apply };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.AnagramsModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
