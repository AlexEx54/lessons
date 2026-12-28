(function initBrackets() {
  'use strict';

  const { copyLink, createTrainerCard, linkTo } = window.TrainerCard;
  const byId = id => document.getElementById(id);
  const address = new URLSearchParams(window.location.search);

  // The link for the student opens the page without the answers and the words to tutors.
  const isStudent = address.get('for') === 'student';
  document.querySelectorAll('[data-tutor-only]').forEach(part => { part.hidden = isStudent; });

  // The lists on the page are the only source of sentences:
  // <li>Kate <b>didn’t go</b> <i>(not / go)</i> to school. <small>why</small></li>
  const lists = [...document.querySelectorAll('.sentence-set')];
  const sets = lists.map(list => ({
    id: list.id,
    name: list.querySelector('summary').textContent,
    sentences: [...list.querySelectorAll('li')].map(item => {
      const answer = item.querySelector('b');
      const bracket = item.querySelector('i');
      return {
        before: answer.previousSibling?.textContent || '',
        answer: answer.textContent,
        bracket: bracket.textContent,
        after: bracket.nextSibling.textContent.trimEnd(),
        why: [...item.querySelector('small').childNodes],
      };
    }),
  }));

  /* The trainer */

  const input = byId('sentence-answer');
  const fix = byId('sentence-fix');
  const nextSetButton = byId('sentence-next-set');
  let selected;

  // "Didn't", "didn’t" and "did not" are the same answer, but there is no "amn't".
  function normalize(text) {
    return text.toLowerCase()
      .replace(/[’‘ʼ`´]/g, "'")
      .replace(/\b(?!am)(\w+)n't\b/g, '$1 not')
      .replace(/[.?!]+\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // How "be" is shortened, and after which words people write it so: "They're", but not "My parents're".
  const SHORT_BE = { am: ["'m", /\bI $/], is: ["'s", /\w $/], are: ["'re", /\b(we|you|they) $/i] };

  function rightAnswers({ before, answer, after }) {
    const full = normalize(answer);
    const [verb] = full.split(' ');
    const [short, place] = SHORT_BE[verb] || [];
    // A short answer keeps the verb: "Yes, I am", not "Yes, I'm".
    const verbEndsSentence = full === verb && !/[a-z]/i.test(after);
    if (!short || !place.test(before) || verbEndsSentence) return [full];
    return [full, full.replace(verb, short)];
  }

  const card = createTrainerCard({
    inputs: [input],
    comesBack: 'Это предложение скоро вернётся',
    showQuestion({ before, bracket, after }) {
      byId('sentence-before').textContent = before;
      byId('sentence-bracket').textContent = bracket;
      byId('sentence-after').textContent = after;
      fix.hidden = true;
    },
    checkAnswer: sentence => [rightAnswers(sentence).includes(normalize(input.value))],
    explain({ answer, why }, [isRight]) {
      if (isRight) return false;
      byId('sentence-right').textContent = answer;
      byId('sentence-why').replaceChildren(...why.map(node => node.cloneNode(true)));
      fix.hidden = false;
      return true;
    },
    describeMistake({ before, answer, after }) {
      const right = document.createElement('b');
      right.textContent = answer;
      return [before, right, after];
    },
  });

  /* Sets of sentences and links to them */

  const studentLink = set => linkTo(`set=${set.id}&for=student`);
  const nextSet = () => sets[sets.indexOf(selected) + 1];

  function select(set) {
    selected = set;
    document.querySelectorAll('[data-sentence-set]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.sentenceSet === set.id));
    });
    // One width for the whole set, so the field does not hint at the length of the answer.
    const longest = Math.max(...set.sentences.map(({ answer }) => answer.length));
    input.style.setProperty('--answer-length', longest);
    nextSetButton.textContent = nextSet() ? `Дальше: ${nextSet().name.toLowerCase()}` : 'Начать заново';
    card.start(set.sentences);
  }

  // The address keeps the set, so a reload does not lose it, and the student stays without the answers.
  function train(set) {
    window.history.replaceState(null, '', isStudent ? studentLink(set) : linkTo(`set=${set.id}`));
    select(set);
  }

  document.querySelectorAll('[data-sentence-set]').forEach(button => {
    button.addEventListener('click', () => train(sets.find(set => set.id === button.dataset.sentenceSet)));
  });
  nextSetButton.addEventListener('click', () => train(nextSet() || selected));
  byId('trainer-send').addEventListener('click', event => copyLink(event.currentTarget, studentLink(selected)));

  /* The same sentences as lists: with a blank for a notebook and the answers on request */

  for (const list of lists) {
    list.querySelectorAll('li > b').forEach(answer => {
      const blank = document.createElement('span');
      blank.textContent = '________';
      answer.before(blank);
    });
    const button = list.querySelector('.sentence-set__answers');
    button.addEventListener('click', () => {
      const open = list.classList.toggle('has-answers');
      button.textContent = open ? 'Скрыть ответы' : 'Показать ответы';
    });
  }
  // On a phone forty sentences are too long a scroll, so only the first list stays open.
  if (window.matchMedia('(max-width: 860px)').matches) lists.slice(1).forEach(list => { list.open = false; });

  select(sets.find(set => set.id === address.get('set')) || sets[0]);
})();
