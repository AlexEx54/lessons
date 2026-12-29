/* The requests of «Копилка» of one class. Every failure ends as an Error with words for the reader and,
   if the server answered, its `status`. */
(() => {
  'use strict';

  const { dayOf } = window.StashKit;
  const { firstProgress } = window.StashRules;
  const LOAD_FAILED = 'Не удалось открыть копилку.', SAVE_FAILED = 'Не удалось сохранить. Проверьте связь и попробуйте ещё раз.';

  // The server keeps no progress for a new word: its first day depends on the calendar of this device.
  const withFirstDay = card => card.progress === null ? { ...card, progress: firstProgress(dayOf(card.createdAt)) } : card;

  // `sessionId` is the lesson the page shows, if any: new cards are marked with it.
  function connect({ classId, role, sessionId }) {
    const address = (path = '', query = {}) => `/api/classes/${classId}/stash${path}?${new URLSearchParams({ role, ...query })}`;

    async function request(url, { method = 'GET', body, failure = SAVE_FAILED } = {}) {
      let response;
      try {
        response = await fetch(url, { method, cache: 'no-store',
          // The browser itself names the type of a form.
          ...(body instanceof FormData ? { body }
            : body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
      } catch { throw new Error(failure); }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(payload.error || failure), { status: response.status });
      return payload;
    }

    return {
      async load() {
        const stash = await request(address(), { failure: LOAD_FAILED });
        return { ...stash, cards: stash.cards.map(withFirstDay) };
      },
      setLock: locked => request(address(), { method: 'PATCH', body: { locked } }),
      add: cards => request(address(), { method: 'POST', body: { cards, sessionId } }),
      addPicture({ text, note }, file) {
        const body = new FormData();
        body.append('text', text);
        body.append('note', note);
        body.append('picture', file);
        return request(address('/pictures', sessionId ? { session: sessionId } : {}), { method: 'POST', body });
      },
      change: (id, fields) => request(address(`/${id}`), { method: 'PATCH', body: fields }),
      remove: ids => request(address(), { method: 'DELETE', body: { ids } }),
      answer: (id, remembered, day) => request(address(`/${id}/answer`), { method: 'POST', body: { remembered, day } }),
      pictureUrl: name => address(`/pictures/${name}`),
    };
  }

  window.StashApi = { connect };
})();
