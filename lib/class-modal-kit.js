const fs = require('fs');
const path = require('path');
const { EXPIRED_TRIAL_NOTE, TARIFF_PLANS, canScheduleLessons, formatRubles } = require('../assets/tariff.js');

// Everything the «Новое занятие» window needs, so every page that offers it loads the same set.
const STYLESHEETS = Object.freeze(['/assets/week-grid.css', '/assets/slot-picker.css', '/assets/class-modal.css', '/assets/class-plan.css', '/assets/lesson-program-view.css']);
const SCRIPTS = Object.freeze([
  '/assets/choice-chips.js',
  '/assets/schedule-calendar.js',
  '/assets/week-grid.js',
  '/assets/slot-picker.js',
  '/assets/class-plan.js',
  '/assets/lesson-program-view.js',
  '/assets/class-modal.js',
]);
const CLASS_MODAL_PATH = path.join(__dirname, 'class-modal.html');
const SLOT_PICKER_PATH = path.join(__dirname, 'slot-picker.html');
const MIN_MONTHLY_PRICE = formatRubles(Math.min(...TARIFF_PLANS.map(plan => plan.monthlyPrice)));

async function renderClassModalKit({ user, canSchedule = canScheduleLessons(user) } = {}) {
  const [classModal, slotPicker] = await Promise.all([
    fs.promises.readFile(CLASS_MODAL_PATH, 'utf8'),
    fs.promises.readFile(SLOT_PICKER_PATH, 'utf8'),
  ]);
  const renewal = user?.tariff?.status === 'expired' && user.tariff.subscriptionEndsAt;
  const dialog = classModal
    .replace('{{SCHEDULING_LOCKED}}', String(!canSchedule))
    .replace('{{PAYWALL_TITLE}}', renewal ? 'Подписка завершилась' : 'Пробный период завершился')
    .replace('{{PAYWALL_ACTION}}', renewal ? 'Продлить подписку' : 'Оформить подписку')
    .replace('{{PAYWALL_DESCRIPTION}}', EXPIRED_TRIAL_NOTE)
    .replace('{{MIN_MONTHLY_PRICE}}', MIN_MONTHLY_PRICE);
  return {
    stylesheets: STYLESHEETS.map(href => `  <link rel="stylesheet" href="${href}" />`).join('\n'),
    markup: `${dialog.trim()}\n${slotPicker.trim()}`,
    scripts: SCRIPTS.map(src => `  <script src="${src}" defer></script>`).join('\n'),
  };
}

// Adds the window to a standalone page such as the lesson preview: styles go before </head>, markup and scripts before </body>.
async function withClassModal(html, options) {
  if (!html.includes('</head>') || !html.includes('</body>')) throw new Error('The page has no </head> or </body> for the class modal.');
  const kit = await renderClassModalKit(options);
  return html
    .replace('</head>', () => `${kit.stylesheets}\n</head>`)
    .replace('</body>', () => `${kit.markup}\n${kit.scripts}\n</body>`);
}

module.exports = { renderClassModalKit, withClassModal };
