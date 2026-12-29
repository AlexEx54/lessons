/* The word with an optional explanation, for a new card of «Копилка» and for a changed one. */
(() => {
  'use strict';

  const { element, icon } = window.StashKit;
  const { MAX_TEXT, MAX_BATCH } = window.StashRules;

  // `submit(words, file)` answers with the line to show under the emptied form, or with null when it was called off.
  function create({ submitLabel, card, submit, cancel }) {
    const node = element('form', 'stash__form', { noValidate: true });
    // A new card may be a pasted list, which is saved line by line.
    const text = element('textarea', '', { rows: 1, maxLength: card ? MAX_TEXT : MAX_TEXT * MAX_BATCH, placeholder: 'Слово или фраза', value: card?.text ?? '' });
    const note = element('textarea', '', { rows: 2, maxLength: MAX_TEXT, placeholder: 'Перевод или пояснение', value: card?.note ?? '' });
    text.setAttribute('aria-label', 'Слово или фраза');
    note.setAttribute('aria-label', 'Перевод или пояснение');
    const answer = element('p', 'stash__answer');
    answer.setAttribute('role', 'status');
    function say(message, failed = false) {
      answer.textContent = message;
      answer.classList.toggle('stash__answer--failed', failed);
    }

    const file = element('input', '', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true });
    const pick = element('button', 'stash__pick', { type: 'button', title: 'Выбрать картинку', innerHTML: `${icon('picture')}<span></span>` });
    pick.setAttribute('aria-label', 'Выбрать картинку');
    const showPicked = () => { pick.querySelector('span').textContent = file.files[0]?.name ?? ''; };
    pick.addEventListener('click', () => file.click());
    file.addEventListener('change', showPicked);
    const cancelButton = element('button', 'stash__cancel', { type: 'button', textContent: 'Отмена' });
    cancelButton.addEventListener('click', () => cancel());

    const actions = element('div', 'stash__form-actions');
    if (!card) actions.append(pick, file);
    actions.append(cancelButton, element('button', 'stash__save', { type: 'submit', textContent: submitLabel }));
    node.append(text, note, answer, actions);

    node.addEventListener('submit', async event => {
      event.preventDefault();
      say('');
      if (!text.value.trim() && !card?.picture && !file.files[0]) { say('Введите слово или фразу.', true); text.focus(); return; }
      const controls = [...node.querySelectorAll('button, textarea')];
      controls.forEach(control => { control.disabled = true; });
      try {
        const message = await submit({ text: text.value, note: note.value }, file.files[0]);
        if (message !== null) { node.reset(); showPicked(); say(message ?? ''); }
      } catch (failure) { say(failure.message, true); }
      controls.forEach(control => { control.disabled = false; });
      if (node.isConnected && !node.hidden) text.focus();
    });
    // Enter finishes a word as in any short form, Shift+Enter starts a new line.
    text.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      node.requestSubmit();
    });
    return { node, focus: () => text.focus() };
  }

  window.StashForm = { create };
})();
