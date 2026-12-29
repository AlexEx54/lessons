/* What the teacher sees over the words of «Копилка»: the lock, how the students get on, the words they forget most
   and the cards that cannot be repeated yet. */
(() => {
  'use strict';

  const { element, icon, art, groupTitle, words, counted, wasOn } = window.StashKit;
  const { MAX_TEXT, stateOf } = window.StashRules;
  const HARDEST = 5;
  const MISSING = 5;

  const LOCK = {
    true: { icon: 'locked', label: () => 'Добавляете только вы', title: 'Разрешить добавлять слова и ученикам' },
    false: { icon: 'unlocked', label: isGroup => isGroup ? 'Ученики тоже добавляют слова' : 'Ученик тоже добавляет слова', title: 'Оставить добавление слов только себе' },
  };

  // `refresh()` reads the stash again after a change, `notify` tells what went wrong. On a narrow page and in
  // the panel of a lesson the parts start `folded`, so that the words stay in view.
  function create({ api, folded, refresh, notify }) {
    const node = element('div', 'stash__overview');
    const lock = element('button', 'stash__lock', { type: 'button' });
    const progress = element('div', 'stash__learning'), learners = element('div', 'stash__learners');
    progress.append(art('sprout'), learners);
    const hardest = section('Чаще всего забываются', 'forgotten'), missing = section('Дополните для повторения', 'puzzle');
    let locked = true;
    node.append(lock, progress, missing.node, hardest.node);

    lock.addEventListener('click', async () => {
      lock.disabled = true;
      try {
        await api.setLock(!locked);
        await refresh();
      } catch (error) { notify(error.message); }
      lock.disabled = false;
    });

    function section(title, picture) {
      const details = element('details', 'stash__part', { open: !folded }), summary = groupTitle(title, { picture });
      const count = summary.lastChild, list = element('ul', '');
      details.append(summary, list);
      return { node: details, count, list };
    }

    function learner({ name, learning, learned, lastReview }) {
      const line = element('p', '');
      if (name) line.append(element('strong', '', { textContent: name }));
      const counts = element('span', '');
      counts.append('учит ', element('b', '', { textContent: learning }), ' · выучено ', element('b', '', { textContent: learned }));
      const last = lastReview
        ? `повторение ${wasOn(lastReview.day)}: ${words(lastReview.words)}, ${lastReview.forgotten ? counted(lastReview.forgotten, 'ошибка', 'ошибки', 'ошибок') : 'без ошибок'}`
        : 'повторений ещё не было';
      line.append(counts, element('span', '', { textContent: last }));
      return line;
    }

    function hardWord({ text, note, mistakes }) {
      const item = element('li', ''), word = element('span', '');
      word.append(element('strong', '', { textContent: text }));
      if (note) word.append(element('small', '', { textContent: note }));
      item.append(word, element('em', '', { textContent: counted(mistakes, 'ошибка', 'ошибки', 'ошибок') }));
      return item;
    }

    // A word without a translation gets one right here, a picture without a word gets its word.
    function missingWord(card) {
      const item = element('li', ''), form = element('form', '');
      const input = element('input', '', { type: 'text', maxLength: MAX_TEXT, placeholder: card.text ? 'Перевод' : 'Слово' });
      input.setAttribute('aria-label', card.text ? `Перевод или пояснение к «${card.text}»` : 'Слово к картинке');
      const save = element('button', '', { type: 'submit', textContent: 'Сохранить' });
      form.append(input, save);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const value = input.value.trim();
        if (!value) { input.focus(); return; }
        save.disabled = true;
        try {
          await api.change(card.id, card.text ? { text: card.text, note: value } : { text: value, note: card.note });
          input.value = '';
          await refresh();
        } catch (error) { notify(error.message); }
        save.disabled = false;
      });
      if (card.text) item.append(element('strong', '', { textContent: card.text }));
      else item.append(element('img', '', { src: api.pictureUrl(card.picture), alt: card.note || 'Картинка без слова', loading: 'lazy' }));
      item.append(form);
      return item;
    }

    function showMissing(cards) {
      missing.node.hidden = !cards.length;
      missing.count.textContent = words(cards.length);
      // News from others do not take away what is being typed.
      if ([...missing.list.querySelectorAll('input')].some(input => input.value)) return;
      missing.list.replaceChildren(...cards.slice(0, MISSING).map(missingWord));
      if (cards.length > MISSING) missing.list.append(element('li', 'stash__more', { textContent: `и ещё ${cards.length - MISSING}` }));
    }

    function render(stash) {
      locked = stash.locked;
      const isGroup = stash.learners[0]?.name !== null;
      const { icon: name, label, title } = LOCK[locked];
      lock.innerHTML = icon(name);
      lock.append(label(isGroup));
      lock.title = title;
      lock.classList.toggle('stash__lock--open', !locked);
      progress.hidden = !stash.cards.length;
      learners.replaceChildren(...stash.learners.map(learner));
      const hard = stash.cards.filter(card => card.mistakes && stateOf(card) === 'learning').sort((a, b) => b.mistakes - a.mistakes).slice(0, HARDEST);
      hardest.node.hidden = !hard.length;
      hardest.list.replaceChildren(...hard.map(hardWord));
      // What a student of a group keeps for themselves is their own business.
      showMissing(stash.cards.filter(card => stateOf(card) === 'missing' && !card.studentName));
    }

    return { node, render };
  }

  window.StashOverview = { create };
})();
