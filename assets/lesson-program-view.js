(() => {
  'use strict';
  // Lessons laid out by the grammar program: a row per grammar point with its lessons as pills.
  // The page decides which rows to show and what a pill is (a link, a choice); this module gives both the same look.

  // Format icons of the program view, keyed by the card's format: one stroke and size, bigger than the skill icons.
  const formatIcon = paths => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const formatIcons = {
    caseFiles: formatIcon('<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6M7.5 10h5"/>'),
    reading: formatIcon('<path d="M12 6.8C10.2 5.5 7.8 5 4 5v12.6c3.8 0 6.2.5 8 1.9 1.8-1.4 4.2-1.9 8-1.9V5c-3.8 0-6.2.5-8 1.8Z"/><path d="M12 6.8v12.7"/>'),
    video: formatIcon('<circle cx="12" cy="12" r="9"/><path d="M10.2 8.9v6.2a.5.5 0 0 0 .77.42l4.8-3.1a.5.5 0 0 0 0-.84l-4.8-3.1a.5.5 0 0 0-.77.42Z" fill="currentColor" stroke-width="1"/>'),
    debate: formatIcon('<path d="M3.5 6.5A2.5 2.5 0 0 1 6 4h7.5A2.5 2.5 0 0 1 16 6.5v3.5a2.5 2.5 0 0 1-2.5 2.5H9l-3.5 3v-3A2.5 2.5 0 0 1 3.5 10V6.5Z"/><path d="M19.5 9.6A2.4 2.4 0 0 1 20.5 11.5V15a2.5 2.5 0 0 1-2 2.45V20l-3-2.5H12a2.5 2.5 0 0 1-2.2-1.3"/>'),
    situation: formatIcon('<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/>'),
    lesson: formatIcon('<path d="M14 3.5H7A2 2 0 0 0 5 5.5v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5l-5-5Z"/><path d="M14 3.5v5h5M8.5 13h7M8.5 16.5h4.5"/>'),
  };
  const AGES = ['9-11', '12-14', '15-18', 'adults'];
  const VISIBLE_PILLS = 5;

  function escapeHtml(value) {
    return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  }

  // A lesson sits under its grammar point's level; a lesson without grammar sits under its own level.
  function levelOf(lesson, grammar) {
    return grammar.find(point => point.key === lesson.grammar_point)?.level ?? lesson.level;
  }

  // Grammar rows of one level in program order, then the lessons of that level without grammar.
  // Points without lessons get a row too: it shows a gap of the library.
  function rows({ lessons, grammar, level }) {
    const known = new Set(grammar.map(point => point.key));
    return [
      ...grammar.filter(point => point.level === level).map((point, index) => ({
        key: point.key, level, number: index + 1, title: point.title, hint: point.hint,
        lessons: lessons.filter(lesson => lesson.grammar_point === point.key),
      })),
      { key: null, level, number: null, title: 'Без грамматики', hint: 'уроки на тему, без отдельной грамматики',
        lessons: lessons.filter(lesson => !known.has(lesson.grammar_point) && lesson.level === level) },
    ];
  }

  function byLevelAgeTitle(a, b) {
    return a.level.localeCompare(b.level) || AGES.indexOf(a.age) - AGES.indexOf(b.age) || a.title.localeCompare(b.title, 'en');
  }

  // A class with a level and age dims the lessons for other ages, except the ones it took or takes next.
  function fitsClass(lesson, plan) {
    return !plan?.profile || lesson.age === plan.profile.age || plan.marks.has(lesson.id);
  }

  // «Проводили 9 ноября · B1 12–14 лет · Хэллоуин»: the level is shown only when it differs from the grammar point's.
  // The next lesson has no mark of its own, the row says «Дальше».
  function fillPill(pill, lesson, { level, mark }) {
    const isNext = mark?.state === 'next';
    const format = lesson.format_label ? `role="img" aria-label="${escapeHtml(lesson.format_label)}" title="${escapeHtml(lesson.format_label)}"` : 'aria-hidden="true"';
    const age = lesson.level === level ? escapeHtml(lesson.age_label) : `<b>${escapeHtml(lesson.level)}</b> ${escapeHtml(lesson.age_label)}`;
    const planMark = mark && !isNext ? `<span class="plan-mark plan-mark--${mark.state}">${escapeHtml(window.ClassPlan.markText(mark))}</span>` : '';
    const facts = [planMark, age, escapeHtml(lesson.season_label)].filter(Boolean).join(' · ');
    pill.classList.add('lesson-pill');
    pill.classList.toggle('lesson-pill--next', isNext);
    pill.innerHTML = `<span class="lesson-pill__icon" ${format}>${formatIcons[lesson.format] ?? formatIcons.lesson}</span>
      <span class="lesson-pill__text"><span class="lesson-pill__title">${escapeHtml(lesson.title)}</span>
      <span class="lesson-pill__facts">${facts}</span></span>`;
  }

  // Pills beyond the first ones wait behind «Ещё N», except a chosen one; it opens only its own row, until the next render.
  function morePills(hiddenPills) {
    hiddenPills.forEach(pill => { pill.hidden = true; });
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lesson-pill lesson-pill--more';
    button.textContent = `Ещё ${hiddenPills.length}`;
    button.addEventListener('click', () => {
      hiddenPills.forEach(pill => { pill.hidden = false; });
      hiddenPills[0].focus();
      button.remove();
    });
    return button;
  }

  // plan: what ClassPlan.rank returned for the chosen class, or null without one.
  // matches(lesson): lessons that miss it are dimmed instead of hidden, so rows stay put; the matching ones go first.
  // createPill(lesson): the empty element of a lesson, with its own behaviour.
  function renderRow(row, { plan = null, matches, createPill }) {
    const item = document.createElement('li');
    const isNext = Boolean(row.key) && row.key === plan?.nextPoint?.key;
    const isHeld = Boolean(row.key) && Boolean(plan?.heldPoints.has(row.key));
    item.className = ['program-row', !row.number && 'program-row--free', isNext && 'program-row--next', isHeld && 'program-row--held']
      .filter(Boolean).join(' ');
    item.innerHTML = `<div class="program-row__point"><span class="program-row__number" aria-hidden="true">${row.number ?? ''}</span>
      <div>${isNext ? '<span class="program-row__next">Дальше</span>' : ''}<h3>${escapeHtml(row.title)}</h3>
      <p>${escapeHtml(row.hint)}${isHeld ? '<span class="visually-hidden"> — пройдено</span>' : ''}</p></div></div>
      <div class="program-row__lessons"></div>`;
    const container = item.querySelector('.program-row__lessons');
    if (!row.lessons.length) {
      container.innerHTML = '<span class="program-row__none">нет уроков</span>';
      return item;
    }
    const markOf = lesson => plan?.marks.get(lesson.id);
    const isNextLesson = lesson => markOf(lesson)?.state === 'next';
    const matching = new Set(row.lessons.filter(lesson => matches(lesson) && fitsClass(lesson, plan)));
    const ordered = [...row.lessons].sort((a, b) => matching.has(b) - matching.has(a) || isNextLesson(b) - isNextLesson(a) || byLevelAgeTitle(a, b));
    const pills = ordered.map(lesson => {
      const pill = createPill(lesson);
      fillPill(pill, lesson, { level: row.level, mark: markOf(lesson) });
      pill.classList.toggle('lesson-pill--dimmed', !matching.has(lesson));
      return pill;
    });
    container.append(...pills);
    const extraPills = pills.slice(VISIBLE_PILLS).filter(pill => pill.getAttribute('aria-checked') !== 'true');
    if (extraPills.length) container.append(morePills(extraPills));
    return item;
  }

  window.LessonProgramView = Object.freeze({ levelOf, rows, renderRow });
})();
