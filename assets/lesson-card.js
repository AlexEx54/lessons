(() => {
  'use strict';
  // The card of a lesson: the same in the library and in «Мои материалы».

  const SKILL_ICONS = {
    Vocabulary: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5V5.5Z" stroke="currentColor" stroke-width="1.7"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5V5.5Z" stroke="currentColor" stroke-width="1.7"/></svg>',
    Speaking: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7.5h8a3 3 0 0 1 3 3v2a3 3 0 0 1-3 3H9l-3.5 3v-3H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M18 9.5c.9.6 1.5 1.6 1.5 2.7s-.6 2.1-1.5 2.7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    Listening: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 13v-1a8 8 0 0 1 16 0v1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M4 13v3.5A2.5 2.5 0 0 0 6.5 19H8v-6H4zM20 13v3.5A2.5 2.5 0 0 1 17.5 19H16v-6h4z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
    Watching: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="m10 9.2 4.8 2.8-4.8 2.8V9.2Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
    Writing: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h4l11-11-4-4L4 16v4Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m13 7 4 4" stroke="currentColor" stroke-width="1.7"/></svg>',
    Grammar: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 4h10M7 9h10M7 14h6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M5 20h14a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1Z" stroke="currentColor" stroke-width="1.7"/></svg>',
  };
  const DURATION_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.25" stroke="currentColor" stroke-width="1.7"/><path d="M12 8v4.5l2.5 1.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const DOTS_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';

  function escapeHtml(value) {
    return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  }

  const joined = (parts, separator) => parts.filter(Boolean).map(escapeHtml).join(` <span>${separator}</span> `);
  const skillTag = skill => `<span class="skill-tag">${SKILL_ICONS[skill] || SKILL_ICONS.Vocabulary}${escapeHtml(skill)}</span>`;
  const optional = (html, className) => (html ? `<p class="${className}">${html}</p>` : '');

  function actionButton({ label, look, onSelect }) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (look) button.className = `lesson-action--${look}`;
    button.addEventListener('click', onSelect);
    return button;
  }

  // mark: { state, text } puts a plan mark (class-plan.css) on the cover; note is a quiet line of the page's own;
  // actions: [{ label, look, onSelect }], look is 'primary', 'quiet' (a row of its own) or none.
  function create(lesson, { mark = null, note = '', actions = [] } = {}) {
    const article = document.createElement('article');
    article.className = 'lesson-card';
    const cover = mark ? `<span class="plan-mark plan-mark--${mark.state} plan-mark--cover">${escapeHtml(mark.text)}</span>` : '';
    // «Present Simple · Распорядок дня»: what the lesson teaches, for lessons marked up by the program.
    const program = joined([lesson.grammar_title, lesson.topic], '·');
    article.innerHTML = `
      <div class="lesson-cover"><img src="${escapeHtml(lesson.cover)}" alt="" loading="lazy" decoding="async" />${cover}</div>
      <div class="lesson-body">
        <h3>${escapeHtml(lesson.title)}</h3>
        <p class="lesson-facts">${joined([lesson.age_label, lesson.level, lesson.season_label], '•')}</p>
        ${optional(program, 'lesson-program')}
        <p class="lesson-description">${escapeHtml(lesson.description)}</p>
        <div class="lesson-skills">${lesson.skills.map(skillTag).join('')}</div>
        <p class="lesson-duration">${DURATION_ICON}${escapeHtml(lesson.duration)}</p>
        ${optional(escapeHtml(note), 'lesson-note')}
        <div class="lesson-actions"></div>
      </div>`;
    article.querySelector('.lesson-actions').append(...actions.map(actionButton));
    return article;
  }

  // One menu for all cards of a page: it lives in the top layer, so the card's overflow does not clip it.
  // An item is 'separator' or { label, onSelect, checked, danger }; an item with `checked` is one of a choice.
  function createMenu() {
    const menu = document.createElement('div');
    let owner = null;
    menu.className = 'lesson-menu';
    menu.popover = 'auto';
    menu.setAttribute('role', 'menu');
    const hide = () => menu.hidePopover();
    menu.addEventListener('toggle', event => {
      if (event.newState === 'open') document.addEventListener('scroll', hide, { capture: true });
      else document.removeEventListener('scroll', hide, { capture: true });
    });
    document.body.append(menu);

    function place() {
      const box = owner.getBoundingClientRect();
      const gap = 8;
      const below = box.bottom + 6;
      menu.style.left = `${Math.max(gap, Math.min(box.left, innerWidth - menu.offsetWidth - gap))}px`;
      menu.style.top = `${below + menu.offsetHeight <= innerHeight - gap ? below : Math.max(gap, box.top - menu.offsetHeight - 6)}px`;
    }

    function renderItem(item) {
      if (item === 'separator') {
        const separator = document.createElement('hr');
        separator.setAttribute('role', 'separator');
        return separator;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.label;
      button.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemradio');
      if (item.checked !== undefined) button.setAttribute('aria-checked', String(item.checked));
      if (item.danger) button.className = 'lesson-menu__danger';
      button.addEventListener('click', () => { hide(); item.onSelect(); });
      return button;
    }

    function addButton(article, items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lesson-menu-button';
      button.setAttribute('aria-label', 'Действия с уроком');
      button.setAttribute('aria-haspopup', 'menu');
      button.innerHTML = DOTS_ICON;
      button.popoverTargetElement = menu;
      // As the menu's invoker the button does not light-dismiss it; a second click closes it natively.
      button.addEventListener('click', event => {
        const isOpen = menu.matches(':popover-open');
        if (isOpen && owner === button) return;
        // Opening here instead of natively places the menu before the first paint and moves an open menu between cards.
        event.preventDefault();
        owner = button;
        menu.replaceChildren(...items().map(renderItem));
        if (!isOpen) menu.showPopover();
        place();
        (menu.querySelector('[aria-checked="true"]') ?? menu.querySelector('button')).focus({ preventScroll: true });
      });
      article.querySelector('.lesson-cover').append(button);
    }

    return { addButton };
  }

  window.LessonCard = { create, createMenu, escapeHtml };
})();
