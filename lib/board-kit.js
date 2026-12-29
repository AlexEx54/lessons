'use strict';

const fs = require('node:fs');
const path = require('node:path');

// The board of a lesson and a free board are one tool, so their pages take its markup and scripts from here.
const MARKUP_PATH = path.join(__dirname, 'board.html');
// In the order they use each other.
const SCRIPTS = Object.freeze([
  '/assets/board-scene.js',
  '/assets/board-geometry.js',
  '/assets/board-ink.js',
  '/assets/board-palettes.js',
  '/assets/board-stickers.js',
  '/assets/board-sync.js',
  '/assets/board-view.js',
  '/assets/board-camera.js',
  '/assets/board-follow.js',
  '/assets/board-navigation.js',
  '/assets/board-pointer.js',
  '/assets/board-history.js',
  '/assets/board-editor.js',
  '/assets/board-selection.js',
  '/assets/board-toolbar.js',
  '/assets/board-eraser.js',
  '/assets/board-gestures.js',
  '/assets/board-images.js',
  '/assets/board-keyboard.js',
  '/assets/board.js',
]);
const MARKUP_PLACE = '<!-- board -->', SCRIPTS_PLACE = '<!-- board scripts -->';

function withBoard(html) {
  if (!html.includes(MARKUP_PLACE) || !html.includes(SCRIPTS_PLACE)) throw new Error('The page has no place for the board.');
  return html
    .replace(MARKUP_PLACE, () => fs.readFileSync(MARKUP_PATH, 'utf8').trim())
    .replace(SCRIPTS_PLACE, () => SCRIPTS.map(src => `<script src="${src}" defer></script>`).join('\n  '));
}

module.exports = { withBoard };
