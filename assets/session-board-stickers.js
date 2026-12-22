/* What the teacher can stick on the board: emoji and praise stickers. */
(() => {
  'use strict';

  const EMOJI = [
    { title: 'Оценка', items: ['⭐', '🌟', '👍', '👏', '💯', '🏆', '🥇', '🎉', '✅', '❌', '❓', '❗'] },
    { title: 'Эмоции', items: ['😀', '😂', '😍', '😎', '🤔', '😮', '😢', '😡', '😴', '🥳', '🤯', '🙈'] },
    { title: 'Урок', items: ['👉', '💡', '🔥', '❤️', '📌', '📚', '✏️', '🎧', '🗣️', '👀', '⏰', '🎯'] },
    { title: 'Вокруг нас', items: ['☀️', '🌧️', '❄️', '🏠', '🚗', '✈️', '🍎', '🍕', '🐶', '🐱', '⚽', '🎸'] },
  ];
  // Two lines for a badge would not be readable in the half-width board, so the words are short.
  const BADGES = {
    'well-done': { emoji: '👏', text: 'Well done!', color: 'purple' },
    'great-job': { emoji: '⭐', text: 'Great job!', color: 'orange' },
    perfect: { emoji: '💯', text: 'Perfect!', color: 'red' },
    'good-idea': { emoji: '💡', text: 'Good idea!', color: 'yellow' },
    almost: { emoji: '🤏', text: 'Almost!', color: 'blue' },
    'try-again': { emoji: '💪', text: 'Try again', color: 'green' },
    'your-turn': { emoji: '🎤', text: 'Your turn', color: 'pink' },
    remember: { emoji: '📌', text: 'Remember!', color: 'red' },
    homework: { emoji: '📚', text: 'Homework', color: 'blue' },
  };

  const badge = name => Object.hasOwn(BADGES, name) ? BADGES[name] : null;
  // The height of a sticker relative to its width.
  const ratio = name => badge(name) ? 0.3 : 1;

  // The same look on the sheet and in the picker.
  function draw(node, name) {
    const found = badge(name);
    node.classList.add(found ? 'board-badge' : 'board-emoji');
    if (!found) { node.textContent = name; return; }
    const face = document.createElement('span');
    // The outer element gets the colour of its object from the sheet, and a sticker has none.
    face.dataset.color = found.color;
    const icon = document.createElement('i');
    icon.textContent = found.emoji;
    face.append(icon, found.text);
    node.replaceChildren(face);
  }

  window.SessionBoardStickers = { EMOJI, BADGES, ratio, draw };
})();
