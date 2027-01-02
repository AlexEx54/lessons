(() => {
  'use strict';

  const ProgramView = window.LessonProgramView;
  const { escapeHtml } = window.LessonCard;
  const PAGE_SIZE = 8;
  let libraryLessons = [];
  let filtered = [];
  let shown = 0;

  const VIEW_STORAGE_KEY = 'easyclass.libraryView';

  // view: «По программе» or «Все уроки»; tab: the level open in the program view, never 'all'.
  const state = { view: 'all', tab: null, age: 'all', level: 'all', category: 'all', query: '' };
  let viewChosen = false;
  let program = null;
  const programList = document.getElementById('program');
  const levelChips = [...document.querySelectorAll('[data-filter="level"] .chip')];
  const grid = document.getElementById('lesson-grid');
  const empty = document.getElementById('empty-state');
  const showMore = document.getElementById('show-more');
  const orderHint = document.getElementById('order-hint');
  const programEmpty = document.getElementById('program-empty');
  const classPicker = document.getElementById('library-class');
  const classSelect = document.getElementById('library-class-select');
  const classHint = document.getElementById('library-class-hint');
  let classes = [];
  // The class chosen in «Для класса» with its sessions, and what ClassPlan makes of them for the current render.
  let chosenClass = null;
  let plan = null;
  let classRequest = 0;

  function showToast(message) {
    window.AppShell.showToast(message);
  }

  const BADGE_LABELS = { new: 'NEW', popular: 'Популярное' };
  const BADGE_OPTIONS = [['new', 'Новый'], ['popular', 'Популярный'], [null, 'Без отметки']];
  const isAdmin = document.body.dataset.userRole === 'admin';
  const lessonMenu = isAdmin ? window.LessonCard.createMenu() : null;

  function renderBadge(article, badge) {
    article.querySelector('.cover-badge')?.remove();
    if (!badge) return;
    const label = document.createElement('span');
    label.className = `cover-badge cover-badge--${badge}`;
    label.textContent = BADGE_LABELS[badge];
    article.querySelector('.lesson-cover').append(label);
  }

  async function sendLessonRequest(url, method, body, fallbackError) {
    const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || fallbackError);
  }

  async function changeBadge(lesson, article, badge) {
    const previous = lesson.badge;
    lesson.badge = badge;
    renderBadge(article, badge);
    try {
      await sendLessonRequest(`/api/library/${encodeURIComponent(lesson.id)}/badge`, 'PUT', { badge }, 'Не удалось изменить отметку урока.');
    } catch (error) {
      lesson.badge = previous;
      renderBadge(article, previous);
      showToast(error.message);
    }
  }

  async function unpublishLesson(lesson, article) {
    try {
      await sendLessonRequest(`/api/library/${encodeURIComponent(lesson.id)}/publication`, 'DELETE', { expectedRevision: lesson.revision }, 'Не удалось скрыть урок.');
      libraryLessons = libraryLessons.filter(item => item.id !== lesson.id);
      filtered = filtered.filter(item => item.id !== lesson.id);
      shown -= 1;
      article.remove();
      updateListState();
      showToast('Урок снят с публикации.');
    } catch (error) { showToast(error.message); }
  }

  async function editProgram(lesson, article) {
    const saved = await window.LessonPublication.editProgram(lesson);
    // The menu item that opened the window is hidden by now, so focus goes back to the card's menu button.
    if (!saved) { article.querySelector('.lesson-menu-button').focus(); return; }
    for (const key of ['grammar_point', 'grammar_title', 'topic', 'season', 'season_label']) lesson[key] = saved[key];
    redrawCard(lesson, article);
    showToast('Урок обновлён.');
  }

  function redrawCard(lesson, article) {
    const updated = lessonCard(lesson);
    article.replaceWith(updated);
    updated.querySelector('.lesson-menu-button').focus();
  }

  const copyLessonLink = lesson => window.CopyText.copyText(new URL(`/library/${encodeURIComponent(lesson.id)}`, window.location.origin).href)
    .then(() => true, () => false);

  async function copySharedLink(lesson) {
    showToast(await copyLessonLink(lesson) ? 'Ссылка скопирована.' : 'Не удалось скопировать ссылку.');
  }

  async function shareLesson(lesson, article, shared) {
    // Copying starts before the request: Safari allows it only right after the click.
    const copying = shared && copyLessonLink(lesson);
    try {
      await sendLessonRequest(`/api/library/${encodeURIComponent(lesson.id)}/sharing`, 'PUT', { shared }, 'Не удалось изменить доступ к уроку.');
    } catch (error) { showToast(error.message); return; }
    const leftLanding = !shared && lesson.is_showcased;
    lesson.is_shared = shared;
    if (!shared) lesson.is_showcased = false;
    redrawCard(lesson, article);
    if (!shared) showToast(leftLanding ? 'Доступ по ссылке закрыт, урок убран с главной.' : 'Доступ по ссылке закрыт.');
    else showToast(await copying ? 'Урок открыт по ссылке, ссылка скопирована.' : 'Урок открыт по ссылке. Скопируйте её в меню урока.');
  }

  function sharingItems(lesson, article) {
    if (!lesson.is_shared) return [{ label: 'Открыть по ссылке', onSelect: () => shareLesson(lesson, article, true) }];
    return [
      { label: 'Скопировать ссылку', onSelect: () => copySharedLink(lesson) },
      { label: 'Закрыть доступ по ссылке', onSelect: () => shareLesson(lesson, article, false) },
    ];
  }

  async function showcaseLesson(lesson, article, showcased) {
    try {
      await sendLessonRequest(`/api/library/${encodeURIComponent(lesson.id)}/showcase`, 'PUT', { showcased }, 'Не удалось изменить витрину на главной.');
    } catch (error) { showToast(error.message); return; }
    lesson.is_showcased = showcased;
    if (showcased) lesson.is_shared = true;
    redrawCard(lesson, article);
    showToast(showcased ? 'Урок показан на главной и открыт без регистрации.' : 'Урок убран с главной. По ссылке он по-прежнему открыт.');
  }

  function showcaseItem(lesson, article) {
    return lesson.is_showcased
      ? { label: 'Убрать с главной', onSelect: () => showcaseLesson(lesson, article, false) }
      : { label: 'Показать на главной', onSelect: () => showcaseLesson(lesson, article, true) };
  }

  // Where the lesson is open without an account; only admins see it.
  function accessNote(lesson) {
    if (lesson.is_showcased) return 'На главной';
    return lesson.is_shared ? 'Открыт по ссылке' : '';
  }

  function lessonMenuItems(lesson, article) {
    const items = BADGE_OPTIONS.map(([badge, label]) => ({
      label, checked: lesson.badge === badge, onSelect: () => { if (lesson.badge !== badge) changeBadge(lesson, article, badge); },
    }));
    items.push('separator', ...sharingItems(lesson, article), showcaseItem(lesson, article));
    items.push('separator', { label: 'Грамматика и тема…', onSelect: () => editProgram(lesson, article) });
    if (lesson.can_unpublish) items.push('separator', { label: 'Снять с публикации', danger: true, onSelect: () => unpublishLesson(lesson, article) });
    return items;
  }

  // «Дальше по программе», «Проводили 9 ноября»: where the lesson stands for the chosen class.
  function classMark(lesson) {
    const mark = plan?.marks.get(lesson.id);
    return mark && { state: mark.state, text: window.ClassPlan.markText(mark) };
  }

  function lessonCard(lesson) {
    const article = window.LessonCard.create(lesson, {
      mark: classMark(lesson),
      note: isAdmin ? accessNote(lesson) : '',
      actions: [
        { label: 'Предпросмотр', onSelect: () => { window.location.href = `/library/${encodeURIComponent(lesson.id)}`; } },
        { label: 'Запланировать', look: 'primary', onSelect: () => window.ClassModal.open({
          lessonId: lesson.id, classId: chosenClass?.item.id ?? null, onCreated: refreshClasses,
        }) },
      ],
    });
    article.querySelector('.lesson-actions').append(takeButton(lesson));
    renderBadge(article, lesson.badge);
    if (isAdmin) lessonMenu.addButton(article.querySelector('.lesson-cover'), () => lessonMenuItems(lesson, article));
    return article;
  }

  function takeButton(lesson) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lesson-action--quiet';
    window.TakeLesson.bind(button, lesson.id, { notify: showToast });
    return button;
  }

  // Age, category and search; the level is a filter of the list and a tab of the program view.
  function matchesFilters(lesson) {
    const query = state.query.toLocaleLowerCase('ru-RU');
    return (state.age === 'all' || lesson.age === state.age)
      && (state.category === 'all' || lesson.category === state.category)
      && (!query || `${lesson.title} ${lesson.description} ${lesson.grammar_title ?? ''} ${lesson.topic ?? ''} ${lesson.season_label ?? ''} ${lesson.skills.join(' ')}`.toLocaleLowerCase('ru-RU').includes(query));
  }

  const isNarrowed = () => Boolean(state.query) || [state.age, state.level, state.category].some(value => value !== 'all');

  function updateListState() {
    empty.hidden = filtered.length > 0;
    grid.hidden = filtered.length === 0;
    showMore.hidden = shown >= filtered.length;
    orderHint.hidden = filtered.length === 0 || !isNarrowed();
  }

  function hideList() {
    [grid, empty, showMore, orderHint].forEach(node => { node.hidden = true; });
  }

  // The order starts from what the teacher was looking for; the chosen class knows its level and age better than the filters.
  function orderFromSearch() {
    const filter = name => (state[name] === 'all' ? null : state[name]);
    window.LessonOrder.openWith({
      level: chosenClass?.item.level ?? filter('level'),
      age: chosenClass?.item.age ?? filter('age'),
      wishes: state.query && `Ищу урок: ${state.query}. `,
    });
  }

  // Count all available columns, even when a search returns fewer cards.
  function columnCount() {
    return getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  }

  // Appends the next page without touching cards that are already shown.
  // The page is at least PAGE_SIZE cards and is rounded up to end on a full row.
  function appendPage() {
    const columns = columnCount();
    const page = filtered.slice(shown, Math.ceil((shown + PAGE_SIZE) / columns) * columns);
    const fragment = document.createDocumentFragment();
    page.forEach(lesson => fragment.append(lessonCard(lesson)));
    grid.append(fragment);
    shown += page.length;
    updateListState();
  }

  // Full rebuild — only when the lesson set or filters change. A chosen class puts its lessons in the program order.
  function resetList() {
    filtered = (plan?.items.map(item => item.lesson) ?? libraryLessons).filter(lesson => (state.level === 'all' || lesson.level === state.level) && matchesFilters(lesson));
    shown = 0;
    grid.replaceChildren();
    grid.hidden = false; // A hidden grid has no tracks to measure.
    appendPage();
  }

  function previewLink(lesson) {
    const link = document.createElement('a');
    link.href = `/library/${encodeURIComponent(lesson.id)}`;
    return link;
  }

  // Admins see every grammar point of the level, so the gaps of the library show; teachers see points with lessons.
  function renderProgram() {
    const rows = ProgramView.rows({ lessons: libraryLessons, grammar: program.grammar, level: state.tab })
      .filter(row => row.lessons.length || (isAdmin && row.number));
    programList.replaceChildren(...rows.map(row => ProgramView.renderRow(row, { plan, matches: matchesFilters, createPill: previewLink })));
    programList.hidden = rows.length === 0;
    document.getElementById('program-empty-title').textContent = `На уровне ${state.tab} пока нет уроков`;
    programEmpty.hidden = rows.length > 0;
  }

  // The view and the program tab survive a reload; the filters do not.
  function restoreView() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(VIEW_STORAGE_KEY));
      if (saved?.view === 'program' || saved?.view === 'all') {
        state.view = saved.view;
        viewChosen = true;
      }
      if (levelChips.some(chip => chip.dataset.value === saved?.tab)) state.tab = saved.tab;
    } catch (_error) {
      // Storage is off or holds a broken value: the page opens with the defaults.
    }
  }

  function saveView() {
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify({ view: state.view, tab: state.tab }));
    } catch (_error) {
      // The choice still works until the page is reloaded.
    }
  }

  function markControls() {
    document.querySelectorAll('#library-views [data-view]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
      button.classList.toggle('view-switch__hint', !viewChosen && state.view === 'all' && button.dataset.view === 'program');
    });
    const level = state.view === 'program' ? state.tab : state.level;
    levelChips.forEach(chip => chip.classList.toggle('chip--active', chip.dataset.value === level));
  }

  function renderClassHint() {
    classHint.hidden = !chosenClass;
    if (!chosenClass) return;
    const { item } = chosenClass;
    if (!plan.profile) {
      classHint.innerHTML = 'У класса не указаны уровень и возраст. <a href="/classes">Укажите их</a>, и уроки подберутся по программе.';
      return;
    }
    const next = plan.nextPoint
      ? `Дальше по программе: <b>${escapeHtml(plan.nextPoint.title)}</b>.`
      : `На уровне ${escapeHtml(item.level)} не осталось уроков на новые темы.`;
    classHint.innerHTML = `Программа для ${escapeHtml(item.level)} · ${escapeHtml(item.age_label)}. ${next}`;
  }

  function render() {
    const isProgram = state.view === 'program';
    plan = chosenClass && window.ClassPlan.rank({
      lessons: libraryLessons, grammar: program.grammar, profile: chosenClass.item, history: chosenClass.history,
    });
    renderClassHint();
    markControls();
    programList.hidden = !isProgram;
    programEmpty.hidden = true;
    if (!isProgram) { resetList(); return; }
    hideList();
    renderProgram();
  }

  document.getElementById('library-views').addEventListener('click', event => {
    const button = event.target.closest('[data-view]');
    if (!button || button.dataset.view === state.view) return;
    state.view = button.dataset.view;
    viewChosen = true;
    saveView();
    if (chosenClass || linkedView) writeClassToUrl(chosenClass?.item.id);
    render();
  });

  document.getElementById('filters').addEventListener('click', event => {
    const button = event.target.closest('.chip');
    if (!button) return;
    const group = button.closest('[data-filter]');
    const filter = group.dataset.filter;
    if (filter === 'level' && state.view === 'program') {
      state.tab = button.dataset.value;
      saveView();
      render();
      return;
    }
    const isActive = button.classList.contains('chip--active');
    group.querySelectorAll('.chip').forEach(chip => chip.classList.remove('chip--active'));
    if (isActive) {
      state[filter] = 'all';
    } else {
      button.classList.add('chip--active');
      state[filter] = button.dataset.value;
    }
    render();
  });
  document.getElementById('lesson-search').addEventListener('input', event => {
    state.query = event.target.value.trim();
    render();
  });
  showMore.addEventListener('click', appendPage);
  ['order-missing', 'order-other'].forEach(id => document.getElementById(id).addEventListener('click', orderFromSearch));

  async function fetchJson(url) {
    const response = await fetch(url, { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Запрос не выполнен.');
    return payload;
  }

  // Only teachers have classes; without any the picker stays hidden.
  async function loadClasses() {
    try {
      classes = (await fetchJson('/api/classes')).classes;
    } catch (_error) {
      classes = [];
    }
    const label = item => (item.level && item.age ? `${item.name} · ${item.level} · ${item.age_label}` : item.name);
    classSelect.replaceChildren(new Option('Не выбран', ''), ...classes.map(item => new Option(label(item), item.id)));
    classSelect.value = chosenClass?.item.id ?? '';
    classPicker.hidden = classes.length === 0;
  }

  // ?class= links to the program. Keep an explicit list choice on reload as well.
  function writeClassToUrl(id) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('class', id);
    else url.searchParams.delete('class');
    if (id && state.view === 'all') url.searchParams.set('view', 'all');
    else url.searchParams.delete('view');
    window.history.replaceState(null, '', url);
  }

  // A class link opens its program without overwriting the teacher's saved library view.
  // Picking a class inside the library keeps the current view.
  async function chooseClass(id, { reveal = false, linkedView = null } = {}) {
    const request = ++classRequest;
    const item = classes.find(entry => entry.id === id) ?? null;
    classSelect.value = item?.id ?? '';
    let history = null;
    if (item) {
      try {
        history = (await fetchJson(`/api/classes/${encodeURIComponent(item.id)}/sessions`)).sessions;
      } catch (_error) {
        if (request === classRequest) { showToast('Не удалось загрузить занятия класса.'); chooseClass(null); }
        return;
      }
    }
    if (request !== classRequest) return;
    chosenClass = item && { item, history };
    if (reveal && item?.level && item.age) {
      state.tab = item.level;
      if (linkedView) state.view = linkedView;
    }
    writeClassToUrl(item?.id);
    render();
    if (reveal && state.view === 'program' && plan?.nextPoint) {
      // Measure after the loading message above the program has disappeared.
      const next = programList.querySelector('.program-row--next');
      if (next) requestAnimationFrame(() => next.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }
  }

  // A new session may add a class or plan a lesson for the chosen one.
  async function refreshClasses() {
    await loadClasses();
    await chooseClass(chosenClass?.item.id ?? null);
  }

  classSelect.addEventListener('change', () => chooseClass(classSelect.value || null, { reveal: true }));

  async function loadLibrary() {
    document.getElementById('library-loading').hidden = false;
    document.getElementById('library-error').hidden = true;
    hideList();
    programList.hidden = true;
    programEmpty.hidden = true;
    try {
      const [payload, programData] = await Promise.all([fetchJson('/api/library'), window.LessonPublication.loadProgram(), loadClasses(), window.TakeLesson.load()]);
      if (!Array.isArray(payload.lessons)) throw new Error('Не удалось загрузить библиотеку.');
      libraryLessons = payload.lessons;
      program = programData;
      // The program view opens on the first level that has lessons.
      state.tab ??= levelChips.map(chip => chip.dataset.value).find(level => libraryLessons.some(lesson => ProgramView.levelOf(lesson, program.grammar) === level)) ?? levelChips[0].dataset.value;
      if (classId) await chooseClass(classId, { reveal: true, linkedView: linkedView === 'all' ? 'all' : 'program' });
      else render();
    } catch (_error) {
      document.getElementById('library-error').hidden = false;
    } finally {
      document.getElementById('library-loading').hidden = true;
    }
  }
  document.getElementById('library-retry').addEventListener('click', loadLibrary);
  restoreView();
  // Follow a direct link from the welcome page without changing the saved preference.
  const params = new URLSearchParams(window.location.search);
  const classId = params.get('class');
  const linkedView = params.get('view');
  if (!classId && (linkedView === 'all' || linkedView === 'program')) {
    state.view = linkedView;
    viewChosen = true;
  }
  markControls();
  loadLibrary();
})();
