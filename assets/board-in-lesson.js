/* The place of the board in a live lesson: instead of the exercise or next to it, opened by a button in the header.
   See `place` in board.js for what the board asks of it. */
(() => {
  'use strict';

  function create({ onModeChange }) {
    const board = document.getElementById('board');
    const lesson = document.getElementById('lesson-content');
    const toggle = document.getElementById('board-toggle'), modeButton = document.getElementById('board-mode');
    const wide = window.matchMedia('(min-width: 981px)');
    let mode = 'task';
    let focus, scroll, focusTop;
    let actions;

    lesson.addEventListener('focusin', event => { focus = event.target; });
    // Keep the requested view across resizes. Only explicit navigation goes to the class.
    function applyLayout() {
      const layout = mode === 'split' && !wide.matches ? 'board' : mode;
      if (!lesson.hidden) {
        scroll = window.scrollY;
        // The same answer can be many lines higher after the column changes width.
        const top = focus?.getBoundingClientRect().top;
        focusTop = scroll && top > 0 && top < window.innerHeight ? top : null;
      }
      document.body.classList.toggle('lesson-board-split', layout === 'split');
      board.hidden = layout === 'task';
      lesson.hidden = layout === 'board';
      toggle.setAttribute('aria-expanded', String(!board.hidden));
      modeButton.setAttribute('aria-label', layout === 'split' ? 'Развернуть доску' : 'Показать рядом с заданием');
      onModeChange(layout);
      if (!board.hidden) actions.onLayout();
      if (lesson.hidden) return window.scrollTo(0, 0);
      const active = document.activeElement;
      if (active === document.body || (board.hidden && (board.contains(active) || active === toggle))) {
        const target = focus?.isConnected ? focus : board.hidden ? toggle : null;
        target?.focus({ preventScroll: true });
      }
      window.scrollTo(0, focusTop !== null && focus?.isConnected
        ? window.scrollY + focus.getBoundingClientRect().top - focusTop : scroll);
    }

    modeButton.hidden = !wide.matches;
    wide.addEventListener('change', () => {
      modeButton.hidden = !wide.matches;
      if (mode === 'split') applyLayout();
    });
    modeButton.addEventListener('click', () => actions.open(mode === 'split' ? 'board' : 'split'));
    // The board opens next to the exercise and covers it only when somebody asks for that.
    toggle.addEventListener('click', () => board.hidden ? actions.open('split') : actions.close());

    return {
      get mode() { return mode; },
      attach(boardActions) { actions = boardActions; },
      show(next) {
        if (mode === next) return;
        mode = next;
        applyLayout();
      },
      offer(available) { toggle.hidden = !available; },
      report(unsaved, message) {
        toggle.toggleAttribute('data-unsaved', unsaved);
        toggle.title = unsaved ? 'Доска — ' + (message || 'Сохраняем…') : 'Доска';
      },
    };
  }

  window.BoardInLesson = { create };
})();
