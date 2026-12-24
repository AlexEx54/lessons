/* Undo and redo of the work done on this page, separately for every sheet and only while the page is open. */
(() => {
  'use strict';

  const { diff } = window.SessionBoardScene;
  const MAX_STEPS = 100;

  function create() {
    let sheets = new Map();

    function stepsOf(pageId) {
      if (!sheets.has(pageId)) sheets.set(pageId, { done: [], undone: [] });
      return sheets.get(pageId);
    }

    // The next step in either direction as the changes to make.
    function step(pageId, from, to, direction) {
      const steps = stepsOf(pageId), entry = steps[from].pop();
      if (!entry) return [];
      steps[to].push(entry);
      return entry[direction];
    }

    return {
      record(pageId, before, after) {
        const page = objects => [{ id: pageId, objects }];
        const redo = diff(page(before), page(after));
        if (!redo.length) return;
        const steps = stepsOf(pageId);
        steps.done.push({ undo: diff(page(after), page(before)), redo });
        if (steps.done.length > MAX_STEPS) steps.done.shift();
        steps.undone = [];
      },
      undo: pageId => step(pageId, 'done', 'undone', 'undo'),
      redo: pageId => step(pageId, 'undone', 'done', 'redo'),
      canUndo: pageId => stepsOf(pageId).done.length > 0,
      canRedo: pageId => stepsOf(pageId).undone.length > 0,
      clear() { sheets = new Map(); },
    };
  }

  window.SessionBoardHistory = { create };
})();
