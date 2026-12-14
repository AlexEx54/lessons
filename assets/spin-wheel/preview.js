(() => {
  'use strict';
  // Preview page: the draft spins on its own; the class boards share a stand-in server.
  const { renderSpinWheel } = window.SpinWheelComponent;
  const wheel = (items, id) => ({
    type: 'spinWheel', id, title: 'Try again',
    instruction: 'Spin the wheel and describe the picture using the words from the lesson.',
    items: items.map(([label, task], i) => ({ id: `option-${i + 1}`, label, task })),
  });
  const six = wheel([
    ['Morning', 'Describe what the girl does first in the morning. Use "alarm clock" and "woke up late".'],
    ['On the way', 'Tell what she sees on her way to school. Use "puddle" and "bus stop".'],
    ['The storm', 'Describe the weather in the picture. What happens when the storm starts?'],
    ['A lucky find', 'She finds something in the street. What is it, and what does she do with it?'],
    ['Feelings', 'How does she feel at different moments of the day? Explain why.'],
    ['The end', 'Finish the story: where does she go in the end, and what happens there?'],
  ], 'try-again');
  const eight = wheel([
    ['Who is in the picture?', 'Name everyone you can see and say one thing about each person.'],
    ['Weather', 'What is the weather like? How do you know?'],
    ['Lost and found', 'Someone has lost a wallet. Tell the story of how it happened.'],
    ['Power cut', 'The lights go out. What do the people do next?'],
    ['Sounds', 'What can you hear in this place? Name three sounds.'],
    ['Your day', 'Has a day like this ever happened to you? Tell us about it.'],
    ['Five words', 'Use five words from the lesson in one short story.'],
    ['Question time', 'Ask your teacher three questions about the picture.'],
  ], 'picture-wheel');
  document.getElementById('draft').append(renderSpinWheel(six));

  // The server deals the order and says where every spin stops, as lib/class-live-store.js does.
  function classRoom(source, containers) {
    const author = window.SpinWheelModel.normalizeSpinWheel(source);
    const layout = window.ExerciseState.createLayout(author);
    const boards = [];
    let state = {};
    for (const container of containers) {
      const node = renderSpinWheel({ type: author.type, id: author.id }, {
        presentation: window.ExerciseState.presentation(author, layout),
        onAction: action => setTimeout(() => {
          try { state = window.ExerciseState.apply(author, state, action, layout); } catch { /* someone spun first */ }
          for (const board of boards) board.updateState(state);
        }, 150),
      });
      boards.push(node);
      container.append(node);
    }
    return boards;
  }
  const pair = document.getElementById('class');
  const teacher = document.createElement('div'), student = document.createElement('div');
  pair.append(teacher, student);
  classRoom(six, [teacher, student]);
  const [phone] = classRoom(eight, [document.getElementById('phone')]);
  phone.classList.add('preview-phone');
})();
