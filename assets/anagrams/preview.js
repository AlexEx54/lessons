(() => {
  'use strict';
  // Preview page: the draft plays on its own; the student boards talk to a stand-in server.
  const { renderAnagrams } = window.AnagramsComponent;
  // Ten words in two rounds of five; the second round has no pictures yet, so its strip shows numbers.
  const pictured = ['shelf', 'mirror', 'sofa', 'clock', 'window'];
  const words = [...pictured, 'lamp', 'carpet', 'armchair', 'frying pan', 'bookcase'];
  const source = {
    type: 'anagrams', id: 'room-words', title: 'Unscramble the words',
    instruction: 'Put the letters in order to name things in the picture.', roundSize: 5,
    items: words.map((word, i) => ({ id: `word-${i + 1}`, word, imagePrompt: `a ${word}`,
      ...(pictured.includes(word) ? { imageSrc: `/assets/anagrams/sample/${word}.webp` } : {}) })),
  };
  document.getElementById('teacher').append(renderAnagrams(source));

  // The server keeps the words and its clock, as lib/class-live-store.js does.
  function studentBoard(container, wide) {
    const author = window.AnagramsModel.normalizeAnagrams(source);
    const layout = window.ExerciseState.createLayout(author);
    let state = {};
    const node = renderAnagrams({ type: author.type, id: author.id }, {
      presentation: window.ExerciseState.presentation(author, layout),
      onAction: action => setTimeout(() => {
        state = window.ExerciseState.apply(author, state, { ...action, at: Date.now() }, layout);
        node.updateState(state);
      }, 150),
    });
    if (!wide) node.classList.add('preview-phone');
    container.append(node);
  }
  studentBoard(document.getElementById('student'), true);
  studentBoard(document.getElementById('phone'), false);
})();
