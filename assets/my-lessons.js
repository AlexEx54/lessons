(() => {
  'use strict';
  const API = '/api/teacher-lessons';
  const byId = id => document.getElementById(id);
  const status = byId('my-lessons-status');
  const retry = byId('my-lessons-retry');
  const empty = byId('my-lessons-empty');
  const grid = byId('my-lessons-grid');
  const searchField = byId('my-lessons-search-field');
  const tools = document.querySelector('.my-lessons-heading__tools'), heading = tools.parentElement;
  const search = byId('my-lessons-search');
  const renameDialog = byId('my-lessons-rename-dialog');
  const renameInput = byId('my-lessons-rename-input');
  const renameError = byId('my-lessons-rename-error');
  const deleteDialog = byId('my-lessons-delete-dialog');
  const deleteError = byId('my-lessons-delete-error');
  const deleteConfirm = byId('my-lessons-delete-confirm');
  const menu = window.LessonCard.createMenu();
  const notify = message => window.AppShell.showToast(message);
  const day = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });
  const dayOfYear = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' });
  let lessons = [];
  let selected = null;

  const pageOf = lesson => `/my-lessons/${encodeURIComponent(lesson.id)}`;
  // The year is shown only when it is not the current one.
  function formatDay(value) {
    const date = new Date(value);
    return (date.getFullYear() === new Date().getFullYear() ? day : dayOfYear).format(date);
  }

  // Every failure ends as an Error with words for the teacher.
  async function request(address, { method = 'GET', body, failure }) {
    let response;
    try {
      response = await fetch(`${API}${address}`, {
        method, cache: 'no-store',
        ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
    } catch { throw new Error(failure); }
    if (response.status === 401) window.location.href = '/login?next=/my-lessons';
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || failure);
    return payload;
  }

  function lessonCard(lesson) {
    const open = address => () => { window.location.href = address; };
    const card = window.LessonCard.create(lesson, {
      mark: lesson.next_session_at && { state: 'planned', text: `Занятие ${formatDay(lesson.next_session_at)}` },
      note: `Изменён ${formatDay(lesson.updated_at)}`,
      actions: [
        { label: 'Редактировать', onSelect: open(`${pageOf(lesson)}/edit`) },
        { label: 'Запланировать', look: 'primary', onSelect: () => window.ClassModal.open({ teacherLessonId: lesson.id, onCreated: load }) },
        { label: 'Предпросмотр', look: 'quiet', onSelect: open(pageOf(lesson)) },
      ],
    });
    menu.addButton(card.querySelector('.lesson-cover'), () => [
      { label: 'Переименовать', onSelect: () => openRename(lesson) },
      { label: 'Сделать копию', onSelect: () => duplicate(lesson) },
      'separator',
      { label: 'Удалить', danger: true, onSelect: () => openDelete(lesson) },
    ]);
    return card;
  }

  // «е» and «ё» are one letter for the search: «Ёлка» is found by «елка».
  const searchKey = text => text.toLocaleLowerCase('ru').replaceAll('ё', 'е');
  const searchText = lesson => searchKey([lesson.title, lesson.description, lesson.grammar_title, lesson.topic, lesson.level, lesson.age_label].filter(Boolean).join(' '));

  function render() {
    const query = search.value.trim();
    const found = lessons.filter(lesson => searchText(lesson).includes(searchKey(query)));
    empty.hidden = lessons.length > 0;
    searchField.hidden = !lessons.length;
    const actions = empty.hidden ? heading : empty.querySelector('.page-empty');
    if (tools.parentElement !== actions) actions.append(tools);
    grid.hidden = !found.length;
    grid.replaceChildren(...found.map(lessonCard));
    status.textContent = lessons.length && !found.length ? `Уроков по запросу «${query}» не нашлось.` : '';
  }

  async function load() {
    retry.hidden = true;
    status.textContent = 'Загружаем материалы…';
    try {
      ({ lessons } = await request('', { failure: 'Не удалось загрузить материалы.' }));
      render();
    } catch (error) {
      status.textContent = error.message;
      retry.hidden = false;
    }
  }

  // The lesson changed last goes first, as in the list of the server.
  function replaceLesson(lesson) {
    lessons = [lesson, ...lessons.filter(item => item.id !== lesson.id)];
    render();
  }

  async function duplicate(lesson) {
    try {
      const { lesson: copy } = await request('', { method: 'POST', body: { copyOf: lesson.id }, failure: 'Не удалось сделать копию.' });
      // A copy the search would hide looks like nothing has happened.
      search.value = '';
      replaceLesson(copy);
      notify(`Создан урок «${copy.title}».`);
    } catch (error) { notify(error.message); }
  }

  // Runs the action of a dialog: closes it on success, shows the reason and stays open on failure.
  async function submit(dialog, errorNode, action) {
    const controls = [...dialog.querySelectorAll('button, input')];
    errorNode.textContent = '';
    controls.forEach(control => { control.disabled = true; });
    try {
      await action();
      dialog.close();
    } catch (error) {
      errorNode.textContent = error.message;
    } finally {
      controls.forEach(control => { control.disabled = false; });
    }
  }

  function openRename(lesson) {
    selected = lesson;
    renameInput.value = lesson.title;
    renameError.textContent = '';
    renameDialog.showModal();
    renameInput.select();
  }

  function openDelete(lesson) {
    selected = lesson;
    byId('my-lessons-delete-title').textContent = `Удалить урок «${lesson.title}»?`;
    deleteError.textContent = '';
    deleteDialog.showModal();
    deleteDialog.querySelector('[data-close]').focus();
  }

  renameDialog.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    const title = renameInput.value.trim();
    if (!title) { renameError.textContent = 'Введите название урока.'; renameInput.focus(); return; }
    submit(renameDialog, renameError, async () => {
      replaceLesson((await request(`/${selected.id}`, { method: 'PATCH', body: { title }, failure: 'Не удалось переименовать урок.' })).lesson);
      notify('Урок переименован.');
    });
  });
  renameInput.addEventListener('input', () => { renameError.textContent = ''; });

  deleteConfirm.addEventListener('click', () => submit(deleteDialog, deleteError, async () => {
    await request(`/${selected.id}`, { method: 'DELETE', failure: 'Не удалось удалить урок.' });
    lessons = lessons.filter(item => item.id !== selected.id);
    render();
    notify(`Урок «${selected.title}» удалён.`);
  }));

  for (const dialog of [renameDialog, deleteDialog]) {
    const close = dialog.querySelector('[data-close]');
    close.addEventListener('click', () => dialog.close());
    // A running request keeps its dialog open.
    dialog.addEventListener('cancel', event => { if (close.disabled) event.preventDefault(); });
  }
  search.addEventListener('input', render);
  retry.addEventListener('click', load);
  load();
})();
