const fs = require('fs');
const path = require('path');
const { DEFAULT_AVATARS } = require('./user-store.js');
const { formatDays, formatRubles, findTariffPlan, TRIAL_DAYS } = require('../assets/tariff.js');
const { renderClassModalKit } = require('./class-modal-kit.js');
const { threadKey } = require('./support-store.js');

const ROOT = path.join(__dirname, '..');
const SHELL_PATH = path.join(__dirname, 'app-shell.html');
const NEW_LESSON_MODAL_PATH = path.join(__dirname, 'new-lesson-modal.html');
const SUPPORT_CHAT_PATH = path.join(__dirname, 'support-chat.html');
const LESSON_ORDER_PATH = path.join(__dirname, 'lesson-order.html');
const SUPPORT_URL = 'https://t.me/+albE0gXCUfY1YmJi';

const APP_PAGES = Object.freeze({
  home: Object.freeze({
    documentTitle: 'EasyClass — кабинет преподавателя',
    fragmentPath: path.join(ROOT, 'dashboard.html'),
    pageStylesheets: Object.freeze(['/assets/home.css']),
    pageScripts: Object.freeze(['/assets/home.js']),
    contentClass: 'content--home',
    subtitle: '',
  }),
  schedule: Object.freeze({
    documentTitle: 'Расписание — EasyClass',
    fragmentPath: path.join(ROOT, 'schedule.html'),
    pageStylesheets: Object.freeze(['/assets/schedule.css']),
    pageScripts: Object.freeze(['/assets/schedule.js']),
    contentClass: 'content--schedule',
    subtitle: 'Предстоящие уроки и подготовленные классы.',
  }),
  classes: Object.freeze({
    documentTitle: 'Классы — EasyClass',
    fragmentPath: path.join(ROOT, 'classes.html'),
    pageStylesheets: Object.freeze(['/assets/classes.css']),
    pageScripts: Object.freeze(['/assets/classes.js']),
    contentClass: 'content--classes',
    subtitle: 'Уровень и возраст каждого класса, его занятия и история.',
  }),
  classStash: Object.freeze({
    documentTitle: 'Копилка — EasyClass',
    fragmentPath: path.join(ROOT, 'class-stash.html'),
    pageStylesheets: Object.freeze(['/assets/stash.css', '/assets/class-stash.css']),
    pageScripts: Object.freeze([
      '/assets/stash-rules.js', '/assets/stash-kit.js', '/assets/stash-api.js', '/assets/stash-form.js',
      '/assets/stash-saving.js', '/assets/stash-overview.js', '/assets/stash-list.js', '/assets/stash.js',
      '/assets/class-stash.js',
    ]),
    contentClass: 'content--class-stash',
    subtitle: 'Слова, которые класс учит и повторяет.',
    // The page belongs to «Классы» in the menu.
    section: 'classes',
  }),
  library: Object.freeze({
    documentTitle: 'Библиотека уроков — EasyClass',
    fragmentPath: path.join(ROOT, 'library.html'),
    pageStylesheets: Object.freeze(['/assets/lesson-card.css', '/assets/library.css']),
    pageScripts: Object.freeze(['/assets/copy-text.js', '/assets/lesson-card.js', '/assets/take-lesson.js', '/assets/library.js']),
    contentClass: 'content--library',
    subtitle: 'Выберите готовый урок и начните занятие за пару минут.',
  }),
  myLessons: Object.freeze({
    documentTitle: 'Мои материалы — EasyClass',
    fragmentPath: path.join(ROOT, 'my-lessons.html'),
    pageStylesheets: Object.freeze(['/assets/lesson-card.css', '/assets/my-lessons.css']),
    pageScripts: Object.freeze(['/assets/lesson-card.js', '/assets/my-lessons.js']),
    contentClass: 'content--my-lessons',
    subtitle: 'Ваши уроки на заказ и копии из библиотеки.',
  }),
  boards: Object.freeze({
    documentTitle: 'Мои доски — EasyClass',
    fragmentPath: path.join(ROOT, 'boards.html'),
    pageStylesheets: Object.freeze(['/assets/lesson-card.css', '/assets/boards.css']),
    pageScripts: Object.freeze(['/assets/copy-text.js', '/assets/lesson-card.js', '/assets/boards.js']),
    contentClass: 'content--boards',
    subtitle: 'Пишите и рисуйте вместе с учениками.',
  }),
  lessonDrafts: Object.freeze({
    documentTitle: 'Черновики уроков — EasyClass',
    fragmentPath: path.join(ROOT, 'lesson-drafts.html'),
    pageStylesheets: Object.freeze(['/assets/lesson-drafts.css']),
    pageScripts: Object.freeze(['/assets/lesson-drafts.js']),
    contentClass: 'content--lesson-drafts',
    subtitle: 'Следите за генерацией и готовьте новые уроки к публикации.',
  }),
  lessonTemplates: Object.freeze({
    documentTitle: 'Шаблоны уроков — EasyClass',
    fragmentPath: path.join(ROOT, 'lesson-templates.html'),
    pageStylesheets: Object.freeze(['/assets/lesson-templates.css']),
    pageScripts: Object.freeze(['/assets/lesson-templates.js']),
    contentClass: 'content--lesson-templates',
    subtitle: 'Копируйте системные шаблоны, чтобы настроить их под свои уроки.',
  }),
  videoCalls: Object.freeze({
    documentTitle: 'Видеозвонки — EasyClass',
    fragmentPath: path.join(ROOT, 'video-calls.html'),
    pageStylesheets: Object.freeze(['/assets/video-calls.css']),
    pageScripts: Object.freeze(['/assets/copy-text.js', '/assets/video-calls.js']),
    contentClass: 'content--video-calls',
    subtitle: 'Создавайте личные комнаты и проводите занятия прямо в EasyClass.',
  }),
  settings: Object.freeze({
    documentTitle: 'Настройки — EasyClass',
    fragmentPath: path.join(ROOT, 'settings.html'),
    pageStylesheets: Object.freeze(['/assets/settings.css']),
    pageScripts: Object.freeze(['/assets/resend-countdown.js', '/assets/tariff.js', '/assets/settings.js']),
    contentClass: 'content--settings',
    subtitle: 'Профиль и подписка в вашем кабинете.',
  }),
});

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// One pass, so a class name that looks like a token is never substituted again.
function fillFragment(html, values = {}) {
  return html.replace(/{{([A-Z_]+)}}/g, (_match, token) => escapeHtml(values[token]));
}

