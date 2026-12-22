/* The teacher's tools under the sheet: which one is active and its colour, thickness or sticker. */
(() => {
  'use strict';

  const Stickers = window.SessionBoardStickers;
  const Palettes = window.SessionBoardPalettes;
  const WIDTHS = { pen: [4, 8, 16], marker: [24, 40, 60] };
  const EMOJI_SIZE = 110, BADGE_SIZE = 340;

  // The chosen emoji follows the mouse. A praise sticker is too wide for a cursor.
  function emojiCursor(name) {
    if (Object.hasOwn(Stickers.BADGES, name)) return 'copy';
    const image = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44"><text x="22" y="33" font-size="30" text-anchor="middle">${name}</text></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(image)}") 22 22, copy`;
  }

  function create({ root, canvas, onSelect }) {
    const tools = root.querySelector('.board-tools');
    const popover = document.getElementById('board-popover');
    const ink = popover.querySelector('.board-ink'), colors = ink.querySelector('.board-colors');
    const widths = ink.querySelector('.board-widths'), stickers = popover.querySelector('.board-stickers');
    const buttons = new Map([...tools.querySelectorAll('button[data-tool]')].map(button => [button.dataset.tool, button]));
    const options = {
      pen: { color: 'ink', width: 8 },
      marker: { color: 'yellow', width: 40, marker: true },
      stick: { sticker: '⭐', size: EMOJI_SIZE },
    };
    let active = 'select';

    function showOptions() {
      const line = WIDTHS[active];
      ink.hidden = !line;
      stickers.hidden = active !== 'stick';
      if (!line) return;
      const { color, width } = options[active];
      Palettes.fill(colors, active === 'marker' ? 'marker' : 'ink', color);
      [...widths.children].forEach((button, index) => {
        button.value = line[index];
        button.setAttribute('aria-pressed', String(line[index] === width));
      });
      // The button of the tool shows its colour.
      buttons.get(active).dataset.color = color;
    }

    // In the top layer the settings are above the call, which may lie over the tools' corner of the board.
    function openPopover() {
      popover.hidden = false;
      popover.showPopover?.();
      buttons.get(active).setAttribute('aria-expanded', 'true');
      placePopover();
    }
    function placePopover() {
      if (popover.hidden) return;
      const { clientWidth, clientHeight } = document.documentElement;
      const { left, width, top } = tools.getBoundingClientRect();
      const x = left + (width - popover.offsetWidth) / 2;
      popover.style.left = Math.max(Math.min(x, clientWidth - popover.offsetWidth - 6), 6) + 'px';
      popover.style.bottom = clientHeight - top + 8 + 'px';
    }
    function closePopover() {
      if (popover.hidden) return;
      popover.hidePopover?.();
      popover.hidden = true;
      buttons.get(active).setAttribute('aria-expanded', 'false');
    }
    window.addEventListener('resize', placePopover);
    window.addEventListener('scroll', placePopover, { passive: true });

    function select(name) {
      // A second press on the same tool opens and closes its settings.
      const open = Boolean(options[name]) && (name !== active || popover.hidden);
      closePopover();
      buttons.get(active).setAttribute('aria-pressed', 'false');
      active = name;
      buttons.get(name).setAttribute('aria-pressed', 'true');
      root.dataset.tool = name;
      showOptions();
      if (open) openPopover();
      onSelect(name);
    }

    function pickSticker(name) {
      options.stick = { sticker: name, size: Object.hasOwn(Stickers.BADGES, name) ? BADGE_SIZE : EMOJI_SIZE };
      canvas.style.setProperty('--sticker-cursor', emojiCursor(name));
      for (const button of stickers.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.value === name));
    }

    function stickerButton(name) {
      const button = document.createElement('button');
      button.type = 'button';
      button.value = name;
      if (Object.hasOwn(Stickers.BADGES, name)) button.setAttribute('aria-label', Stickers.BADGES[name].text);
      const face = document.createElement('span');
      Stickers.draw(face, name);
      button.append(face);
      return button;
    }
    function group(title, className, names) {
      const heading = document.createElement('h3'), items = document.createElement('div');
      heading.textContent = title;
      items.className = className;
      items.append(...names.map(stickerButton));
      return [heading, items];
    }
    stickers.append(...group('Стикеры', 'board-badges', Object.keys(Stickers.BADGES)),
      ...Stickers.EMOJI.flatMap(({ title, items }) => group(title, 'board-emojis', items)));
    pickSticker('⭐');

    popover.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (stickers.contains(button)) {
        pickSticker(button.value);
        closePopover();
        return;
      }
      if (button.dataset.color) options[active].color = button.dataset.color;
      else options[active].width = Number(button.value);
      showOptions();
    });
    document.addEventListener('pointerdown', event => {
      if (!popover.contains(event.target) && !tools.contains(event.target) && !canvas.contains(event.target)) closePopover();
    });
    // The colour of both pens is visible from the start.
    for (const name of ['pen', 'marker']) buttons.get(name).dataset.color = options[name].color;
    root.dataset.tool = active;

    return { select, closePopover,
      get popoverOpen() { return !popover.hidden; },
      get tool() { return { name: active, options: options[active] }; } };
  }

  window.SessionBoardToolbar = { create };
})();
