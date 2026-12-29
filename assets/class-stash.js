/* The teacher's page of one class's «Копилка»: /classes/:id/stash. */
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const status = byId('class-stash-status');
  const [, classId] = window.location.pathname.match(/^\/classes\/([a-f0-9-]{36})\/stash/);

  async function findClass() {
    const response = await fetch('/api/classes', { cache: 'no-store' });
    if (!response.ok) throw new Error('Не удалось загрузить копилку. Обновите страницу.');
    const { classes } = await response.json();
    return classes.find(({ id }) => id === classId) ?? Promise.reject(new Error('Такого класса нет.'));
  }

  async function open() {
    let shown;
    try { shown = await findClass(); } catch (error) { status.textContent = error.message; return; }
    status.textContent = '';
    document.title = `Копилка: ${shown.name} — EasyClass`;
    byId('class-stash-class').textContent = [shown.name, shown.level, shown.age_label].filter(Boolean).join(' · ');
    const stash = window.Stash.create({ classId, role: 'teacher', container: byId('class-stash-words'), notify: window.AppShell.showToast });
    stash.refresh();
    // The teacher comes back from a lesson that is open in another tab.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) stash.refresh(); });
  }

  open();
})();
