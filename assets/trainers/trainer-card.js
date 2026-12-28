(function initTrainerCard(root) {
  'use strict';

  const NEXT_QUESTION_DELAY_MS = 1000;
  // Longer when there is something to read after a right answer.
  const READ_NOTE_DELAY_MS = 2500;
  const COPIED_LABEL_MS = 2500;
  const byId = id => document.getElementById(id);

  // The card of a trainer: asks the questions one by one, keeps the score and offers to repeat the mistakes.
  // A page describes its own questions:
  //   inputs — the fields to fill in;
  //   showQuestion(question) — puts a question on the card and clears the explanation of the last one;
  //   checkAnswer(question) — one true or false per field;
  //   explain(question, right) — shows what to read after the answer, true if there is anything;
  //   describeMistake(question, wrong) — the line of the question in the list of mistakes;
  //   comesBack — what to say after a mistake.
  function createTrainerCard({ inputs, showQuestion, checkAnswer, explain, describeMistake, comesBack }) {
    const form = byId('trainer-form');
    const result = byId('trainer-result');
    const note = byId('trainer-note');
    const submit = byId('trainer-submit');
    const giveUpButton = byId('trainer-give-up');
    // On a phone a focused field opens the keyboard, so there it waits for a tap.
    const hasKeyboard = root.matchMedia('(hover: hover) and (pointer: fine)').matches;
    let run;
    let answered = false;
    let nextQuestionTimer;

    function showScore() {
      byId('trainer-done').textContent = `${run.done} из ${run.total}`;
      byId('trainer-right').textContent = run.firstTry;
      byId('trainer-wrong').textContent = run.missed.size;
      byId('trainer-progress').style.width = `${run.done / run.total * 100}%`;
    }

    function markInput(input, state) {
      input.dataset.state = state;
      input.readOnly = Boolean(state);
    }

    function ask() {
      answered = false;
      for (const input of inputs) {
        input.value = '';
        markInput(input, '');
      }
      showQuestion(run.question);
      note.textContent = '';
      submit.textContent = 'Проверить';
      giveUpButton.hidden = false;
    }

    function showResult() {
      const missed = [...run.missed];
      byId('trainer-result-score').textContent = `${run.firstTry} из ${run.total}`;
      byId('trainer-missed').hidden = !missed.length;
      byId('trainer-praise').hidden = Boolean(missed.length);
      byId('trainer-repeat').hidden = !missed.length;
      byId('trainer-missed-list').replaceChildren(...missed.map(([question, wrong]) => {
        const item = document.createElement('li');
        item.append(...describeMistake(question, wrong));
        return item;
      }));
      form.hidden = true;
      result.hidden = false;
      result.focus({ preventScroll: true });
    }

    function start(questions) {
      clearTimeout(nextQuestionTimer);
      run = root.TrainerRun.createRun(questions);
      form.hidden = false;
      result.hidden = true;
      showScore();
      ask();
      if (hasKeyboard) inputs[0].focus({ preventScroll: true });
    }

    function next() {
      clearTimeout(nextQuestionTimer);
      if (!run.question) {
        showResult();
        return;
      }
      ask();
      inputs[0].focus();
    }

    function check() {
      const { question } = run;
      const right = checkAnswer(question);
      run.answer(right);
      answered = true;
      inputs.forEach((input, i) => markInput(input, right[i] ? 'right' : 'wrong'));
      const hasNote = explain(question, right);
      showScore();
      submit.textContent = 'Дальше';
      giveUpButton.hidden = true;
      if (right.every(Boolean)) {
        note.textContent = 'Верно!';
        nextQuestionTimer = setTimeout(next, hasNote ? READ_NOTE_DELAY_MS : NEXT_QUESTION_DELAY_MS);
      } else {
        note.textContent = comesBack;
        submit.focus();
      }
    }

    form.addEventListener('submit', event => {
      event.preventDefault();
      if (answered) {
        next();
        return;
      }
      const russian = inputs.find(input => /[а-яё]/i.test(input.value));
      const empty = inputs.find(input => !input.value.trim());
      note.textContent = russian ? 'Включите английскую раскладку' : '';
      if (russian || empty) (russian || empty).focus();
      else check();
    });
    giveUpButton.addEventListener('click', check);
    byId('trainer-repeat').addEventListener('click', () => start([...run.missed.keys()]));

    return { start };
  }

  // The address of this page with a set of questions in it, for a reload and for the student.
  function linkTo(query) {
    return `${root.location.origin}${root.location.pathname}?${query}`;
  }

  async function copyLink(button, link) {
    const label = button.querySelector('span');
    try {
      await root.CopyText.copyText(link);
    } catch {
      root.prompt('Скопируйте ссылку для ученика:', link);
      return;
    }
    label.textContent = 'Ссылка скопирована';
    button.classList.add('is-done');
    clearTimeout(button.labelTimer);
    button.labelTimer = setTimeout(() => {
      label.textContent = 'Отправить ученику';
      button.classList.remove('is-done');
    }, COPIED_LABEL_MS);
  }

  root.TrainerCard = { copyLink, createTrainerCard, linkTo };
})(window);
