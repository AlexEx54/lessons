/* Keeps the board of one lesson in step with the server.
   `saved` is the last confirmed state, `flight` is the batch waiting for its answer and `pages` is the state
   to be saved. Whatever differs between them is still to be sent, so there is no separate queue.
   `draft` lies on top: a line being drawn or an object being dragged. The class sees it at once, nobody keeps it.
   Finished changes are collected for a moment and saved together, until then the class sees them as a draft too. */
(() => {
  'use strict';

  const { apply, advance, diff, validObject } = window.SessionBoardScene;
  // The lesson socket closes on a longer message.
  const MAX_MESSAGE_BYTES = 8192;
  // The server writes the whole board every time, so a few strokes cost as much as one.
  const SAVE_DELAY_MS = 1000;
  // Save earlier when a draft would have little room left for the line being drawn.
  const MAX_WAITING_BYTES = MAX_MESSAGE_BYTES / 2;
  // The class sees the teacher's hand about 20 times a second, a heavy line less often.
  const DRAFT_INTERVAL_MS = 50, DRAFT_BYTES_PER_MS = 50;
  // A viewer drops a draft that was never finished, for example when the teacher lost the connection.
  const DRAFT_LIFETIME_MS = 10000;
  const encoder = new TextEncoder();
  const bytes = value => encoder.encode(JSON.stringify(value)).length;

  const isPageChange = change => ['add-page', 'remove-page'].includes(change.kind);
  const targetId = change => change.objectId ?? change.object?.id;

  // `beforeLoad` lets the page put unfinished work into the board, `onChange` redraws it.
  function create({ sessionId, role, send, beforeLoad, onChange }) {
    const teacher = role === 'teacher';
    let connected = false, loading = null, conflict = false, readError = null, writeError = null;
    let saved = null, flight = null, pages = [], saveTimer = null;
    let draft = [], draftTimer = null, draftSize = 0, draftShown = false;

    const editable = () => Boolean(teacher && connected && saved && !loading && !readError && !conflict);
    const isSaved = pageId => Boolean(saved?.pages.some(page => page.id === pageId));
    const visible = () => apply(pages, draft);
    // A new label without words is not worth saving or showing yet.
    const sendable = change => change.kind !== 'put' || validObject(change.object);
    // What the server has not been told yet.
    const waiting = state => saved ? diff((flight ?? saved).pages, state).filter(sendable) : [];
    const unsaved = () => Boolean(flight || waiting(visible()).length);

    // Save now, or right after the answer to the batch on its way.
    function flush() {
      window.clearTimeout(saveTimer);
      saveTimer = null;
      if (!editable() || writeError || flight) return;
      const batch = { type: 'board-edit', id: crypto.randomUUID(), expectedRevision: saved.revision, changes: [] };
      let size = bytes(batch);
      // Any single change fits into a message, the rest waits for the answer.
      for (const change of diff(saved.pages, pages)) {
        size += bytes(change) + 1;
        if (size > MAX_MESSAGE_BYTES) break;
        batch.changes.push(change);
      }
      if (batch.changes.length && send(batch)) flight = { id: batch.id, pages: apply(saved.pages, batch.changes) };
    }

    // The class can open a new sheet only after it is saved, so sheets do not wait.
    function scheduleSave() {
      const changes = waiting(pages);
      if (changes.some(isPageChange) || bytes(changes) > MAX_WAITING_BYTES) flush();
      else saveTimer ??= window.setTimeout(flush, SAVE_DELAY_MS);
    }

    function edit(changes) {
      pages = apply(pages, changes);
      draft = [];
      writeError = null;
      scheduleSave();
      scheduleDraft();
      onChange();
    }

    function sendDraft() {
      draftTimer = null;
      if (!connected || !saved) return;
      const changes = waiting(visible()).filter(change => !isPageChange(change) && isSaved(change.pageId));
      if (!changes.length && !draftShown) return;
      const message = { type: 'board-draft', changes };
      draftSize = bytes(message);
      if (draftSize <= MAX_MESSAGE_BYTES && send(message)) draftShown = changes.length > 0;
    }

    function scheduleDraft() {
      draftTimer ??= window.setTimeout(sendDraft, DRAFT_INTERVAL_MS + draftSize / DRAFT_BYTES_PER_MS);
    }

    function preview(changes) {
      draft = changes;
      scheduleDraft();
      onChange();
    }

    function receiveDraft({ changes }) {
      if (loading || !saved) return;
      draft = changes;
      window.clearTimeout(draftTimer);
      draftTimer = window.setTimeout(() => { draft = []; onChange(); }, DRAFT_LIFETIME_MS);
      onChange();
    }

    function receiveSaved({ revision }) {
      saved = { revision, pages: flight.pages };
      flight = null;
      if (!saveTimer) flush();
      onChange();
    }

    function receiveError(message) {
      if (message.conflict) return load();
      flight = null;
      writeError = unsaved() ? message.error : null;
      onChange();
    }

    function receiveChanged(message) {
      if (loading) { loading.updates.push(message); return; }
      if (!saved || readError) return;
      const updated = advance(saved, message);
      if (!updated) return load();
      if (updated === saved) return;
      saved = updated;
      pages = saved.pages;
      // Keep only what is still in the teacher's hand.
      const written = new Set(message.changes.map(targetId));
      draft = draft.filter(change => !written.has(targetId(change)));
      onChange();
    }

    function receive(message) {
      if (message.type === 'board-changed') receiveChanged(message);
      else if (message.type === 'board-draft') receiveDraft(message);
      else if (flight?.id !== message.id) return;
      else if (message.type === 'board-saved') receiveSaved(message);
      else receiveError(message);
    }

    // Decide what the fresh snapshot means for the changes that are not saved yet.
    function accept(snapshot, discard) {
      const keep = !discard && unsaved();
      if (keep && snapshot.revision !== saved.revision) {
        // The answer can be lost after the batch was written. Accept it only if the entire state matches.
        const written = flight && snapshot.revision === saved.revision + 1 &&
          JSON.stringify(snapshot.pages) === JSON.stringify(flight.pages);
        if (!written) { conflict = true; return; }
      }
      saved = snapshot;
      flight = null;
      conflict = false;
      writeError = null;
      if (!keep) pages = saved.pages;
    }

    async function load(discard = false) {
      const request = { controller: new AbortController(), updates: [] };
      loading = request;
      beforeLoad();
      draft = [];
      readError = null;
      onChange();
      try {
        const response = await fetch(`/api/sessions/${sessionId}/board?role=${role}`, { cache: 'no-store', signal: request.controller.signal });
        let snapshot = await response.json();
        if (request !== loading) return;
        if (!response.ok) throw new Error(snapshot.error);
        // A change can reach a viewer over the socket before an older HTTP response arrives.
        for (const message of request.updates) {
          snapshot = advance(snapshot, message);
          if (!snapshot) return load();
        }
        accept(snapshot, discard);
      } catch (error) {
        if (request !== loading) return;
        readError = error.message || 'Не удалось загрузить доску.';
      }
      loading = null;
      flush();
      onChange({ loaded: true });
    }

    return {
      edit, preview, flush, receive, load, editable, unsaved, isSaved,
      get pages() { return pages; },
      get visible() { return visible(); },
      get ready() { return Boolean(saved); },
      get loading() { return Boolean(loading); },
      get connected() { return connected; },
      get conflict() { return conflict; },
      get readError() { return readError; },
      get writeError() { return writeError; },
      retry() {
        if (readError) return load();
        writeError = null;
        flush();
        onChange();
      },
      connect() { connected = true; },
      disconnect() {
        connected = false;
        loading?.controller.abort();
        loading = null;
      },
    };
  }

  window.SessionBoardSync = { create };
})();
