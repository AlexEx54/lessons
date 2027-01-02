'use strict';

// What a shared lesson shows outside the library: the link preview in a messenger and the picture on the landing page.
const { escapeHtml } = require('./app-shell.js');
const { coverJpeg } = require('./cover-jpeg.js');
const { SITE_URL } = require('./public-pages.js');

const PLAYER_TITLE = '<title>Урок — EasyClass</title>';
// Both have the shape of the cover on a library card: one for the link preview, one for a card of the landing page.
const PICTURES = { cover: { width: 1200, height: 750 }, card: { width: 720, height: 450 } };

function previewTags(lesson) {
  const address = `${SITE_URL}/library/${lesson.id}`;
  const facts = [lesson.age_label, lesson.grammar_title, lesson.duration].filter(Boolean).join(' · ');
  const tags = {
    'og:type': 'website',
    'og:site_name': 'EasyClass',
    'og:locale': 'ru_RU',
    'og:url': address,
    'og:title': `${lesson.title} — урок английского, ${lesson.level}`,
    'og:description': `${facts}. ${lesson.description}`,
    // Messengers keep a picture by its address, so a new version of the lesson gets a new one.
    'og:image': `${address}/cover.jpg?v=${lesson.revision}`,
    'og:image:width': PICTURES.cover.width,
    'og:image:height': PICTURES.cover.height,
  };
  return [
    `<title>${escapeHtml(lesson.title)} — EasyClass</title>`,
    ...Object.entries(tags).map(([name, value]) => `<meta property="${name}" content="${escapeHtml(value)}" />`),
    '<meta name="twitter:card" content="summary_large_image" />',
  ].join('\n  ');
}

// A guest has no classes to plan the lesson for; lesson-preview.js reads the mark on the body.
function sharedLessonPage(playerHtml, lesson) {
  if (!playerHtml.includes(PLAYER_TITLE)) throw new Error('The lesson player has no title to replace.');
  return playerHtml.replace(PLAYER_TITLE, () => previewTags(lesson)).replace('<body>', '<body data-guest>');
}

const sharedLessonPicture = (lesson, kind, mediaDirectory) => coverJpeg(lesson.cover, mediaDirectory, PICTURES[kind]);

module.exports = { sharedLessonPicture, sharedLessonPage };