function stylesheetLinks(sources) {
  return sources.map(href => `  <link rel="stylesheet" href="${href}" />`).join('\n');
}

function scriptTags(sources) {
  return sources.map(src => `  <script src="${src}" defer></script>`).join('\n');
}

// Signed-in users write to support right here; guests have no account to answer, so they get Telegram.
function supportCard(signedIn) {
  const opener = signedIn
    ? 'button class="support-card" type="button" aria-controls="support-chat" aria-expanded="false" data-support-chat-open'
    : `a class="support-card" href="${SUPPORT_URL}" target="_blank" rel="noopener"`;
  return `      <${opener}>
        <span class="support-card__icon" aria-hidden="true">?</span>
        <span><strong>Нужна помощь?</strong><small>Напишите нам в поддержку</small></span>
      </${signedIn ? 'button' : 'a'}>`;
}

const GIFT_ICON = '<svg class="profile-menu__tariff-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/></svg>';

function tariffMenuItem(tariff) {
  if (!tariff) return '';
  const isActive = tariff.status === 'active';
  const badgeClass = isActive
    ? 'profile-menu__tariff-badge profile-menu__tariff-badge--active'
    : 'profile-menu__tariff-badge';
  const badge = isActive
    ? 'Активна'
    : tariff.status === 'trial'
      ? `${GIFT_ICON}${formatDays(tariff.daysLeft)}`
      : 'Не активна';
  return `\n            <a class="profile-menu__tariff" href="/settings?tab=subscription" role="menuitem"><span>Подписка</span><span class="${badgeClass}">${badge}</span></a>`;
}

function trailStart({ status, daysLeft, subscriptionEndsAt }) {
  if (status === 'expired') {
    const annualPlan = findTariffPlan('12m');
    return {
      tag: subscriptionEndsAt ? 'Подписка завершилась' : 'Пробный период завершён',
      heading: 'Подписка <em>EasyClass</em>',
      description: 'Библиотека по-прежнему доступна. С подпиской вы сможете планировать занятия и приглашать учеников в класс.',
      action: `<div class="subscription-offer">
        <a class="route main" href="/settings?tab=subscription">${subscriptionEndsAt ? 'Продлить' : 'Оформить'} подписку <span aria-hidden="true">→</span></a>
        <span><strong>от ${formatRubles(annualPlan.monthlyPrice)}/мес</strong> при оплате за год</span>
      </div>`,
    };
  }
  if (status === 'active') {
    return {
      tag: 'Подписка активна',
      heading: 'Ваш <em>первый урок</em>',
      description: 'Выберите тему, настройте задания и пригласите ученика в класс по ссылке.',
    };
  }
  const days = `<em>${formatDays(daysLeft)}</em>`;
  return {
    tag: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 22V4m0 1C10 0 13 10 20 4v10c-7 6-10-4-15 1Z"/></svg>Старт',
    heading: daysLeft === TRIAL_DAYS ? `${days} в подарок` : `Ещё ${days} бесплатно`,
    description: 'Все возможности EasyClass уже доступны без привязки карты. Подготовим первый урок?',
  };
}

