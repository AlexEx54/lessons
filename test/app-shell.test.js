const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { renderAppPage } = require('../lib/app-shell.js');
const { withClassModal } = require('../lib/class-modal-kit.js');

const ROOT = path.join(__dirname, '..');

function activeNavigationItems(html) {
  return [...html.matchAll(/<a class="nav-item nav-item--active" href="([^"]+)" aria-current="page"[^>]*>/g)]
    .map(match => match[1]);
}

test('home renders inside the shared shell with one active navigation item', async () => {
  const html = await renderAppPage('home');

  assert.match(html, /<title>EasyClass — кабинет преподавателя<\/title>/);
  assert.match(html, /href="\/assets\/app-shell\.css"/);
  assert.match(html, /href="\/assets\/home\.css"/);
  assert.match(html, /family=Inter:wght@400;500;600;700;800/);
  assert.match(html, /src="\/assets\/app-shell\.js"/);
  assert.match(html, /src="\/assets\/home\.js"/);
  assert.deepEqual(activeNavigationItems(html), ['/app']);
});

test('home renders authenticated teacher profile data', async () => {
  const html = await renderAppPage('home', {
    user: { displayName: 'Анна & Ко', email: 'anna@example.com', role: 'teacher' },
  });

  assert.match(html, /data-auth-state="authenticated" data-user-role="teacher"/);
  assert.equal((html.match(/class="brand(?: brand--mobile)?" href="\/app"/g) || []).length, 2);
  assert.match(html, /Анна &amp; Ко/);
  assert.match(html, /anna@example\.com/);
  assert.doesNotMatch(html, /data-open-new-lesson-modal/);
  assert.doesNotMatch(html, /id="new-lesson-modal"/);
});

