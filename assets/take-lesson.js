(() => {
  'use strict';
  // The button of a library lesson that copies it to «Мои материалы» or opens the copy the teacher already has.
  const API = '/api/teacher-lessons';
  const FAILED = 'Не удалось добавить урок в ваши материалы.';
  // Library lesson id → id of the teacher's copy.
  const taken = new Map();

  // Without the list the button still works: the server returns the copy the teacher has.
  async function load() {
    try {
      const response = await fetch(API, { cache: 'no-store' });
      if (!response.ok) return;
      const { lessons } = await response.json();
      taken.clear();
      // The list starts with the lesson changed last; that copy is the one to open.
      for (const lesson of lessons) if (!taken.has(lesson.source_lesson_id)) taken.set(lesson.source_lesson_id, lesson.id);
    } catch { /* see above */ }
  }

  async function take(libraryLessonId) {
    const response = await fetch(API, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ libraryLessonId }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || FAILED);
    taken.set(libraryLessonId, payload.lesson.id);
  }

  // label is the node that holds the words: the button itself or its text beside an icon.
  function bind(button, libraryLessonId, { label = button, notify }) {
    const paint = () => {
      label.textContent = taken.has(libraryLessonId) ? 'Открыть в моих материалах' : 'В мои материалы';
      // The words beside an icon may be hidden for lack of room; the tooltip keeps them.
      if (label !== button) button.title = label.textContent;
    };
    button.addEventListener('click', async () => {
      if (taken.has(libraryLessonId)) { window.location.href = `/my-lessons/${encodeURIComponent(taken.get(libraryLessonId))}`; return; }
      button.disabled = true;
      try {
        await take(libraryLessonId);
        notify('Урок добавлен в «Мои материалы». Теперь его можно менять под себя.');
      } catch (error) {
        // A fetch that never reached the server fails with a TypeError and a technical message.
        notify(error instanceof TypeError ? FAILED : error.message);
      } finally {
        button.disabled = false;
        paint();
      }
    });
    paint();
  }

  window.TakeLesson = { bind, load };
})();