// For a teacher who already has classes; the planned sessions stay, so the offer goes above them.
function subscriptionOffer(tariff) {
  if (tariff?.status !== 'expired') return '';
  const renewal = Boolean(tariff.subscriptionEndsAt);
  return `<section class="offer">
  <img src="/assets/images/home/star-key.webp" alt="" />
  <div>
    <h2>${renewal ? 'Подписка закончилась' : 'Пробный период закончился'}</h2>
    <p>Назначенные занятия останутся в расписании. Чтобы планировать новые, ${renewal ? 'продлите' : 'оформите'} подписку.</p>
  </div>
  <div>
    <a class="route main" href="/settings?tab=subscription">${renewal ? 'Продлить' : 'Оформить'} подписку <span aria-hidden="true">→</span></a>
    <span><strong>от ${formatRubles(findTariffPlan('12m').monthlyPrice)}/мес</strong> при оплате за год</span>
  </div>
</section>`;
}

async function homeIntro(user, trail) {
  if (!trail) {
    const day = await fs.promises.readFile(path.join(__dirname, 'home-day.html'), 'utf8');
    return day.replace('{{SUBSCRIPTION_OFFER}}', () => subscriptionOffer(user?.tariff));
  }
  const template = await fs.promises.readFile(path.join(__dirname, 'home-trail.html'), 'utf8');
  const start = trailStart(user.tariff);
  return template
    .replace('{{START_STATUS}}', user.tariff.status)
    .replace('{{START_TAG}}', start.tag)
    .replace('{{START_HEADING}}', start.heading)
    .replace('{{START_DESCRIPTION}}', start.description)
    .replace('{{START_ACTION}}', start.action || '')
    .replace('{{MATERIALS_HREF}}', trail.exampleId ? `/library/${encodeURIComponent(trail.exampleId)}` : '/my-lessons')
    .replace('{{MATERIALS_LABEL}}', trail.exampleId ? 'Открыть пример урока' : 'Мои материалы');
}

