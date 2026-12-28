(function initIrregularVerbs() {
  'use strict';

  const { chooseVerbs, createRun, linkValue } = window.VerbRun;
  const NEXT_VERB_DELAY_MS = 1000;
  // Longer when a right answer has other variants or a pronunciation to read.
  const READ_NOTE_DELAY_MS = 2500;
  const COPIED_LABEL_MS = 2500;
  const byId = id => document.getElementById(id);

  // The table on the page is the only list of verbs.
  const rows = [...document.querySelectorAll('.verb-group tbody tr')];
  // A form that is not read the way it looks has its pronunciation next to it, in <small>.
  const textOf = cell => cell.firstChild.textContent.trim();
  const soundOf = cell => cell.querySelector('small')?.textContent || '';
  const verbs = rows.map(row => {
    const [base, past, participle, translation] = [...row.cells].map(textOf);
    const [baseSound, pastSound, participleSound] = [...row.cells].map(soundOf);
    return { base, past, participle, translation, sounds: { base: baseSound, past: pastSound, participle: participleSound } };
  });
  const withSound = (verb, name) => `${verb[name]} ${verb.sounds[name]}`.trim();

  const form = byId('verb-form');
  const inputs = { past: byId('verb-past'), participle: byId('verb-participle') };
  const fixes = { past: byId('verb-past-fix'), participle: byId('verb-participle-fix') };
  const FORMS = Object.keys(inputs);
  const note = byId('verb-note');
  const submit = byId('verb-submit');
  const giveUpButton = byId('verb-give-up');
  const result = byId('verb-result');
  const ownSet = byId('verb-own-set');
  // On a phone a focused field opens the keyboard, so there it waits for a tap.
  const hasKeyboard = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  let selection;
  let run;
  let answered = false;
  let nextVerbTimer;

  /* The trainer */

  function showScore() {
    byId('verb-done').textContent = `${run.done} из ${run.total}`;
    byId('verb-right').textContent = run.firstTry;
    byId('verb-wrong').textContent = run.missed.size;
    byId('verb-progress').style.width = `${run.done / run.total * 100}%`;
  }

  function markField(name, state) {
    inputs[name].closest('.verb-field').dataset.state = state;
    inputs[name].readOnly = Boolean(state);
  }

  function showVerb() {
    answered = false;
    byId('verb-base').textContent = run.verb.base;
    byId('verb-translation').textContent = run.verb.translation;
    byId('verb-sound').textContent = run.verb.sounds.base;
    for (const name of FORMS) {
      inputs[name].value = '';
      fixes[name].textContent = '';
      markField(name, '');
    }
    note.textContent = '';
    submit.textContent = 'Проверить';
    giveUpButton.hidden = false;
  }

  function showResult() {
    byId('verb-result-score').textContent = `${run.firstTry} из ${run.total}`;
    const missed = [...run.missed];
    byId('verb-missed').hidden = !missed.length;
    byId('verb-praise').hidden = Boolean(missed.length);
    byId('verb-repeat').hidden = !missed.length;
    byId('verb-missed-list').replaceChildren(...missed.map(([verb, wrong]) => {
      const item = document.createElement('li');
      item.append(withSound(verb, 'base'));
      for (const name of FORMS) {
        const element = document.createElement(wrong[name] ? 'b' : 'span');
        element.textContent = withSound(verb, name);
        item.append(' — ', element);
      }
      return item;
    }));
    form.hidden = true;
    result.hidden = false;
    result.focus({ preventScroll: true });
  }

  function startRun(list) {
    clearTimeout(nextVerbTimer);
    run = createRun(list);
    form.hidden = false;
    result.hidden = true;
    showScore();
    showVerb();
    if (hasKeyboard) inputs.past.focus({ preventScroll: true });
  }

  function nextVerb() {
    clearTimeout(nextVerbTimer);
    if (!run.verb) {
      showResult();
      return;
    }
    showVerb();
    inputs.past.focus();
  }

  function checkAnswer() {
    const { verb } = run;
    const right = run.answer(inputs.past.value, inputs.participle.value);
    answered = true;
    for (const name of FORMS) {
      markField(name, right[name] ? 'right' : 'wrong');
      // The full form goes under the field if the answer differs from it: "was" gets "was / were".
      const full = withSound(verb, name);
      if (inputs[name].value.trim().toLowerCase() !== full) fixes[name].textContent = full;
    }
    showScore();
    submit.textContent = 'Дальше';
    giveUpButton.hidden = true;
    if (right.past && right.participle) {
      note.textContent = 'Верно!';
      const hasNote = FORMS.some(name => fixes[name].textContent);
      nextVerbTimer = setTimeout(nextVerb, hasNote ? READ_NOTE_DELAY_MS : NEXT_VERB_DELAY_MS);
    } else {
      note.textContent = 'Этот глагол скоро вернётся';
      submit.focus();
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (answered) {
      nextVerb();
      return;
    }
    const russian = FORMS.find(name => /[а-яё]/i.test(inputs[name].value));
    const empty = FORMS.find(name => !inputs[name].value.trim());
    note.textContent = russian ? 'Включите английскую раскладку' : '';
    if (russian || empty) inputs[russian || empty].focus();
    else checkAnswer();
  });
  giveUpButton.addEventListener('click', checkAnswer);
  byId('verb-listen').addEventListener('click', () => window.WordSpeech.speakWord(byId('verb-base').textContent));
  byId('verb-repeat').addEventListener('click', () => startRun([...run.missed.keys()]));
  byId('verb-restart').addEventListener('click', () => startRun(selection.verbs));

  /* Sets of verbs and links to them */

  function linkTo(chosen) {
    return `${window.location.origin}${window.location.pathname}?verbs=${linkValue(chosen)}`;
  }

  function select(chosen) {
    selection = chosen;
    document.querySelectorAll('[data-verb-set]').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.verbSet) === chosen.size));
    });
    ownSet.classList.toggle('is-active', !chosen.size);
    ownSet.textContent = chosen.size ? 'Свой список' : `Свой список: ${chosen.verbs.length}`;
    startRun(chosen.verbs);
  }

  // The address keeps the set, so a reload does not lose it.
  function train(chosen) {
    window.history.replaceState(null, '', linkTo(chosen));
    select(chosen);
  }

  async function copyLink(button, chosen) {
    const label = button.querySelector('span');
    const link = linkTo(chosen);
    try {
      await window.CopyText.copyText(link);
    } catch {
      window.prompt('Скопируйте ссылку для ученика:', link);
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

  document.querySelectorAll('[data-verb-set]').forEach(button => {
    button.addEventListener('click', () => train(chooseVerbs(button.dataset.verbSet, verbs)));
  });
  byId('verb-send').addEventListener('click', event => copyLink(event.currentTarget, selection));

  /* The teacher's own list is ticked in the table */

  const picked = byId('verb-picked');
  const ticks = rows.map((row, index) => {
    const tick = document.createElement('input');
    tick.type = 'checkbox';
    const label = document.createElement('label');
    label.append(tick, ...row.cells[0].childNodes);
    row.cells[0].append(label);
    return tick;
  });
  const pickedVerbs = () => ({ size: null, verbs: verbs.filter((_verb, index) => ticks[index].checked) });

  function showPicked() {
    const names = pickedVerbs().verbs.map(verb => verb.base);
    picked.hidden = !names.length;
    byId('verb-picked-count').textContent = `Выбрано: ${names.length}`;
    byId('verb-picked-names').textContent = names.join(', ');
  }

  const groups = document.querySelector('.verb-groups');
  groups.addEventListener('change', showPicked);
  // The whole row ticks its verb, unless the person is selecting text in the table.
  groups.addEventListener('click', event => {
    const row = event.target.closest('tbody tr');
    if (row && !event.target.closest('label') && window.getSelection().isCollapsed) ticks[rows.indexOf(row)].click();
  });
  byId('verb-picked-clear').addEventListener('click', () => {
    ticks.forEach(tick => { tick.checked = false; });
    showPicked();
  });
  byId('verb-picked-send').addEventListener('click', event => copyLink(event.currentTarget, pickedVerbs()));
  byId('verb-picked-train').addEventListener('click', () => {
    train(pickedVerbs());
    byId('trainer').scrollIntoView();
  });

  select(chooseVerbs(new URLSearchParams(window.location.search).get('verbs'), verbs));
  if (!selection.size) {
    ticks.forEach((tick, index) => { tick.checked = selection.verbs.includes(verbs[index]); });
    showPicked();
  }
})();
