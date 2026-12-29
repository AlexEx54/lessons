/* What the parts of «Копилка» share: nodes, icons and the words for days and numbers. */
(() => {
  'use strict';

  const ICONS = {
    edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
    remove: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
    picture: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M4 18l5.5-5 3.5 3 3-2.5 4.5 4"/>',
    repeat: '<path d="M4 11a8 8 0 0 1 14-4.5L20 9M20 4v5h-5M20 13a8 8 0 0 1-14 4.5L4 15M4 20v-5h5"/>',
    locked: '<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    unlocked: '<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    open: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

  const element = (tag, className, fields) => Object.assign(document.createElement(tag), { className, ...fields });

  function iconButton(name, label, onClick) {
    const button = element('button', 'stash__icon', { type: 'button', title: label, innerHTML: icon(name) });
    button.setAttribute('aria-label', label);
    button.addEventListener('click', onClick);
    return button;
  }

  // A small picture that only decorates the words next to it: sprout, puzzle, forgotten or cup.
  const art = name => element('img', 'stash__art', { src: `/assets/images/stash/${name}.webp`, alt: '', width: 28, height: 28 });

  // The line that opens a group of cards: its title, with a picture if there is one, and what is said about it at the edge.
  function groupTitle(title, { aside = '', picture } = {}) {
    const node = element('summary', '');
    if (picture) node.append(art(picture));
    node.append(element('b', '', { textContent: title }), element('span', '', { textContent: aside }));
    return node;
  }

  const day = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });
  const dayOfYear = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' });
  // The year is shown only when it is not the current one.
  function formatDay(value) {
    const date = new Date(value);
    return (date.getFullYear() === new Date().getFullYear() ? day : dayOfYear).format(date);
  }

  // The day on the calendar of this device as YYYY-MM-DD, the way Swedes write it.
  const isoDay = new Intl.DateTimeFormat('sv');
  const dayOf = moment => isoDay.format(new Date(moment));
  const today = () => dayOf(Date.now());

  const plural = new Intl.PluralRules('ru');
  const counted = (count, one, few, many) => `${count} ${{ one, few }[plural.select(count)] ?? many}`;
  const words = count => counted(count, 'слово', 'слова', 'слов');
  const days = count => counted(count, 'день', 'дня', 'дней');

  // «сегодня», «завтра», «через 4 дня»; a day that has passed is as good as today.
  function comesBack(dueOn) {
    const left = window.StashRules.daysBetween(today(), dueOn);
    return left <= 0 ? 'сегодня' : left === 1 ? 'завтра' : `через ${days(left)}`;
  }
  function wasOn(passed) {
    const ago = window.StashRules.daysBetween(passed, today());
    return ago <= 0 ? 'сегодня' : ago === 1 ? 'вчера' : `${days(ago)} назад`;
  }

  window.StashKit = { icon, element, iconButton, art, groupTitle, formatDay, dayOf, today, counted, words, comesBack, wasOn };
})();
