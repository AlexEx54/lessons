/* Which colours are offered for which objects. Their shades are in session-board.css. */
(() => {
  'use strict';

  const TITLES = { ink: 'Чёрный', red: 'Красный', orange: 'Оранжевый', yellow: 'Жёлтый', green: 'Зелёный',
    blue: 'Синий', purple: 'Фиолетовый', pink: 'Розовый' };
  const COLORS = {
    ink: ['ink', 'purple', 'blue', 'green', 'orange', 'red'],
    marker: ['yellow', 'green', 'blue', 'pink'],
    paper: ['yellow', 'orange', 'pink', 'purple', 'blue', 'green'],
  };
  const KINDS = { text: 'ink', stroke: 'ink', card: 'paper', note: 'paper', frame: 'paper' };

  const of = object => object.marker ? 'marker' : KINDS[object.kind] ?? null;

  // The buttons stay the same elements while the palette does not change.
  function fill(container, palette, current) {
    container.hidden = !palette;
    if (!palette) return;
    if (container.dataset.palette !== palette) {
      container.dataset.palette = palette;
      container.replaceChildren(...COLORS[palette].map(color => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.color = color;
        button.title = TITLES[color];
        button.setAttribute('aria-label', TITLES[color]);
        return button;
      }));
    }
    for (const button of container.children) button.setAttribute('aria-pressed', String(button.dataset.color === current));
  }

  window.SessionBoardPalettes = { of, fill };
})();
