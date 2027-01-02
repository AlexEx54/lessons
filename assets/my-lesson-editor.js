(() => {
  'use strict';
  // The editor of a teacher's own lesson (lib/teacher-lesson-routes.js).
  const match = window.location.pathname.match(/^\/my-lessons\/([^/]+)\/edit\/?$/);
  if (!match) return;

  const byId = id => document.getElementById(id);
  const day = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });

  // A planned session keeps the lesson as it was when it was planned.
  function showPlannedNote(nextSessionAt) {
    byId('planned-note').hidden = !nextSessionAt;
    byId('planned-note').textContent = nextSessionAt
      ? `Ближайшее занятие с этим уроком — ${day.format(new Date(nextSessionAt))}. На уже запланированных занятиях урок останется прежним, правки попадут в новые.`
      : '';
  }

  window.LessonEditor.open({
    api: `/api/teacher-lessons/${match[1]}`,
    read: payload => payload.lesson,
    // The video of a library lesson stays; only its questions change.
    acceptsVideo: false,
    onLoad(lesson) {
      const preview = byId('preview-lesson');
      preview.href = `/my-lessons/${encodeURIComponent(lesson.id)}`;
      preview.hidden = false;
      showPlannedNote(lesson.next_session_at);
    },
  });

  byId('teacher-screen').hidden = true;
  const exit = document.querySelector('.end-lesson');
  exit.href = '/my-lessons';
  exit.querySelector('span').textContent = 'В мои материалы';
  const errorLink = document.querySelector('#lesson-error a');
  errorLink.href = '/my-lessons';
  errorLink.textContent = 'В мои материалы';
})();
