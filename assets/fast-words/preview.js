(() => {
  'use strict';
  // Preview page: three boards share one game through a stand-in server, as in a live class.
  const LATENCY_MS = 150;
  const words = ['lamp', 'chair', 'kettle', 'umbrella', 'guitar', 'clock', 'sofa', 'mirror'];
  const component = window.FastWordsModel.normalizeFastWords({
    type: 'fastWords', id: 'room-words', title: 'Fast words', instruction: 'Listen to the word and press its picture.', questions: 20,
    items: words.map((word, i) => ({ id: `word-${i + 1}`, word, imagePrompt: `a ${word}`,
      imageSrc: `/assets/${['clock', 'sofa', 'mirror'].includes(word) ? 'anagrams' : 'fast-words'}/sample/${word}.webp` })),
  });
  const layout = window.ExerciseState.createLayout(component);
  const boards = [];
  let state = {};
  // The server keeps the clock, and refuses an action that came too late, as lib/class-live-store.js does.
  function receive(action) {
    try { state = window.ExerciseState.apply(component, state, { ...action, at: Date.now() }, layout); }
    catch (error) { if (error.statusCode !== 409) throw error; }
    for (const board of boards) board.updateState(state);
  }
  for (const [id, viewerRole, phone] of [['teacher', 'teacher'], ['student', 'student'], ['phone', 'student', true]]) {
    const board = window.FastWordsComponent.renderFastWords({ type: component.type, id: component.id }, {
      viewerRole, presentation: window.ExerciseState.presentation(component, layout),
      onAction: action => setTimeout(receive, LATENCY_MS, action),
    });
    if (phone) board.classList.add('preview-phone');
    document.getElementById(id).append(board);
    boards.push(board);
  }
})();
