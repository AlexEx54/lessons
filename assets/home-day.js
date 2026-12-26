(() => {
  'use strict';

  // The home page of a teacher who has classes: the nearest sessions, the homework to grade and the ordered lesson.
  const MINUTE = 60 * 1000;
  const HOUR = 60 * MINUTE;
  const TICK_MS = 20 * 1000;
  const WORKS_SHOWN = 3;

  const byId = id => document.getElementById(id);
  const day = byId('day');
  const dayStatus = byId('day-status');
  const retry = byId('day-retry');
  const pair = byId('day-pair');
  const subtitle = document.querySelector('.welcome-row p');

  const format = options => {
    const formatter = new Intl.DateTimeFormat('ru', options);
    return date => formatter.format(date).replaceAll('.', '');
  };
  const timeOf = format({ hour: '2-digit', minute: '2-digit' });
  const dateOf = format({ day: 'numeric', month: 'long' });
  const shortDateOf = format({ weekday: 'short', day: 'numeric', month: 'short' });
  const weekdayOf = format({ weekday: 'long' });
  const capitalize = text => text[0].toUpperCase() + text.slice(1);

  const plurals = new Intl.PluralRules('ru');
  const count = (number, one, few, many) => `${number} ${{ one, few }[plurals.select(number)] ?? many}`;

  // How many calendar days ahead of today the date is, on the teacher's clock.
  function daysAhead(date) {
    const midnight = value => new Date(value.getFullYear(), value.getMonth(), value.getDate());
    return Math.round((midnight(date) - midnight(new Date())) / (24 * HOUR));
  }
  const dayName = date => ({ '-1': 'вчера', 0: 'сегодня', 1: 'завтра' })[daysAhead(date)];

  const profileOf = ({ level, ageLabel }) => `${level}, ${ageLabel.toLowerCase()}`;

  // Copies a template and gives access to its named places.
  function fromTemplate(name) {
    const node = byId(`day-${name}-template`).content.firstElementChild.cloneNode(true);
    const slot = key => node.querySelector(`[data-slot="${key}"]`);
    return {
      node,
      slot,
      write(texts) { for (const [key, text] of Object.entries(texts)) slot(key).textContent = text; },
    };
  }

  function greeting(hour) {
    if (hour < 5 || hour >= 18) return 'Добрый вечер';
    return hour < 12 ? 'Доброе утро' : 'Добрый день';
  }

  const isLive = session => Date.parse(session.scheduledAt) <= Date.now();

  function summary({ sessions, starts }) {
    if (sessions[0] && isLive(sessions[0])) return 'Занятие уже началось.';
    const today = starts.filter(start => daysAhead(new Date(start)) === 0).length;
    if (today) return `Сегодня впереди ${count(today, 'занятие', 'занятия', 'занятий')}.`;
    if (!sessions.length) return 'Можно спокойно подготовиться к следующим занятиям.';
    return daysAhead(new Date(sessions[0].scheduledAt)) === 1
      ? 'Следующее занятие уже завтра.'
      : 'Сегодня занятий нет, можно подготовиться к следующим.';
  }

  function timeLeft(session) {
    if (isLive(session)) return 'Идёт сейчас';
    const start = new Date(session.scheduledAt);
    const left = start - Date.now();
    if (left < HOUR) return `Через ${count(Math.ceil(left / MINUTE), 'минуту', 'минуты', 'минут')}`;
    if (daysAhead(start) === 0) return `Через ${count(Math.round(left / HOUR), 'час', 'часа', 'часов')}`;
    return capitalize(weekdayOf(start));
  }

  async function copyInvite({ invitePath }) {
    try {
      await window.CopyText.copyText(new URL(invitePath, location.origin).href);
      window.AppShell.showToast('Ссылка класса скопирована. Она всегда открывает ближайшее занятие.');
    } catch { window.AppShell.showToast('Не удалось скопировать ссылку.'); }
  }

  function nextSession(session) {
    const { node, slot, write } = fromTemplate('next');
    const start = new Date(session.scheduledAt);
    write({
      day: isLive(session) ? 'Началось в' : `${capitalize(dayName(start) ?? dateOf(start))} в`,
      time: timeOf(start),
      title: session.title,
      meta: [session.className, session.level, session.duration].join(', '),
      'invite-label': session.isGroup ? 'Ссылка для группы' : 'Ссылка для ученика',
    });
    slot('tag').id = 'day-tag';
    slot('open').href = session.path;
    slot('cover').src = session.cover;
    slot('invite').addEventListener('click', () => copyInvite(session));
    return node;
  }

  function laterSession(session) {
    const { node, slot, write } = fromTemplate('later');
    const start = new Date(session.scheduledAt);
    write({
      time: `${capitalize(dayName(start) ?? shortDateOf(start))}, ${timeOf(start)}`,
      student: session.className,
      title: session.title,
    });
    slot('time').dateTime = session.scheduledAt;
    slot('open').href = session.path;
    slot('cover').src = session.cover;
    return node;
  }

  const SVG = 'http://www.w3.org/2000/svg';
  // A piece of the dashed trail that leads to a stop from the previous one or, for the first stop, from the edge.
  function trailPiece(first) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', `trail${first ? ' trail--first' : ''}`);
    svg.setAttribute('viewBox', '0 0 100 60');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', first ? 'M0 8C45 -8 85 4 100 60' : 'M0 60C22 -8 78 -8 100 60');
    svg.append(path);
    return svg;
  }

  function laterSessions({ sessions, canSchedule }) {
    const stops = sessions.slice(1).map(laterSession);
    if (canSchedule) stops.push(fromTemplate('plan').node);
    stops.forEach((stop, index) => stop.prepend(trailPiece(index === 0)));
    if (!stops.length) return [];
    const list = document.createElement('ol');
    list.className = 'later';
    list.setAttribute('aria-label', 'Следующие занятия');
    list.append(...stops);
    return [list];
  }

  function freeDay({ canSchedule }) {
    const { node, write } = fromTemplate('free');
    write({ text: canSchedule
      ? 'Выберите урок и время. Ученик войдёт по постоянной ссылке своего класса.'
      : 'Библиотека и ваши классы по-прежнему доступны.' });
    if (!canSchedule) node.querySelector('[data-plan]').remove();
    return node;
  }

  function submittedAt(timestamp) {
    const date = new Date(timestamp);
    return `${dayName(date) ?? dateOf(date)} в ${timeOf(date)}`;
  }

  function homeworkRow(work) {
    const { node, slot, write } = fromTemplate('work');
    write({
      letter: work.student[0].toUpperCase(),
      student: work.className ? `${work.student}, ${work.className}` : work.student,
      lesson: `${work.title}, ${submittedAt(work.submittedAt)}`,
    });
    slot('open').href = work.path;
    return node;
  }

  function homeworkCard(works) {
    const { node, slot, write } = fromTemplate('homework');
    const rows = works.map(homeworkRow);
    write({ count: works.length, text: works.length === 1 ? 'Ученик ждёт вашу оценку.' : 'Ученики ждут вашу оценку.' });
    slot('works').append(...rows);
    if (works.length === 1) {
      slot('quote').textContent = works[0].text;
      slot('quote').hidden = false;
    }
    // Hiding a single row would only put a button in its place.
    const hidden = rows.length > WORKS_SHOWN + 1 ? rows.slice(WORKS_SHOWN) : [];
    if (hidden.length) {
      const more = slot('more');
      more.textContent = `Показать ещё ${hidden.length}`;
      more.hidden = false;
      hidden.forEach(row => { row.hidden = true; });
      more.addEventListener('click', () => {
        hidden.forEach(row => { row.hidden = false; });
        more.remove();
        hidden[0].querySelector('a').focus();
      });
    }
    return node;
  }

  function readyOrder({ ready, inWork }) {
    const { node, slot, write } = fromTemplate('order-ready');
    const others = inWork ? ` Готовим ещё ${count(inWork, 'урок', 'урока', 'уроков')}.` : '';
    write({ title: ready.title, profile: `${profileOf(ready)}. Уже в «Моих материалах».${others}` });
    slot('cover').src = ready.cover;
    slot('open').href = ready.path;
    return node;
  }

  function orderInWork({ inWork, latest }, canSchedule) {
    const { node, write } = fromTemplate('order-busy');
    write({
      heading: inWork === 1 ? 'Готовим ваш урок' : `Готовим ${count(inWork, 'урок', 'урока', 'уроков')}`,
      profile: profileOf(latest),
      wishes: latest.wishes,
    });
    if (!canSchedule) node.querySelector('[data-lesson-order-open]').remove();
    return node;
  }

  // Admins have no orders; without a subscription a teacher sees only the ones made before.
  function orderCard({ order, canSchedule }) {
    if (order?.ready) return readyOrder(order);
    if (order?.inWork) return orderInWork(order, canSchedule);
    return order && canSchedule ? fromTemplate('order-idle').node : null;
  }

  let data = null;
  let shown = '';

  // Runs again and again as time passes, but rebuilds the page only when it says something new.
  function render() {
    const [next] = data.sessions;
    byId('welcome-greeting').textContent = greeting(new Date().getHours());
    subtitle.textContent = summary(data);
    const state = JSON.stringify([data, Boolean(next) && isLive(next), new Date().toDateString()]);
    if (state !== shown) {
      shown = state;
      day.replaceChildren(...(next ? [nextSession(next), ...laterSessions(data)] : [freeDay(data)]));
      const cards = [data.homework.length ? homeworkCard(data.homework) : null, orderCard(data)].filter(Boolean);
      pair.replaceChildren(...cards);
      pair.hidden = !cards.length;
      pair.classList.toggle('pair--one', cards.length === 1);
    }
    if (!next) return;
    const tag = byId('day-tag');
    tag.textContent = timeLeft(next);
    tag.classList.toggle('tag--live', isLive(next));
  }

  let request = null;

  async function load() {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    try {
      const response = await fetch('/api/home-day', { cache: 'no-store', signal });
      if (response.status === 401) { location.href = '/login?next=/app'; return; }
      if (!response.ok) throw new Error('Cannot load the day');
      data = await response.json();
      if (signal.aborted) return;
      render();
    } catch {
      // What is already on the page stays; the next visit to it asks again.
      if (signal.aborted || data) return;
      dayStatus.querySelector('p').textContent = 'Не удалось загрузить занятия.';
      retry.hidden = false;
    }
    day.removeAttribute('aria-busy');
  }

  // The session is over, or the one after it has begun: the server tells which sessions are left.
  function isOutdated({ sessions: [next, following] }) {
    return Boolean(next) && (Date.parse(next.endsAt) <= Date.now() || Boolean(following && isLive(following)));
  }

  function tick() {
    if (!data || document.hidden) return;
    if (isOutdated(data)) load();
    else render();
  }

  retry.addEventListener('click', () => {
    dayStatus.querySelector('p').textContent = 'Загружаем занятия…';
    retry.hidden = true;
    load();
  });
  document.addEventListener('click', event => {
    if (event.target.closest('[data-plan]')) window.ClassModal.open({ onCreated: load });
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  document.addEventListener('lesson-order:placed', load);
  window.addEventListener('pageshow', event => { if (event.persisted) load(); });
  setInterval(tick, TICK_MS);
  load();
})();
