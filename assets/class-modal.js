(() => {
  'use strict';

  const Calendar = window.ScheduleCalendar;
  const Chips = window.ChoiceChips;
  const ProgramView = window.LessonProgramView;
  const LESSON_VIEW_STORAGE_KEY = 'easyclass.classLessonView';
  const LESSON_VIEWS = ['picks', 'program', 'own'];
  const classModal = document.getElementById('class-modal');
  const classDialog = classModal.querySelector('.class-dialog');
  const classNameInput = document.getElementById('class-name-input');
  const classGroupInput = document.getElementById('class-group-input');
  const levelChoice = document.getElementById('class-level-choice');
  const ageChoice = document.getElementById('class-age-choice');
  const profileChoices = [levelChoice, ageChoice];
  const classListStatus = document.getElementById('class-list-status');
  const classListRetry = document.getElementById('class-list-retry');
  const classModeTabs = document.getElementById('class-mode');
  const classExistingPanel = document.getElementById('class-existing-panel');
  const classNewPanel = document.getElementById('class-new-panel');
  const classList = document.getElementById('class-list');
  const classSearch = document.getElementById('class-search-input');
  const classNextButton = document.getElementById('class-next-button');
  const classBackButton = document.getElementById('class-back-button');
  const attachLessonButton = document.getElementById('attach-lesson-button');
  const classProgress = document.getElementById('class-progress');
  const lessonPickerList = document.getElementById('lesson-picker-list');
  const chosenLessonBox = document.getElementById('chosen-lesson');
  const chosenLessonTitle = document.getElementById('chosen-lesson-title');
  const chosenLessonLink = document.getElementById('chosen-lesson-link');
  const lessonViewSwitch = document.getElementById('lesson-view');
  const programLevelChoice = document.getElementById('lesson-program-level');
  const programList = document.getElementById('lesson-program');
  const recommendationTrack = document.getElementById('recommendation-track');
  const recommendationStatus = document.getElementById('recommendation-status');
  const allLessonsButton = document.getElementById('class-all-lessons');
  const retryLessonsButton = document.getElementById('class-retry-lessons');
  const lessonPickerHint = document.getElementById('lesson-picker-hint');
  const defaultPickerHint = lessonPickerHint.textContent;
  const completionLink = document.getElementById('class-completion-link');
  const completionLesson = document.getElementById('class-completion-lesson');
  const copyClassLinkButton = document.getElementById('copy-class-link-button');
  const completionDoneButton = document.getElementById('class-completion-done-button');
  const classTimeInput = document.getElementById('class-time-input');
  const classTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const lessonSearch = document.getElementById('class-lesson-search');
  const classError = document.getElementById('class-error');
  const launchButton = document.getElementById('class-launch-button');
  const completionHeading = document.getElementById('class-completion-heading');
  const completionHintNew = document.getElementById('class-completion-hint-new');
  const completionHintGroup = document.getElementById('class-completion-hint-group');
  const completionHintExisting = document.getElementById('class-completion-hint-existing');
  const classPaywall = document.getElementById('class-paywall');
  const classPaywallCta = document.getElementById('class-paywall-cta');
  let onCreated = null;
  let classStep = 1;
  let classes = [];
  let classesLoaded = false;
  let classRequest = 0;
  let classMode = 'existing';
  let selectedClassId = null;
  let selectedLessonId = null;
  let preferredLessonId = null;
  // The library lessons in the order of the plan, and the teacher's own lessons («Мои материалы»), last changed first.
  let allRecommendations = [];
  let ownLessons = [];
  let ownLessonsFailed = false;
  // What ClassPlan made of the library lessons for the class (null until they are loaded), and the grammar program it was made with.
  let plan = null;
  let grammar = [];
  // The class the lessons are picked for, and its planned and held lessons of both kinds, by lesson id.
  let plannedClass = null;
  let marks = new Map();
  // «Подборка» ('picks'), «По программе» ('program') or «Мои материалы» ('own'), and the level open in the program.
  let lessonView = savedLessonView();
  let programLevel = null;
  let showAllLessons = false;
  let recommendationRequest = 0;
  let loadingRecommendations = false;
  let classesLoading = Promise.resolve();
  let programRequest = null;
  let savingClass = false;
  let createdSession = null;
  let requestKey = null;
  let requestPayload = null;
  document.getElementById('class-time-zone').textContent = `Часовой пояс: ${classTimeZone}`;

  const selectedClass = () => classes.find(item => item.id === selectedClassId);

  function savedLessonView() {
    try {
      const view = window.localStorage.getItem(LESSON_VIEW_STORAGE_KEY);
      return LESSON_VIEWS.includes(view) ? view : 'picks';
    } catch {
      return 'picks';
    }
  }

  // Both are required for a new class; every missing one is marked and the first gets focus.
  function checkProfile() {
    const missing = Chips.markMissing(profileChoices);
    if (!missing.length) return true;
    classError.textContent = missing.length > 1 ? 'Выберите уровень и возраст класса.'
      : missing[0] === levelChoice ? 'Выберите уровень класса.' : 'Выберите возраст класса.';
    return false;
  }

  function setClassMode(mode) {
    classMode = mode;
    classError.textContent = '';
    classModeTabs.querySelectorAll('[data-mode]').forEach(tab => {
      const active = tab.dataset.mode === mode;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    classExistingPanel.hidden = !classesLoaded || mode !== 'existing';
    classNewPanel.hidden = !classesLoaded || mode !== 'new';
  }

  function focusClassStep() {
    if (classMode === 'existing') {
      (classList.querySelector('[aria-checked="true"]') ?? classList.querySelector('.class-option') ?? classSearch).focus();
      return;
    }
    classNameInput.focus();
    classNameInput.select();
  }

  const focusLessonSearch = () => { if (classStep === 2) lessonSearch.focus(); };

  function createClassOption(item) {
    const option = document.createElement('button');
    option.className = 'class-option';
    option.type = 'button';
    option.dataset.classId = item.id;
    option.setAttribute('role', 'radio');
    option.setAttribute('aria-checked', String(item.id === selectedClassId));
    const avatar = document.createElement('span');
    avatar.className = 'class-option__avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = item.name.trim().charAt(0).toLocaleUpperCase('ru');
    const text = document.createElement('span');
    text.className = 'class-option__text';
    const name = document.createElement('span');
    name.className = 'class-option__name';
    name.textContent = item.name;
    text.append(name);
    // Classes created before levels and ages existed show only the name until the teacher fills them in.
    if (item.level && item.age) {
      const profile = document.createElement('span');
      profile.className = 'class-option__profile';
      profile.textContent = `${item.level} · ${item.age_label}`;
      text.append(profile);
    }
    option.append(avatar, text);
    if (item.isGroup) {
      const badge = document.createElement('span');
      badge.className = 'class-option__badge';
      badge.textContent = 'Группа';
      option.append(badge);
    }
    return option;
  }

  function renderClassList() {
    const query = classSearch.value.trim().toLocaleLowerCase('ru');
    const matching = classes.filter(item => item.name.toLocaleLowerCase('ru').includes(query));
    classList.replaceChildren(...matching.map(createClassOption));
    if (!matching.length) {
      const empty = document.createElement('p');
      empty.className = 'class-list__empty';
      empty.textContent = 'Такого класса нет. Создайте новый на соседней вкладке.';
      classList.append(empty);
    }
  }

  function selectClass(classId, shouldFocus = false) {
    selectedClassId = classId;
    classError.textContent = '';
    classList.querySelectorAll('.class-option').forEach(option => {
      const isSelected = option.dataset.classId === classId;
      option.setAttribute('aria-checked', String(isSelected));
      if (isSelected && shouldFocus) option.focus();
    });
  }

  // Existing classes are offered first; a teacher without classes only sees the new-class form.
  async function loadClasses() {
    const request = ++classRequest;
    classesLoaded = false;
    classModeTabs.hidden = true;
    classListRetry.hidden = true;
    classListStatus.textContent = 'Загружаем классы…';
    classNextButton.disabled = true;
    setClassMode(classMode);
    try {
      const response = await fetch('/api/classes', { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error();
      const content = await response.json();
      if (request !== classRequest) return;
      classes = content.classes;
    } catch {
      if (request !== classRequest) return;
      classListStatus.textContent = 'Не удалось загрузить классы.';
      classListRetry.hidden = false;
      if (classStep === 1) classListRetry.focus();
      return;
    }
    classesLoaded = true;
    classListStatus.textContent = '';
    classNextButton.disabled = false;
    classModeTabs.hidden = !classes.length;
    classSearch.value = '';
    classSearch.closest('.class-search').hidden = classes.length <= 5;
    if (!selectedClass()) selectedClassId = null;
    renderClassList();
    setClassMode(classes.length ? classMode : 'new');
    if (classStep === 1) focusClassStep();
  }

  function showPaywall() {
    classError.textContent = '';
    classProgress.hidden = true;
    classDialog.querySelectorAll('[data-class-step]').forEach(step => {
      step.hidden = true;
      step.classList.remove('class-step--active');
    });
    classDialog.classList.add('class-dialog--paywall');
    classPaywall.hidden = false;
    classModal.setAttribute('aria-labelledby', 'class-paywall-title');
    classModal.setAttribute('aria-describedby', 'class-paywall-description');
    window.requestAnimationFrame(() => classPaywallCta.focus());
  }

  // `time` prefills the datetime-local field (the next full hour by default) and `classId` preselects a class, skipping the first step.
  // `lessonId` preselects a library lesson and `teacherLessonId` one of the teacher's own; it is shown first in its view.
  // `onCreated` receives the session right after it is saved.
  function openClassModal({ time = '', classId = null, lessonId = null, teacherLessonId = null, onCreated: createdCallback = null } = {}) {
    if (savingClass) return;
    onCreated = createdCallback;
    classModal.showModal();
    document.body.classList.add('modal-open');
    if (classModal.dataset.schedulingLocked === 'true') {
      showPaywall();
      return;
    }
    createdSession = null;
    selectedLessonId = lessonId ?? teacherLessonId;
    preferredLessonId = selectedLessonId;
    // The window opens where the chosen lesson is, whatever view was used last.
    lessonView = savedLessonView();
    if (teacherLessonId) lessonView = 'own';
    else if (lessonId && lessonView === 'own') lessonView = 'picks';
    selectedClassId = classId;
    classMode = 'existing';
    requestKey = null;
    requestPayload = null;
    classError.textContent = '';
    classNameInput.value = classNameInput.defaultValue;
    classGroupInput.checked = false;
    profileChoices.forEach(group => Chips.pick(group, null));
    classTimeInput.value = time || Calendar.toLocalInputValue(Calendar.nextFullHour());
    lessonSearch.value = '';
    showAllLessons = false;
    setClassStep(classId ? 2 : 1);
    classesLoading = loadClasses();
    if (classId) loadRecommendations().then(focusLessonSearch);
  }

  function setClassStep(stepNumber) {
    classStep = stepNumber;
    classDialog.classList.remove('class-dialog--paywall');
    classProgress.hidden = false;
    classPaywall.hidden = true;
    classDialog.querySelectorAll('[data-class-step]').forEach(step => {
      const isActive = Number(step.dataset.classStep) === stepNumber;
      step.hidden = !isActive;
      step.classList.toggle('class-step--active', isActive);
    });
    classDialog.scrollTop = 0; // On a phone the whole window scrolls, and a long list of lessons leaves it far down.
    classProgress.querySelectorAll('.class-progress__step').forEach((step, index) => {
      const isActive = index + 1 === stepNumber;
      step.classList.toggle('class-progress__step--active', isActive);
      if (isActive) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
    classProgress.setAttribute('aria-label', `Шаг ${stepNumber} из 3`);
    const stepTitles = {
      1: 'class-dialog-title',
      2: 'lesson-picker-title',
      3: 'class-completion-title',
    };
    classModal.setAttribute('aria-labelledby', stepTitles[stepNumber]);
    if (stepNumber === 1) classModal.setAttribute('aria-describedby', 'class-dialog-description');
    else classModal.removeAttribute('aria-describedby');
  }

  function closeClassModal() {
    if (!savingClass) classModal.close();
  }

  // Fallback when the Clipboard API is missing or refuses. The textarea goes inside the open dialog:
  // everything outside it is inert, so it could not be selected there.
  function copyWithTextarea(text) {
    const temporaryInput = document.createElement('textarea');
    temporaryInput.value = text;
    temporaryInput.style.position = 'fixed';
    temporaryInput.style.opacity = '0';
    classModal.append(temporaryInput);
    temporaryInput.select();
    const copied = document.execCommand('copy');
    temporaryInput.remove();
    copyClassLinkButton.focus();
    return copied;
  }

  async function copyClassInviteLink() {
    const link = completionLink.textContent.trim();
    let copied;
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
    } catch {
      copied = copyWithTextarea(link);
    }
    const label = copyClassLinkButton.querySelector('span');
    label.textContent = copied ? 'Ссылка скопирована' : 'Не удалось скопировать';
    window.setTimeout(() => {
      label.textContent = 'Скопировать ссылку';
    }, 2200);
  }

  // A lesson to choose: a card in the picks, a pill in the program.
  function createLessonOption(lesson) {
    const option = document.createElement('button');
    option.type = 'button';
    option.dataset.lessonId = lesson.id;
    option.setAttribute('role', 'radio');
    option.setAttribute('aria-checked', String(lesson.id === selectedLessonId));
    return option;
  }

  function createLessonCard(lesson) {
    const mark = marks.get(lesson.id);
    const markText = mark && window.ClassPlan.markText(mark);
    const card = createLessonOption(lesson);
    card.className = 'recommendation-card';
    card.setAttribute('aria-label', [lesson.title, `уровень ${lesson.level}`, markText].filter(Boolean).join(', '));

    const cover = document.createElement('span');
    cover.className = 'recommendation-card__cover';
    const image = document.createElement('img');
    image.src = lesson.cover;
    image.alt = '';
    image.width = 480;
    image.height = 270;
    image.loading = 'lazy';
    image.decoding = 'async';
    const level = document.createElement('span');
    level.className = 'recommendation-card__level';
    level.textContent = lesson.level;
    const check = document.createElement('span');
    check.className = 'recommendation-card__check';
    check.setAttribute('aria-hidden', 'true');
    check.textContent = '✓';
    cover.append(image, level, check);
    if (mark) {
      const label = document.createElement('span');
      label.className = `plan-mark plan-mark--${mark.state} plan-mark--cover`;
      label.textContent = markText;
      cover.append(label);
    }

    const body = document.createElement('span');
    body.className = 'recommendation-card__body';
    const title = document.createElement('h3');
    title.textContent = lesson.title;
    body.append(title);
    const program = [lesson.grammar_title, lesson.age_label].filter(Boolean).join(' · ');
    if (program) {
      const subtitle = document.createElement('span');
      subtitle.className = 'recommendation-card__subtitle';
      subtitle.textContent = program;
      body.append(subtitle);
    }
    if (lesson.description) {
      const description = document.createElement('span');
      description.className = 'recommendation-card__description';
      description.textContent = lesson.description;
      body.append(description);
    }
    if (lesson.popular) {
      const popular = document.createElement('span');
      popular.className = 'recommendation-card__popular';
      popular.textContent = '☆ Популярное';
      body.append(popular);
    }
    card.append(cover, body);
    return card;
  }

  // The choice belongs to the window, not to the shown cards: a search or another view may hide the chosen lesson.
  const chosenLesson = () => [...allRecommendations, ...ownLessons].find(lesson => lesson.id === selectedLessonId);
  const isOwn = lesson => ownLessons.includes(lesson);

  function showChosenLesson() {
    const lesson = chosenLesson();
    chosenLessonBox.hidden = loadingRecommendations;
    chosenLessonTitle.textContent = lesson?.title ?? 'Пока не выбран';
    chosenLessonTitle.classList.toggle('lesson-picker__chosen-title--empty', !lesson);
    chosenLessonLink.hidden = !lesson;
    if (lesson) chosenLessonLink.href = `/${isOwn(lesson) ? 'my-lessons' : 'library'}/${encodeURIComponent(lesson.id)}`;
    attachLessonButton.disabled = savingClass || loadingRecommendations || !lesson;
  }

  const lessonOptions = () => [...lessonPickerList.querySelectorAll('[data-lesson-id]')];

  function selectLesson(lessonId, shouldFocus = false) {
    selectedLessonId = lessonId;
    lessonOptions().forEach(option => {
      const isSelected = option.dataset.lessonId === lessonId;
      option.setAttribute('aria-checked', String(isSelected));
      if (isSelected && shouldFocus) option.focus();
    });
    showChosenLesson();
  }

  function matchesSearch(lesson, query) {
    return `${lesson.title} ${lesson.description} ${lesson.level} ${lesson.grammar_title ?? ''} ${lesson.topic ?? ''} ${lesson.season_label ?? ''}`.toLocaleLowerCase('ru').includes(query);
  }

  function renderPicks(lessons, query) {
    const shown = showAllLessons || query ? lessons : lessons.slice(0, 4);
    recommendationTrack.replaceChildren(...shown.map(createLessonCard));
    allLessonsButton.hidden = shown.length === lessons.length;
  }

  // The open level, or every level with a match while searching.
  function renderProgram(lessons, query) {
    const levels = query ? [...new Set(grammar.map(point => point.level))] : [programLevel];
    programList.replaceChildren(...levels.flatMap(level => {
      const rows = ProgramView.rows({ lessons, grammar, level }).filter(row => row.lessons.length);
      if (!rows.length) return [];
      const list = document.createElement('ul');
      list.className = 'program';
      list.append(...rows.map(row => ProgramView.renderRow(row, { plan, matches: () => true, createPill: createLessonOption })));
      if (!query) return [list];
      const heading = document.createElement('h3');
      heading.className = 'lesson-picker__level';
      heading.textContent = level;
      return [heading, list];
    }));
  }

  function emptyText(query) {
    if (lessonView === 'own' && ownLessonsFailed) return 'Не удалось загрузить ваши уроки. Попробуйте ещё раз.';
    if (lessonView === 'own' && !ownLessons.length) return 'Своих уроков пока нет. Откройте урок в библиотеке и нажмите «В мои материалы».';
    if (lessonView !== 'own' && !allRecommendations.length) return 'Пока нет опубликованных уроков, доступных для назначения.';
    return query ? 'По вашему запросу уроков не найдено.' : `На уровне ${programLevel} пока нет уроков.`;
  }

  // Draws the lessons in the open view. Only that view holds lessons, the other one is empty and hidden.
  function renderLessons() {
    const isProgram = lessonView === 'program';
    lessonViewSwitch.querySelectorAll('[data-view]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.view === lessonView));
    });
    recommendationTrack.hidden = isProgram;
    programList.hidden = !isProgram;
    recommendationTrack.replaceChildren();
    programList.replaceChildren();
    allLessonsButton.hidden = true;
    const query = lessonSearch.value.trim().toLocaleLowerCase('ru');
    programLevelChoice.hidden = !isProgram || Boolean(query) || !allRecommendations.length;
    showChosenLesson();
    if (!plan) return; // The status says that the lessons are loading or failed to load.
    showPickerHint();
    const matching = lessons => lessons.filter(lesson => matchesSearch(lesson, query));
    if (isProgram) renderProgram(matching(allRecommendations), query);
    else if (lessonView === 'own') recommendationTrack.replaceChildren(...matching(ownLessons).map(createLessonCard));
    else renderPicks(matching(allRecommendations), query);
    recommendationStatus.textContent = lessonOptions().length ? '' : emptyText(query);
    retryLessonsButton.hidden = !(lessonView === 'own' && ownLessonsFailed);
    lessonPickerList.scrollTop = 0;
  }

  // Scrolls to the place to start from: the chosen lesson, or the next row of the program.
  function revealProgramStart() {
    const start = programList.querySelector('[aria-checked="true"]') ?? programList.querySelector('.program-row--next');
    start?.scrollIntoView({ block: 'nearest' });
  }

  // On a phone and in a low window the lessons scroll together with the whole window.
  const listScrollsAlone = () => getComputedStyle(lessonPickerList).overflowY === 'auto';

  // The program opens on the level of the chosen lesson. Without one it keeps the open level, at first the class level;
  // a class without a level gets the first level with lessons.
  function openLessonView() {
    const lesson = chosenLesson();
    const levelOf = item => ProgramView.levelOf(item, grammar);
    if (lesson) programLevel = levelOf(lesson);
    programLevel ??= plan?.profile?.level ?? allRecommendations.map(levelOf).sort()[0] ?? null;
    Chips.pick(programLevelChoice, programLevel);
    renderLessons();
  }

  function setLessonView(view) {
    if (view === lessonView) return;
    lessonView = view;
    try {
      window.localStorage.setItem(LESSON_VIEW_STORAGE_KEY, view);
    } catch {
      // The choice still works until the page is reloaded.
    }
    openLessonView();
    revealProgramStart();
  }

  async function fetchJson(url) {
    const response = await fetch(url, { cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error();
    return response.json();
  }

  function loadProgram() {
    programRequest ??= fetchJson('/assets/lesson-program.json').catch(error => { programRequest = null; throw error; });
    return programRequest;
  }

  // The class the lessons are picked for: a new class has its level and age, an existing one also its sessions.
  // Classes created before levels and ages existed have neither.
  async function loadPlannedClass() {
    if (classMode === 'new') {
      const level = Chips.value(levelChoice), age = Chips.value(ageChoice);
      const ageLabel = ageChoice.querySelector('[aria-checked="true"]').textContent;
      return { profile: { level, age }, label: `${level} · ${ageLabel}`, history: [] };
    }
    await classesLoading;
    const { sessions } = await fetchJson(`/api/classes/${selectedClassId}/sessions`);
    const item = selectedClass();
    const known = Boolean(item?.level && item?.age);
    return { profile: known ? { level: item.level, age: item.age } : null, label: known ? `${item.level} · ${item.age_label}` : null, history: sessions };
  }

  // Says what the order is based on, or asks for the level and age of a class that has none.
  function showPickerHint() {
    if (lessonView === 'own') {
      lessonPickerHint.textContent = 'Ваши уроки. В занятие попадёт урок в том виде, в каком он сейчас.';
      return;
    }
    if (plannedClass.label) {
      lessonPickerHint.textContent = `Подобрали по программе для ${plannedClass.label}.`;
      return;
    }
    const link = document.createElement('a');
    link.href = '/classes';
    link.textContent = 'Укажите их';
    lessonPickerHint.replaceChildren('У класса не указаны уровень и возраст. ', link, ', и уроки подберутся по программе.');
  }

  function clearLessons() {
    allRecommendations = [];
    ownLessons = [];
    ownLessonsFailed = false;
    plan = null;
  }

  // Without the teacher's own lessons the library ones can still be planned.
  const loadOwnLessons = () => fetchJson('/api/teacher-lessons').then(({ lessons }) => lessons, () => null);

  async function loadRecommendations() {
    const request = ++recommendationRequest;
    loadingRecommendations = true;
    clearLessons();
    programLevel = null;
    lessonPickerHint.textContent = defaultPickerHint;
    retryLessonsButton.hidden = true;
    recommendationStatus.textContent = 'Загружаем рекомендации…';
    renderLessons();
    try {
      const [library, own, program, loadedClass] = await Promise.all([fetchJson('/api/library'), loadOwnLessons(), loadProgram(), loadPlannedClass()]);
      if (request !== recommendationRequest) return;
      loadingRecommendations = false;
      grammar = program.grammar;
      plannedClass = loadedClass;
      plan = window.ClassPlan.rank({
        lessons: library.lessons.filter(lesson => lesson.is_published), grammar, profile: plannedClass.profile, history: plannedClass.history,
      });
      marks = new Map([...plan.marks, ...window.ClassPlan.takenLessons(plannedClass.history, 'teacher_lesson_id')]);
      // The lesson the window was opened with goes first, so it stays among the visible ones.
      const preferredFirst = (a, b) => (b.id === preferredLessonId) - (a.id === preferredLessonId);
      allRecommendations = plan.items.map(item => item.lesson).sort(preferredFirst);
      ownLessonsFailed = !own;
      ownLessons = (own ?? []).sort(preferredFirst);
      openLessonView();
      // Where the whole window scrolls it opens at its top, with the date and the levels in view.
      if (listScrollsAlone()) revealProgramStart();
    } catch {
      if (request !== recommendationRequest) return;
      loadingRecommendations = false;
      clearLessons();
      renderLessons();
      recommendationStatus.textContent = 'Не удалось загрузить уроки. Попробуйте ещё раз.';
      retryLessonsButton.hidden = false;
    }
  }

  function setSaving(value) {
    savingClass = value;
    classDialog.setAttribute('aria-busy', String(value));
    classDialog.querySelectorAll('button, input').forEach(element => { element.disabled = value; });
    attachLessonButton.disabled = value || !chosenLesson();
    attachLessonButton.querySelector('span').textContent = value ? '…' : '→';
  }

  async function saveClass() {
    if (savingClass) return;
    const lesson = chosenLesson();
    if (!lesson) return;
    classError.textContent = '';
    if (!classTimeInput.checkValidity()) { classTimeInput.reportValidity(); return; }
    const time = new Date(classTimeInput.value);
    if (!(time.getTime() > Date.now())) {
      classError.textContent = 'Выберите время в будущем.';
      classTimeInput.focus();
      return;
    }
    const scheduledAt = time.toISOString();
    const target = classMode === 'new'
      ? { className: classNameInput.value.trim(), ...(classGroupInput.checked ? { isGroup: true } : {}), level: Chips.value(levelChoice), age: Chips.value(ageChoice) }
      : { classId: selectedClassId };
    const choice = isOwn(lesson) ? { teacherLessonId: lesson.id } : { lessonId: lesson.id, expectedRevision: lesson.revision };
    const input = { ...target, ...choice, scheduledAt, timeZone: classTimeZone };
    const payload = JSON.stringify(input);
    if (payload !== requestPayload) { requestKey = crypto.randomUUID(); requestPayload = payload; }
    setSaving(true);
    try {
      const response = await fetch('/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...input, requestKey }) });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 402) {
          classModal.dataset.schedulingLocked = 'true';
          showPaywall();
          return;
        }
        if (response.status === 409) {
          selectedLessonId = null;
          await loadRecommendations();
        }
        throw new Error(result.error || 'Не удалось запланировать занятие.');
      }
      createdSession = result.session;
      const isNewClass = 'className' in target;
      completionHeading.textContent = isNewClass ? 'Готово! Класс создан и занятие запланировано.' : 'Готово! Занятие запланировано.';
      completionHintNew.hidden = !isNewClass || Boolean(target.isGroup);
      completionHintGroup.hidden = !target.isGroup;
      completionHintExisting.hidden = isNewClass;
      completionLink.textContent = new URL(createdSession.classInvitePath, window.location.origin).href;
      completionLesson.textContent = createdSession.title;
      document.getElementById('class-completion-time').textContent = new Intl.DateTimeFormat('ru', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(createdSession.scheduled_at));
      setClassStep(3);
      onCreated?.(createdSession);
      window.requestAnimationFrame(() => copyClassLinkButton.focus());
    } catch (error) {
      classError.textContent = error.message || 'Не удалось запланировать занятие. Попробуйте ещё раз.';
      classError.scrollIntoView({ block: 'nearest' });
    } finally { setSaving(false); }
  }

  // Escape and the Android back button cancel the dialog; the browser itself returns focus to where it was opened from.
  classModal.addEventListener('cancel', event => { if (savingClass) event.preventDefault(); });
  classModal.addEventListener('close', () => document.body.classList.remove('modal-open'));
  classModal.querySelectorAll('[data-close-class-modal]').forEach(button => {
    button.addEventListener('click', closeClassModal);
  });
  classNameInput.addEventListener('input', () => { classError.textContent = ''; });
  profileChoices.forEach(group => Chips.bind(group, () => { classError.textContent = ''; }));
  classSearch.addEventListener('input', renderClassList);
  classListRetry.addEventListener('click', () => { classesLoading = loadClasses(); });
  classModeTabs.addEventListener('click', event => {
    const tab = event.target.closest('[data-mode]');
    if (tab) setClassMode(tab.dataset.mode);
  });
  classModeTabs.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const next = classModeTabs.querySelector(`[data-mode="${classMode === 'new' ? 'existing' : 'new'}"]`);
    setClassMode(next.dataset.mode);
    next.focus();
  });
  classList.addEventListener('click', event => {
    const option = event.target.closest('.class-option');
    if (option) selectClass(option.dataset.classId);
  });
  classList.addEventListener('keydown', event => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const options = [...classList.querySelectorAll('.class-option')];
    if (!options.length) return;
    const currentIndex = options.findIndex(option => option.dataset.classId === selectedClassId);
    const nextIndex = (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
    event.preventDefault();
    selectClass(options[nextIndex].dataset.classId, true);
  });
  classNextButton.addEventListener('click', () => {
    if (!classesLoaded) return;
    classError.textContent = '';
    if (classMode === 'new' && !classNameInput.value.trim()) {
      classError.textContent = 'Введите название класса.';
      classNameInput.focus();
      return;
    }
    if (classMode === 'new' && !checkProfile()) return;
    if (classMode === 'existing' && !selectedClass()) {
      classError.textContent = 'Выберите класс.';
      focusClassStep();
      return;
    }
    setClassStep(2);
    loadRecommendations().then(focusLessonSearch);
  });
  classBackButton.addEventListener('click', () => {
    setClassStep(1);
    focusClassStep();
  });
  attachLessonButton.addEventListener('click', saveClass);
  lessonViewSwitch.addEventListener('click', event => {
    const button = event.target.closest('[data-view]');
    if (button) setLessonView(button.dataset.view);
  });
  Chips.bind(programLevelChoice, () => {
    programLevel = Chips.value(programLevelChoice);
    renderLessons();
    revealProgramStart();
  });
  lessonSearch.addEventListener('input', renderLessons);
  allLessonsButton.addEventListener('click', () => { showAllLessons = true; renderLessons(); lessonSearch.focus(); });
  retryLessonsButton.addEventListener('click', loadRecommendations);
  launchButton.addEventListener('click', () => { if (createdSession) window.location.href = createdSession.path; });
  copyClassLinkButton.addEventListener('click', copyClassInviteLink);
  completionDoneButton.addEventListener('click', closeClassModal);
  lessonPickerList.addEventListener('click', event => {
    const option = event.target.closest('[data-lesson-id]');
    if (option) selectLesson(option.dataset.lessonId);
  });
  lessonPickerList.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const focused = event.target.closest('[data-lesson-id]');
    if (!focused) return;
    // The lessons behind «Ещё N» are skipped until the teacher opens them.
    const options = lessonOptions().filter(option => !option.hidden);
    const direction = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    event.preventDefault();
    selectLesson(options[(options.indexOf(focused) + direction + options.length) % options.length].dataset.lessonId, true);
  });

  window.ClassModal = Object.freeze({ open: openClassModal });
})();
