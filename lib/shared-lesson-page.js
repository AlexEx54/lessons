'use strict';

// What the link of a shared lesson looks like in a messenger: the title, the facts and the cover.
const { escapeHtml } = require('./app-shell.js');
const { coverJpeg } = require('./cover-jpeg.js');
const { SITE_URL } = require('./public-pages.js');

const PLAYER_TITLE = '<title>Урок — EasyClass</title>';
// The shape of the cover on a library card.
const PICTURE = { width: 1200, height: 750 };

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
    'og:image:width': PICTURE.width,
    'og:image:height': PICTURE.height,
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

const sharedLessonCover = (lesson, mediaDirectory) => coverJpeg(lesson.cover, mediaDirectory, PICTURE);

module.exports = { sharedLessonCover, sharedLessonPage };
