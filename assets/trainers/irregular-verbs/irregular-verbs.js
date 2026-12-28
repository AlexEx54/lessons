(function initIrregularVerbs() {
  'use strict';

  const { chooseVerbs, isRight, linkValue } = window.VerbRules;
  const { copyLink, createTrainerCard, linkTo } = window.TrainerCard;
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

  /* The trainer */

  const FORMS = ['past', 'participle'];
  const inputs = FORMS.map(name => byId(`verb-${name}`));
  const fixes = FORMS.map(name => byId(`verb-${name}-fix`));
  const ownSet = byId('verb-own-set');
  let selection;

  const card = createTrainerCard({
    inputs,
    comesBack: 'Этот глагол скоро вернётся',
    showQuestion(verb) {
      byId('verb-base').textContent = verb.base;
      byId('verb-translation').textContent = verb.translation;
      byId('verb-sound').textContent = verb.sounds.base;
      fixes.forEach(fix => { fix.textContent = ''; });
    },
    checkAnswer: verb => FORMS.map((name, i) => isRight(inputs[i].value, verb[name])),
    // The full form goes under the field if the answer differs from it: "was" gets "was / were".
    explain(verb) {
      FORMS.forEach((name, i) => {
        const full = withSound(verb, name);
        if (inputs[i].value.trim().toLowerCase() !== full) fixes[i].textContent = full;
      });
      return fixes.some(fix => fix.textContent);
    },
    describeMistake(verb, wrong) {
      const forms = FORMS.map((name, i) => {
        const element = document.createElement(wrong[i] ? 'b' : 'span');
        element.textContent = withSound(verb, name);
        return element;
      });
      return [withSound(verb, 'base'), ...forms.flatMap(form => [' — ', form])];
    },
  });

  byId('verb-listen').addEventListener('click', () => window.WordSpeech.speakWord(byId('verb-base').textContent));
  byId('trainer-restart').addEventListener('click', () => card.start(selection.verbs));

  /* Sets of verbs and links to them */

  const linkOf = chosen => linkTo(`verbs=${linkValue(chosen)}`);

  function select(chosen) {
    selection = chosen;
    document.querySelectorAll('[data-verb-set]').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.verbSet) === chosen.size));
    });
    ownSet.classList.toggle('is-active', !chosen.size);
    ownSet.textContent = chosen.size ? 'Свой список' : `Свой список: ${chosen.verbs.length}`;
    card.start(chosen.verbs);
  }

  // The address keeps the set, so a reload does not lose it.
  function train(chosen) {
    window.history.replaceState(null, '', linkOf(chosen));
    select(chosen);
  }

  document.querySelectorAll('[data-verb-set]').forEach(button => {
    button.addEventListener('click', () => train(chooseVerbs(button.dataset.verbSet, verbs)));
  });
  byId('trainer-send').addEventListener('click', event => copyLink(event.currentTarget, linkOf(selection)));

  /* The teacher's own list is ticked in the table */

  const picked = byId('verb-picked');
  const ticks = rows.map(row => {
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
  byId('verb-picked-send').addEventListener('click', event => copyLink(event.currentTarget, linkOf(pickedVerbs())));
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