test('home leads a new teacher along the path and shows what access they have today', async () => {
  const user = { id: 'teacher-1', displayName: 'Анна', email: 'anna@example.com', role: 'teacher' };
  const renderGift = async tariff => {
    const html = await renderAppPage('home', { user: { ...user, tariff } });
    return html.match(/<div class="home-path__gift">([\s\S]*?)<svg/)[1];
  };
  const html = await renderAppPage('home', { user: { ...user, tariff: { status: 'trial', daysLeft: 14 } } });
  const path = html.match(/<section class="home-path"[\s\S]*?<section class="library-panel"/)[0];

  assert.match(html, /Добро пожаловать, <span data-user-name>Анна<\/span>!/);
  assert.deepEqual([...path.matchAll(/<a class="home-path__go" href="([^"]+)"/g)].map(match => match[1]), ['/library.html', '/my-lessons', '/schedule']);
  assert.match(path, /id="create-class-button" type="button">Создать класс/);
  assert.match(path, /data-support-chat-open>Заказать урок/);

  assert.match(await renderGift({ status: 'trial', daysLeft: 14 }), /14 дней в подарок/);
  assert.match(await renderGift({ status: 'trial', daysLeft: 2 }), /Ещё 2 дня бесплатно/);
  assert.match(await renderGift({ status: 'expired', daysLeft: 0 }), /Продолжите с подпиской[\s\S]*href="\/settings\?tab=subscription"/);
  assert.match(await renderGift({ status: 'active', subscriptionEndsAt: '2027-05-01T12:00:00.000Z', daysLeft: 100 }), /Подписка активна[\s\S]*до 01\.05\.2027/);
  assert.match(await renderGift(null), /Весь EasyClass открыт/);
});

test('teacher reaches video calls from the sidebar and both profile menus and gets waiting-student alerts', async () => {
  const html = await renderAppPage('home', {
    user: { displayName: 'Анна', email: 'anna@example.com', role: 'teacher' },
  });

  assert.match(html, /<a class="nav-item" href="\/video-calls" data-video-calls-link>/);
  assert.equal((html.match(/href="\/video-calls" role="menuitem" data-video-calls-link>Видеозвонки<\/a>/g) || []).length, 2);
  assert.doesNotMatch(html, /href="\/lesson-drafts"/);
  assert.doesNotMatch(html, /href="\/lesson-templates"/);
  assert.match(html, /src="\/assets\/video-call-presence\.js"/);
});

test('signed-in teacher gets the notifications bell in the desktop and mobile headers', async () => {
  const html = await renderAppPage('home', {
    user: { displayName: 'Анна', email: 'anna@example.com', role: 'teacher' },
  });

  assert.equal((html.match(/<div class="notifications-wrap" data-notifications>/g) || []).length, 2);
  assert.match(html, /<div class="mobile-header__actions">\s*<div class="notifications-wrap" data-notifications>\s*<button class="notification-button" id="mobile-notifications-button"/);
  assert.match(html, /id="notifications-button"[^>]*aria-controls="notifications-panel"/);
  assert.match(html, /src="\/assets\/notifications\.js"/);
  assert.doesNotMatch(await renderAppPage('library'), /src="\/assets\/notifications\.js"/);
});

test('a guest support card opens the Telegram support group', async () => {
  const html = await renderAppPage('library');
  assert.match(html, /<a class="support-card" href="https:\/\/t\.me\/\+albE0gXCUfY1YmJi" target="_blank" rel="noopener">/);
  assert.doesNotMatch(html, /id="support-chat"|support-chat\.js/);
});

test('a signed-in support card opens the support chat, which keeps Telegram and email as fallbacks', async () => {
  const html = await renderAppPage('library', {
    user: { id: 'teacher-1', displayName: 'Анна', email: 'anna@example.com', role: 'teacher' },
  });
  const chat = html.match(/<section class="support-chat"[\s\S]*?<\/section>/)[0];

  assert.match(html, /<button class="support-card" type="button" aria-controls="support-chat" aria-expanded="false" data-support-chat-open>/);
  assert.match(chat, /Здравствуйте! 👋 Это поддержка EasyClass\. Если есть вопросы или пожелания, будем рады помочь\. Обычно отвечаем в течение часа\./);
  assert.match(chat, /maxlength="2000"/);
  assert.match(chat, /href="https:\/\/t\.me\/\+albE0gXCUfY1YmJi" target="_blank" rel="noopener"/);
  assert.match(chat, /href="mailto:support@easyclass-edu\.ru"/);
  assert.match(chat, /data-thread-key="support:teacher-1"/);
  assert.match(html, /src="\/assets\/notifications\.js" defer><\/script>\n  <script src="\/assets\/support-chat\.js"/);
});

test('admin sees lesson creation, drafts and templates links in both profile menus', async () => {
  const html = await renderAppPage('home', {
    user: { displayName: 'Администратор', email: 'admin@example.com', role: 'admin' },
  });

  assert.match(html, /data-user-role="admin"/);
  assert.equal((html.match(/data-open-new-lesson-modal/g) || []).length, 2);
  assert.equal((html.match(/>Создать урок<\/button>/g) || []).length, 2);
  assert.equal((html.match(/>Создать урок<\/button>\s*<a href="\/lesson-drafts" role="menuitem">Черновики уроков<\/a>/g) || []).length, 2);
  assert.equal((html.match(/href="\/lesson-drafts"/g) || []).length, 2);
  assert.equal((html.match(/Черновики уроков<\/a>\s*<a href="\/lesson-templates" role="menuitem">Шаблоны уроков<\/a>/g) || []).length, 2);
  assert.equal((html.match(/id="new-lesson-modal"/g) || []).length, 1);
  // Fields come from the chosen template; until the list arrives only the topic is shown.
  assert.match(html, /data-new-lesson-inputs>\s*<label[^>]*>\s*<span>Тема урока<\/span>\s*<input[^>]*name="topic"[^>]*required/);
  assert.doesNotMatch(html, /name="(warmUpTopic|grammarTopic)"/);
  assert.ok(html.indexOf('id="new-lesson-template"') < html.indexOf('data-new-lesson-inputs'));
  assert.match(html, /id="new-lesson-template-list" role="listbox"[^>]*hidden><\/ul>/);
  assert.match(html, /data-new-lesson-select/);
  assert.match(html, /name="template" value=""/);
  assert.doesNotMatch(html, /data-template-two-hint/);
  assert.equal((html.match(/data-new-lesson-choice-group/g) || []).length, 2);
  assert.match(html, /<legend>Возраст ученика<\/legend>/);
  assert.match(html, /data-value="9-11"/);
  assert.match(html, /aria-pressed="true" data-value="12-14"/);
  assert.match(html, /data-value="15-18"/);
  assert.match(html, /<legend>Уровень сложности<\/legend>/);
  assert.match(html, /data-value="A1"/);
  assert.match(html, /aria-pressed="true" data-value="A2"/);
  assert.match(html, /data-value="B1"/);
  assert.match(html, /data-value="B2"/);
  assert.match(html, /class="new-lesson-dialog__create" type="button" data-create-lesson-draft/);
});

test('schedule loads its scripts in order and shares the class modal and slot picker with the shell', async () => {
  const html = await renderAppPage('schedule', {
    user: { displayName: 'Анна', email: 'anna@example.com', role: 'teacher' },
  });
  const scripts = [...html.matchAll(/<script src="([^"]+)" defer><\/script>/g)].map(match => match[1]);

  assert.deepEqual(scripts.slice(-10), ['/assets/schedule-calendar.js', '/assets/week-grid.js', '/assets/slot-picker.js', '/assets/class-plan.js', '/assets/lesson-program-view.js', '/assets/class-modal.js', '/assets/video-call-presence.js', '/assets/notifications.js', '/assets/support-chat.js', '/assets/schedule.js']);
  assert.match(html, /href="\/assets\/class-modal\.css"/);
  assert.match(html, /href="\/assets\/week-grid\.css"[\s\S]*href="\/assets\/schedule\.css"/);
  assert.equal((html.match(/id="class-modal"/g) || []).length, 1);
  assert.equal((html.match(/id="slot-picker"/g) || []).length, 1);
  assert.equal((html.match(/data-slot-picker>/g) || []).length, 2);
  assert.deepEqual(activeNavigationItems(html), ['/schedule']);
});

test('classes page sits after schedule in the sidebar and shares the level and age chips with the class modal', async () => {
  const html = await renderAppPage('classes', {
    user: { displayName: 'Анна', email: 'anna@example.com', role: 'teacher' },
  });
  const scripts = [...html.matchAll(/<script src="([^"]+)" defer><\/script>/g)].map(match => match[1]);
  const navigation = [...html.matchAll(/<a class="nav-item[^"]*" href="([^"]+)"/g)].map(match => match[1]);

  assert.match(html, /<title>Классы — EasyClass<\/title>/);
  assert.deepEqual(navigation, ['/app', '/library.html', '/my-lessons', '/boards', '/schedule', '/classes', '/video-calls', '/settings']);
  assert.deepEqual(activeNavigationItems(html), ['/classes']);
  assert.ok(scripts.indexOf('/assets/choice-chips.js') < scripts.indexOf('/assets/class-modal.js'));
  assert.equal(scripts.at(-1), '/assets/classes.js');
  assert.match(html, /id="classes-level-choice" role="radiogroup"/);
  assert.match(html, /id="classes-age-choice" role="radiogroup"/);
});

test('my lessons render with the shared lesson card and their own navigation item', async () => {
  const html = await renderAppPage('myLessons', {
    user: { displayName: 'Анна', email: 'anna@example.com', role: 'teacher' },
  });
  assert.match(html, /<title>Мои материалы — EasyClass<\/title>/);
  assert.deepEqual(activeNavigationItems(html), ['/my-lessons']);
  assert.match(html, /href="\/assets\/lesson-card\.css"[\s\S]*href="\/assets\/my-lessons\.css"/);
  assert.match(html, /src="\/assets\/lesson-card\.js"[\s\S]*src="\/assets\/my-lessons\.js"/);
  assert.match(html, /id="my-lessons-grid"/);
});

test('guest does not see create lesson', async () => {
  const html = await renderAppPage('library');
  assert.doesNotMatch(html, /data-open-new-lesson-modal/);
  assert.doesNotMatch(html, /id="new-lesson-modal"/);
  assert.doesNotMatch(html, /role="menuitem" data-video-calls-link/);
  assert.doesNotMatch(html, /video-call-presence\.js/);
});

test('library renders inside the shared shell with one active navigation item', async () => {
  const html = await renderAppPage('library');

  assert.match(html, /<title>Библиотека уроков — EasyClass<\/title>/);
  assert.equal((html.match(/class="brand(?: brand--mobile)?" href="\/"/g) || []).length, 2);
  assert.match(html, /href="\/assets\/library\.css"/);
  assert.match(html, /src="\/assets\/library\.js"/);
  assert.match(html, /class="content content--library"/);
  assert.match(html, /id="lesson-grid"/);
  assert.match(html, /id="program"/);
  assert.doesNotMatch(html, /quick-panel|Быстрый выбор|Урок пока недоступен|Подсказки скоро появятся/);
  assert.deepEqual(activeNavigationItems(html), ['/library.html']);
});

test('lesson drafts render inside the shared shell for an admin', async () => {
  const html = await renderAppPage('lessonDrafts', {
    user: { displayName: 'Администратор', email: 'admin@example.com', role: 'admin' },
  });

  assert.match(html, /<title>Черновики уроков — EasyClass<\/title>/);
  assert.match(html, /href="\/assets\/lesson-drafts\.css"/);
  assert.match(html, /src="\/assets\/lesson-drafts\.js"/);
  assert.match(html, /class="content content--lesson-drafts"/);
  assert.match(html, /id="draft-grid"/);
  assert.deepEqual(activeNavigationItems(html), []);
});

test('lesson templates render inside the shared shell for an admin', async () => {
  const html = await renderAppPage('lessonTemplates', {
    user: { displayName: 'Администратор', email: 'admin@example.com', role: 'admin' },
  });

  assert.match(html, /<title>Шаблоны уроков — EasyClass<\/title>/);
  assert.match(html, /href="\/assets\/lesson-templates\.css"/);
  assert.match(html, /src="\/assets\/lesson-templates\.js"/);
  assert.match(html, /class="content content--lesson-templates"/);
  assert.match(html, /id="templates-copies"/);
  assert.deepEqual(activeNavigationItems(html), []);
});

test('video calls render inside the shared shell for a teacher', async () => {
  const html = await renderAppPage('videoCalls', {
    user: { displayName: 'Анна', email: 'anna@example.com', role: 'teacher' },
  });

  assert.match(html, /<title>Видеозвонки — EasyClass<\/title>/);
  assert.match(html, /href="\/assets\/video-calls\.css"/);
  assert.match(html, /src="\/assets\/video-calls\.js"/);
  assert.match(html, /id="create-video-call"/);
  assert.deepEqual(activeNavigationItems(html), ['/video-calls']);
});

test('hidden video call states cannot be forced visible by their layout styles', () => {
  const videoCallStyles = fs.readFileSync(path.join(ROOT, 'assets', 'video-calls.css'), 'utf8');
  assert.match(videoCallStyles, /\.call-state\[hidden\][\s\S]*?display:\s*none\s*!important;/);
  assert.match(videoCallStyles, /\.calls-grid\[hidden\][\s\S]*?display:\s*none\s*!important;/);
});

test('renderer rejects unknown application pages', async () => {
  await assert.rejects(renderAppPage('unknown'), /Unknown app page/);
});

test('logout returns the teacher to the public landing page', () => {
  const appShellScript = fs.readFileSync(path.join(ROOT, 'assets', 'app-shell.js'), 'utf8');
  assert.match(appShellScript, /window\.location\.assign\('\/'\)/);
  assert.doesNotMatch(appShellScript, /window\.location\.assign\('\/login'\)/);
});

test('lesson creation opens the drafts page while generation continues', () => {
  const appShellScript = fs.readFileSync(path.join(ROOT, 'assets', 'app-shell.js'), 'utf8');
  const requestBody = appShellScript.match(/body: JSON\.stringify\(\{([\s\S]*?)\n\s*\}\),/)[1];
  assert.match(appShellScript, /window\.location\.assign\('\/lesson-drafts'\)/);
  assert.doesNotMatch(appShellScript, /window\.location\.assign\(payload\.lessonUrl\)/);
  assert.match(appShellScript, /querySelectorAll\('\[data-new-lesson-choice-group\]'\)/);
  assert.match(appShellScript, /button\.setAttribute\('aria-pressed', String\(button === choice\)\)/);
  assert.match(requestBody, /\bageGroup\s*,/);
  assert.match(requestBody, /\blevel\s*,/);
});

test('lesson draft review action links to its editor', () => {
  const draftScript = fs.readFileSync(path.join(ROOT, 'assets', 'lesson-drafts.js'), 'utf8');
  assert.match(draftScript, /lesson-drafts\/\$\{encodeURIComponent\(draft\.id\)\}\/edit/);
  assert.doesNotMatch(draftScript, /futureAction\('Открыть редактор'/);
});

test('hidden lesson plan cannot be forced visible by its layout styles', () => {
  const editorStyles = fs.readFileSync(path.join(ROOT, 'assets', 'lesson-editor.css'), 'utf8');
  assert.match(editorStyles, /\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
});

test('the lesson preview gets the class modal, while live lessons keep the plain player', async () => {
  const player = fs.readFileSync(path.join(ROOT, 'lesson-editor.html'), 'utf8');
  const preview = await withClassModal(player);
  const scripts = [...preview.matchAll(/<script src="([^"]+)" defer><\/script>/g)].map(match => match[1]);

  assert.doesNotMatch(player, /id="class-modal"|class-modal\.(?:css|js)/);
  assert.match(preview, /href="\/assets\/class-modal\.css" \/>\n  <link rel="stylesheet" href="\/assets\/class-plan\.css" \/>\n  <link rel="stylesheet" href="\/assets\/lesson-program-view\.css" \/>\n<\/head>/);
  assert.deepEqual(scripts.slice(-6), ['/assets/schedule-calendar.js', '/assets/week-grid.js', '/assets/slot-picker.js', '/assets/class-plan.js', '/assets/lesson-program-view.js', '/assets/class-modal.js']);
  assert.equal((preview.match(/id="class-modal"/g) || []).length, 1);
  assert.equal((preview.match(/id="slot-picker"/g) || []).length, 1);
  assert.match(preview, /id="slot-picker"[\s\S]*src="\/assets\/schedule-calendar\.js"[\s\S]*<\/body>/);
});

test('teacher sees tariff link with trial gift icon or inactive label in both profile menus', async () => {
  const trialHtml = await renderAppPage('home', {
    user: {
      id: 'teacher-1',
      displayName: 'Анна',
      email: 'anna@example.com',
      role: 'teacher',
      tariff: { status: 'trial', trialEndsAt: '2026-12-31T00:00:00.000Z', daysLeft: 14 },
    },
  });

  assert.equal(
    (trialHtml.match(/<a class="profile-menu__tariff" href="\/settings\?tab=subscription" role="menuitem"><span>Подписка<\/span><span class="profile-menu__tariff-badge"><svg class="profile-menu__tariff-icon"[\s\S]*?<\/svg>14 дней<\/span><\/a>/g) || []).length,
    2,
  );
  assert.match(trialHtml, /id="class-modal" data-scheduling-locked="false"/);

  const expiredHtml = await renderAppPage('home', {
    user: {
      id: 'teacher-2',
      displayName: 'Ольга',
      email: 'olga@example.com',
      role: 'teacher',
      tariff: { status: 'expired', trialEndsAt: '2026-11-01T00:00:00.000Z', daysLeft: 0 },
    },
  });

  assert.equal(
    (expiredHtml.match(/<a class="profile-menu__tariff" href="\/settings\?tab=subscription" role="menuitem"><span>Подписка<\/span><span class="profile-menu__tariff-badge">Не активна<\/span><\/a>/g) || []).length,
    2,
  );
  assert.doesNotMatch(expiredHtml, /profile-menu__tariff-icon/);
  assert.match(expiredHtml, /id="class-modal" data-scheduling-locked="true"/);
  assert.match(expiredHtml, /Подписка от 550\u00a0₽\/мес/);
  assert.doesNotMatch(expiredHtml, /\{\{[A-Z_]+\}\}/);

  const activeHtml = await renderAppPage('home', {
    user: {
      id: 'teacher-3',
      displayName: 'Мария',
      email: 'maria@example.com',
      role: 'teacher',
      tariff: {
        status: 'active',
        trialEndsAt: '2026-11-01T00:00:00.000Z',
        subscriptionEndsAt: '2027-05-01T00:00:00.000Z',
        daysLeft: 180,
      },
    },
  });

  assert.equal(
    (activeHtml.match(/<a class="profile-menu__tariff" href="\/settings\?tab=subscription" role="menuitem"><span>Подписка<\/span><span class="profile-menu__tariff-badge profile-menu__tariff-badge--active">Активна<\/span><\/a>/g) || []).length,
    2,
  );
  assert.doesNotMatch(activeHtml, /profile-menu__tariff-icon/);
  assert.match(activeHtml, /id="class-modal" data-scheduling-locked="false"/);
});

test('admin and guest do not see the profile menu tariff link', async () => {
  const adminHtml = await renderAppPage('home', {
    user: { id: 'admin-1', displayName: 'Администратор', email: 'admin@example.com', role: 'admin', tariff: null },
  });
  const guestHtml = await renderAppPage('library');

  for (const html of [adminHtml, guestHtml]) {
    assert.doesNotMatch(html, /profile-menu__tariff/);
    assert.doesNotMatch(html, /href="\/settings\?tab=subscription" role="menuitem"/);
    assert.match(html, /id="class-modal" data-scheduling-locked="false"/);
  }
});
