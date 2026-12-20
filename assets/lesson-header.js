// Picks the lesson header density: button labels stay while the lesson title keeps
// enough room, otherwise the actions collapse to icons (data-density="compact").
(() => {
  'use strict';
  const MIN_TITLE_WIDTH = 240;
  const header = document.querySelector('.lesson-header');
  const identity = header?.querySelector('.lesson-identity');
  const actions = header?.querySelector('.lesson-header__actions');
  if (!identity || !actions) return;
  let frame = 0;
  // Always measures the full layout, so the result depends on the current width alone.
  // Both writes land before the next paint, so the full state never shows on screen.
  function measure() {
    frame = 0;
    header.dataset.density = 'full';
    const title = identity.getBoundingClientRect();
    // The narrow-screen layout puts the actions on a row of their own; they stay icon-only there.
    const stacked = actions.getBoundingClientRect().top >= title.bottom;
    header.dataset.density = stacked || title.width < MIN_TITLE_WIDTH ? 'compact' : 'full';
  }
  measure();
  // The header resizes with the window and the actions with every shown or hidden button.
  // Measuring in the next frame keeps layout writes out of the observer callback.
  const observer = new ResizeObserver(() => {
    if (!frame) frame = requestAnimationFrame(measure);
  });
  observer.observe(header);
  observer.observe(actions);
})();
