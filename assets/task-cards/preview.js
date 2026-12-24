(() => {
  'use strict';
  // Preview page: the draft turns its cards on its own; the class boards share a stand-in server.
  const { renderTaskCards } = window.TaskCardsComponent;
  const model = window.TaskCardsModel;
  const cards = (tasks, id, help) => ({ type: 'taskCards', id, instruction: 'Choose a card and do the task.',
    items: tasks.map((task, i) => ({ id: `card-${i + 1}`, task })), ...(help ? { help } : {}) });
  const TASKS = [
    'What woke the girl up in the morning?',
    'Describe the weather in three sentences.',
    'Tell what she saw on her way to school.',
    'She lost her wallet. What did she do next?',
    'What did she find in the street?',
    'How did she feel at the bus stop? Why?',
    'What would you do in a power cut?',
    'Tell the story from the end to the beginning.',
    'Ask your teacher two questions about the story.',
  ];
  const HELP = {
    vocabulary: ['alarm clock', 'puddle', 'wallet', 'bus stop', 'storm', 'key', 'power cut'],
    phrases: ['I woke up late', 'I ran to school', 'I saw a big puddle', 'I found a silver key', 'I felt very surprised'],
    sentenceStarters: ['First, my alarm clock…', 'On my way, I saw…', 'Suddenly, a big storm…', 'In the street, I found…', 'In the end, I went…'],
  };
  const LONG = 'Imagine that the lights go out in the whole city. Tell your teacher what you do first and who you call. Use three words.';

  document.getElementById('draft').append(renderTaskCards(cards(TASKS, 'story-cards', HELP), {
    onSave: async (changes, id) => ({ type: 'taskCards', id, ...changes }),
  }));

  // The server applies every turn and tells all boards, as lib/class-live-store.js does.
  const presentation = model.normalizeTaskCards(cards(TASKS, 'class-cards'));
  let state = {};
  const boards = ['teacher', 'student'].map(() => renderTaskCards(null, {
    presentation,
    onAction: action => setTimeout(() => {
      state = model.apply(presentation, state, action);
      for (const board of boards) board.updateState(state);
    }, 150),
  }));
  document.getElementById('class').append(...boards);

  const phone = renderTaskCards(cards(Array(model.MAX_CARDS).fill(LONG.slice(0, model.TASK_LENGTH)), 'phone-cards', HELP));
  phone.classList.add('preview-phone');
  document.getElementById('phone').append(phone);
})();
