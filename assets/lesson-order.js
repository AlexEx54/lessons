(() => {
  'use strict';

  // Examples of an order, typed out in the empty field one after another. Each shows another kind of request;
  // the level and the age are chosen above, so the texts leave them out.
  const EXAMPLES = [
    'Ученик обожает Minecraft. Хочу потренировать Present Continuous: что герои делают прямо сейчас. Побольше картинок и говорения',
    'Готовимся к собеседованию в IT-компанию. Нужны фразы про опыт и сильные стороны, а в конце ролевая игра',
    'Путает Past Simple и Present Perfect. Нужна понятная практика на теме путешествий, без скучных таблиц',
    'Стесняется говорить. Нужен лёгкий урок про музыку и сериалы: игры, короткие диалоги, простые вопросы',
    'Скоро ОГЭ, трудно даётся монолог. Тема «Экология»: полезная лексика, план ответа и тренировка',
  ];
  const TYPE_MS = 38;
  const READ_MS = 2600;
  const ERASE_MS = 12;
  const PAUSE_MS = 450;
  const API = '/api/lesson-orders';

  const byId = id => document.getElementById(id);
  const dialog = byId('lesson-order');
  const form = byId('lesson-order-form');
  const levelChoice = byId('lesson-order-level');
  const ageChoice = byId('lesson-order-age');
  const wishes = byId('lesson-order-wishes');
  const notify = byId('lesson-order-notify');
  const errorNode = byId('lesson-order-error');
  const quotaNode = byId('lesson-order-quota');
  const submitButton = form.querySelector('[type="submit"]');
  const message = byId('lesson-order-message');
  const Chips = window.ChoiceChips;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  // The examples run only while the open window has an empty field.
  const examples = (() => {
    let timer = null;
    let index = 0;

    function show(length) {
      wishes.placeholder = EXAMPLES[index].slice(0, length);
    }

    function type(length) {
      show(length);
      const done = length === EXAMPLES[index].length;
      timer = setTimeout(() => (done ? erase(length) : type(length + 1)), done ? READ_MS : TYPE_MS);
    }

    function erase(length) {
      show(length);
      if (length) timer = setTimeout(() => erase(Math.max(0, length - 2)), ERASE_MS);
      else {
        index = (index + 1) % EXAMPLES.length;
        timer = setTimeout(() => type(1), PAUSE_MS);
      }
    }

    function stop() {
      clearTimeout(timer);
      timer = null;
    }

    return {
      stop,
      start() {
        if (timer) return;
        if (calm.matches) show(EXAMPLES[index].length);
        else type(1);
      },
    };
  })();

  function updateExamples() {
    if (dialog.open && !form.hidden && !wishes.value) examples.start();
    else examples.stop();
  }

  // Shows words in place of the form; `action` names the link to the subscription, `sent` adds the picture of a sent order.
  function showMessage({ title, text, action = null, sent = false }) {
    const heading = message.querySelector('h3');
    const link = message.querySelector('a');
    heading.textContent = title;
    message.querySelector('p').textContent = text;
    link.textContent = action ?? '';
    link.hidden = !action;
    message.classList.toggle('lesson-order__message--sent', sent);
    form.hidden = true;
    message.hidden = false;
    dialog.setAttribute('aria-labelledby', heading.id);
    if (dialog.open) heading.focus();
    updateExamples();
  }

  function showForm() {
    form.hidden = false;
    message.hidden = true;
    dialog.setAttribute('aria-labelledby', 'lesson-order-title');
    updateExamples();
  }

  // Why the teacher cannot order now: { text, action }, or null.
  let blocked = null;
  let quotaRequest = null;

  function applyQuota(quota) {
    ({ blocked } = quota);
    const left = `${quota.left} из ${quota.limit}`;
    quotaNode.textContent = quota.status === 'trial' ? `Бесплатно. Осталось заказов: ${left}` : `Осталось заказов на месяц: ${left}`;
  }

  function showCurrent() {
    if (blocked) showMessage({ title: 'Урок на заказ', ...blocked });
    else showForm();
  }

  // Without an answer the form stays as it is: the server checks the limit again when the order is sent.
  async function loadQuota() {
    quotaRequest?.abort();
    quotaRequest = new AbortController();
    const { signal } = quotaRequest;
    try {
      const response = await fetch(API, { cache: 'no-store', signal });
      const payload = await response.json();
      if (!response.ok || signal.aborted) return;
      applyQuota(payload.quota);
      showCurrent();
    } catch { /* The next opening asks again. */ }
  }

  function open() {
    showCurrent();
    dialog.showModal();
    updateExamples();
    loadQuota();
  }

  // One id for the order until it is accepted, so sending it again after a lost answer makes no second one.
  let clientId = crypto.randomUUID();
  const draft = () => JSON.stringify([Chips.value(levelChoice), Chips.value(ageChoice), wishes.value]);
  // The form as the page left it: a teacher who has begun an order has made it differ.
  let untouched = draft();

  // Puts { level, age, wishes } into the form, each may be missing. Another order than before gets an id of its own.
  function fill({ level = null, age = null, wishes: text = '' } = {}) {
    Chips.pick(levelChoice, level);
    Chips.pick(ageChoice, age);
    wishes.value = text;
    if (draft() !== untouched) clientId = crypto.randomUUID();
    untouched = draft();
    fail('');
  }

  // Opens the window with what the page already knows about the lesson. An order the teacher has begun stays as it is.
  function openWith(known) {
    if (draft() === untouched) fill(known);
    open();
    if (form.hidden || !wishes.value) return;
    wishes.focus();
    wishes.setSelectionRange(wishes.value.length, wishes.value.length);
  }

  let sending = false;

  function fail(text) {
    errorNode.textContent = text;
  }

  function missingText() {
    const missing = Chips.markMissing([levelChoice, ageChoice]);
    if (missing.length) return missing[0] === levelChoice ? 'Выберите уровень.' : 'Выберите возраст.';
    if (wishes.value.trim()) return '';
    wishes.focus();
    return 'Расскажите, каким должен быть урок.';
  }

  async function send(order) {
    let response;
    try {
      response = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(order) });
    } catch { throw new Error('Нет связи с сервером. Попробуйте ещё раз.'); }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || 'Не удалось отправить заказ. Попробуйте ещё раз.');
    return payload;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (sending) return;
    fail(missingText());
    if (errorNode.textContent) return;
    const order = {
      clientId, level: Chips.value(levelChoice), age: Chips.value(ageChoice), wishes: wishes.value.trim(), notifyByEmail: notify.checked,
    };
    sending = true;
    quotaRequest?.abort(); // A late answer must not replace the result of this order.
    submitButton.disabled = true;
    try {
      const { quota, changed } = await send(order);
      applyQuota(quota);
      clientId = crypto.randomUUID();
      document.dispatchEvent(new CustomEvent('lesson-order:placed'));
      if (changed) {
        // The edited wishes stay in the form: the teacher may still need the text.
        showMessage({
          title: 'Заказ уже у нас',
          text: 'Мы получили его раньше, до ваших правок. Чтобы что-то изменить, напишите нам в чат поддержки.',
        });
        return;
      }
      fill();
      showMessage({
        title: 'Заказ принят!',
        text: `Добавим урок в «Мои материалы»${order.notifyByEmail ? ' и напишем вам на почту' : ''}. Обычно на это уходит до 24 часов. `
          + 'Если понадобится больше времени или появятся вопросы, напишем в чат поддержки.',
        sent: true,
      });
    } catch (error) {
      fail(error.message);
    } finally {
      sending = false;
      submitButton.disabled = false;
    }
  });

  [levelChoice, ageChoice].forEach(group => {
    Chips.pick(group, null);
    Chips.bind(group, () => fail(''));
  });
  wishes.addEventListener('input', () => { fail(''); updateExamples(); });
  dialog.addEventListener('close', updateExamples);
  dialog.querySelectorAll('[data-lesson-order-close]').forEach(button => button.addEventListener('click', () => dialog.close()));
  document.addEventListener('click', event => { if (event.target.closest('[data-lesson-order-open]')) open(); });
  window.LessonOrder = Object.freeze({ openWith });
  loadQuota();
})();
