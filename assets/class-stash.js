/* The teacher's page of one class's «Копилка»: /classes/:id/stash. */
(() => {
  'use strict';
  const container = document.getElementById('class-stash');
  const stash = window.Stash.create({ classId: container.dataset.classId, role: 'teacher', container, notify: window.AppShell.showToast });
  stash.refresh();
  // The teacher comes back from a lesson that is open in another tab.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) stash.refresh(); });
})();