// `values` are the tokens of the page's own fragment, `documentTitle` replaces the common title of the page.
async function renderAppPage(pageId, context = {}) {
  const page = APP_PAGES[pageId];
  if (!page) throw new Error(`Unknown app page: ${pageId}`);

  const user = context.user || null;
  const isHome = pageId === 'home';
  const trail = isHome && context.trail;
  // The pages with a button that orders a lesson.
  const takesOrders = Boolean(user) && (['library', 'myLessons'].includes(pageId) || (isHome && user.role === 'teacher'));
  const homeKit = trail
    ? { stylesheets: ['/assets/home-trail.css'], scripts: [] }
    : { stylesheets: ['/assets/home-day.css'], scripts: ['/assets/copy-text.js', '/assets/home-day.js'] };
  const [shell, pageContent, newLessonModal, supportChat, lessonOrder, classModalKit, intro] = await Promise.all([
    fs.promises.readFile(SHELL_PATH, 'utf8'),
    fs.promises.readFile(page.fragmentPath, 'utf8'),
    fs.promises.readFile(NEW_LESSON_MODAL_PATH, 'utf8'),
    fs.promises.readFile(SUPPORT_CHAT_PATH, 'utf8'),
    fs.promises.readFile(LESSON_ORDER_PATH, 'utf8'),
    renderClassModalKit({ user }),
    isHome ? homeIntro(user, trail) : null,
  ]);

  const active = route => route === (page.section ?? pageId);
  const adminMenuItems = user?.role === 'admin'
    ? `            <button type="button" role="menuitem" data-open-new-lesson-modal>Создать урок</button>
            <a href="/lesson-drafts" role="menuitem">Черновики уроков</a>
            <a href="/lesson-templates" role="menuitem">Шаблоны уроков</a>
`
    : '';
  const teacherMenuItems = user
    ? `${adminMenuItems}            <a href="/video-calls" role="menuitem" data-video-calls-link>Видеозвонки</a>${tariffMenuItem(user.tariff)}`
    : '';
  const replacements = {
    DOCUMENT_TITLE: escapeHtml(context.documentTitle ?? page.documentTitle),
    PAGE_ID: pageId,
    PAGE_STYLESHEETS: stylesheetLinks([
      ...page.pageStylesheets,
      ...(isHome ? homeKit.stylesheets : []),
      ...(takesOrders ? ['/assets/lesson-order.css'] : []),
    ]),
    PAGE_SCRIPTS: scriptTags([
      ...page.pageScripts,
      ...(isHome ? homeKit.scripts : []),
      ...(takesOrders ? ['/assets/lesson-order.js'] : []),
    ]),
    CONTENT_CLASS: page.contentClass,
    // The page of the day corrects the greeting by the teacher's own clock.
    WELCOME_GREETING: isHome && !trail ? 'Добрый день' : 'Добро пожаловать',
    WELCOME_NAME: isHome && user ? escapeHtml(user.displayName.trim().split(/\s+/)[0]) : 'преподаватель',
    PAGE_SUBTITLE: escapeHtml(page.subtitle),
    PAGE_CONTENT: intro ? pageContent.trim().replace('{{HOME_INTRO}}', () => intro.trim()) : fillFragment(pageContent.trim(), context.values),
    BRAND_HREF: user ? '/app' : '/',
    USER_DISPLAY_NAME: escapeHtml(user ? user.displayName : 'Гость'),
    USER_EMAIL: escapeHtml(user ? user.email : 'Войдите в кабинет'),
    USER_AVATAR_URL: escapeHtml(user ? user.avatarUrl : DEFAULT_AVATARS.female),
    AUTH_STATE: user ? 'authenticated' : 'guest',
    USER_ROLE: user ? user.role : '',
    MOBILE_TEACHER_MENU_ITEMS: teacherMenuItems,
    DESKTOP_TEACHER_MENU_ITEMS: teacherMenuItems,
    TEACHER_SCRIPTS: user ? scriptTags(['/assets/video-call-presence.js', '/assets/notifications.js', '/assets/support-chat.js']) : '',
    SUPPORT_CARD: supportCard(Boolean(user)),
    SUPPORT_CHAT: user
      ? `  ${supportChat.trim().replaceAll('{{SUPPORT_URL}}', SUPPORT_URL).replaceAll('{{SUPPORT_THREAD_KEY}}', escapeHtml(threadKey(user.id)))}`
      : '',
    NEW_LESSON_MODAL: user?.role === 'admin' ? newLessonModal.trim() : '',
    CLASS_MODAL_STYLESHEETS: classModalKit.stylesheets,
    CLASS_MODAL: classModalKit.markup,
    CLASS_MODAL_SCRIPTS: classModalKit.scripts,
    LESSON_ORDER: takesOrders ? lessonOrder.trim().replace('{{TEACHER_EMAIL}}', () => escapeHtml(user.email)) : '',
    HOME_ACTIVE_CLASS: active('home') ? ' nav-item--active' : '',
    HOME_ARIA_CURRENT: active('home') ? ' aria-current="page"' : '',
    SCHEDULE_ACTIVE_CLASS: active('schedule') ? ' nav-item--active' : '',
    SCHEDULE_ARIA_CURRENT: active('schedule') ? ' aria-current="page"' : '',
    CLASSES_ACTIVE_CLASS: active('classes') ? ' nav-item--active' : '',
    CLASSES_ARIA_CURRENT: active('classes') ? ' aria-current="page"' : '',
    LIBRARY_ACTIVE_CLASS: active('library') ? ' nav-item--active' : '',
    LIBRARY_ARIA_CURRENT: active('library') ? ' aria-current="page"' : '',
    MY_LESSONS_ACTIVE_CLASS: active('myLessons') ? ' nav-item--active' : '',
    MY_LESSONS_ARIA_CURRENT: active('myLessons') ? ' aria-current="page"' : '',
    BOARDS_ACTIVE_CLASS: active('boards') ? ' nav-item--active' : '',
    BOARDS_ARIA_CURRENT: active('boards') ? ' aria-current="page"' : '',
    VIDEO_CALLS_ACTIVE_CLASS: active('videoCalls') ? ' nav-item--active' : '',
    VIDEO_CALLS_ARIA_CURRENT: active('videoCalls') ? ' aria-current="page"' : '',
    SETTINGS_ACTIVE_CLASS: active('settings') ? ' nav-item--active' : '',
    SETTINGS_ARIA_CURRENT: active('settings') ? ' aria-current="page"' : '',
  };

  // One pass, so a teacher name that looks like a token is never substituted again.
  return shell.replace(/{{([A-Z_]+)}}/g, (_match, token) => {
    if (!Object.hasOwn(replacements, token)) throw new Error(`Unresolved AppShell token for page: ${pageId}`);
    return replacements[token];
  });
}

module.exports = { APP_PAGES, escapeHtml, renderAppPage };
