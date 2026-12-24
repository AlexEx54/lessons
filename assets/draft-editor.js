(() => {
  'use strict';
  // The editor of a draft: the common editor with the generation of pictures and the publication.
  const match = window.location.pathname.match(/^\/lesson-drafts\/([^/]+)\/edit\/?$/);
  if (!match) return;

  const draftId = decodeURIComponent(match[1]);
  const api = `/api/lesson-drafts/${encodeURIComponent(draftId)}`;
  const byId = id => document.getElementById(id);
  const { showToast } = window.LessonEditor;
  const imageBanner = byId('image-generation-banner');
  const imageGenerationStop = byId('image-generation-stop');
  const imageGenerationStart = byId('image-generation-start');
  const publish = byId('publish-lesson');
  let imageGeneration = null;
  let pollTimer = null;

  function syncImageGenerationBannerHeight() {
    const height = imageBanner.hidden ? 0 : imageBanner.getBoundingClientRect().height;
    document.documentElement.style.setProperty('--image-generation-banner-height', `${height}px`);
  }

  function updateImageGenerationBanner() {
    const generation = imageGeneration;
    imageBanner.hidden = !generation;
    if (!generation) {
      syncImageGenerationBannerHeight();
      return;
    }
    const labels = {
      pending: 'Изображения ожидают запуска',
      running: `Готовим изображения: ${generation.completed} из ${generation.total}`,
      completed: generation.total > 0 ? 'Все изображения готовы' : 'В уроке нет изображений для генерации',
      stopped: `Генерация остановлена: ${generation.completed} из ${generation.total}`,
      unavailable: 'Draw Things сейчас недоступен',
      failed: 'Не удалось завершить генерацию изображений',
    };
    byId('image-generation-title').textContent = labels[generation.status] || 'Генерация изображений';
    byId('image-generation-message').textContent = generation.errorMessage
      || (['pending', 'running'].includes(generation.status)
        ? 'Черновик можно просматривать и редактировать во время генерации.'
        : '');
    const progress = byId('image-generation-progress');
    progress.hidden = generation.total <= 0;
    byId('image-generation-progress-value').style.width = generation.total > 0
      ? `${Math.min(100, (generation.completed / generation.total) * 100)}%`
      : '0%';
    imageGenerationStop.hidden = !['pending', 'running'].includes(generation.status);
    imageGenerationStart.hidden = !['stopped', 'unavailable', 'failed'].includes(generation.status);
    syncImageGenerationBannerHeight();
  }

  // Puts the pictures drawn since the last look into the lesson; says whether there were any.
  function mergeGeneratedImages(target, fresh) {
    if (!target || !fresh || typeof target !== 'object' || typeof fresh !== 'object'
      || Array.isArray(target) !== Array.isArray(fresh)) return false;
    let changed = false;
    if (typeof target.imagePrompt === 'string'
      && target.imagePrompt.trim() === String(fresh.imagePrompt || '').trim()
      && typeof fresh.imageSrc === 'string' && fresh.imageSrc.trim()
      && target.imageSrc !== fresh.imageSrc) {
      target.imageSrc = fresh.imageSrc;
      changed = true;
    }
    for (const key of Object.keys(target)) {
      if (mergeGeneratedImages(target[key], fresh[key])) changed = true;
    }
    return changed;
  }

  function scheduleImageGenerationPoll() {
    window.clearTimeout(pollTimer);
    pollTimer = null;
    if (['pending', 'running'].includes(imageGeneration?.status)) {
      pollTimer = window.setTimeout(refreshImageGeneration, 2000);
    }
  }

  async function refreshImageGeneration() {
    try {
      const response = await fetch(api, { cache: 'no-store' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.draft) throw new Error(payload.error || 'Не удалось обновить изображения.');
      imageGeneration = payload.draft.imageGeneration;
      if (payload.draft.content) editor.changeContent(content => mergeGeneratedImages(content, payload.draft.content));
      updateImageGenerationBanner();
    } catch (_error) {
      // The next scheduled refresh or a page reload can recover a transient polling failure.
    } finally {
      scheduleImageGenerationPoll();
    }
  }

  async function changeImageGeneration(action, button) {
    button.disabled = true;
    try {
      const response = await fetch(
        `${api}/image-generation/${action}`,
        { method: 'POST' },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.draft) throw new Error(payload.error || 'Не удалось изменить генерацию изображений.');
      imageGeneration = payload.draft.imageGeneration;
      updateImageGenerationBanner();
      scheduleImageGenerationPoll();
    } catch (error) {
      showToast(error.message || 'Не удалось изменить генерацию изображений.');
    } finally {
      button.disabled = false;
    }
  }

  const editor = window.LessonEditor.open({
    api,
    read: payload => payload.draft,
    isEditable: draft => draft.status === 'review',
    onLoad(draft) {
      publish.hidden = draft.status !== 'review';
      publish.textContent = draft.publication ? 'Публикация урока' : 'Добавить в библиотеку';
      imageGeneration = draft.imageGeneration;
      updateImageGenerationBanner();
      scheduleImageGenerationPoll();
    },
  });

  publish.addEventListener('click', async () => {
    try { await window.LessonNotes.flush(); } catch (error) { showToast(error.message); return; }
    window.LessonPublication.open(draftId, {
      isDirty: editor.isDirty,
      onChange: () => { publish.textContent = 'Публикация урока'; },
    });
  });
  byId('teacher-screen').addEventListener('click', () => showToast('Экран преподавателя уже открыт.'));
  imageGenerationStop.addEventListener('click', () => changeImageGeneration('stop', imageGenerationStop));
  imageGenerationStart.addEventListener('click', () => changeImageGeneration('start', imageGenerationStart));
  window.addEventListener('resize', syncImageGenerationBannerHeight);
  window.addEventListener('pagehide', () => window.clearTimeout(pollTimer));
})();
