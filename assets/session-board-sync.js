/* Keeps the board of one lesson in step with the server while several people change it.
   `saved` is the last confirmed state, `flight` is the batch waiting for its answer and `pages` is the state
   to be saved. Whatever differs between them is still to be sent, so there is no separate queue.
   The server puts the batches of all authors in one order. A batch of another author goes under the changes made
   here, which are then sent on top of it.
   `draft` lies above: a line being drawn or an object being dragged here, and `drafts` are those of the others.
   Everybody sees them at once, nobody keeps them.
   Finished changes are collected for a moment and saved together, until then the others see them as a draft too. */
(() => {
  'use strict';

  const { apply, advance, diff, validObject } = window.SessionBoardScene;
  // The lesson socket closes on a longer message.
  const MAX_MESSAGE_BYTES = 8192;
  // Quick strokes go together. What is still waiting here is lost when the teacher locks the board, so not for long.
  const SAVE_DELAY_MS = 300;
  // Save earlier when a draft would have little room left for the line being drawn.
  const MAX_WAITING_BYTES = MAX_MESSAGE_BYTES / 2;
  // The others see the author's hand about 20 times a second, a heavy line less often.
  const DRAFT_INTERVAL_MS = 50, DRAFT_BYTES_PER_MS = 50;
  // A viewer drops a draft that was never finished, for example when its author lost the connection.
  const DRAFT_LIFETIME_MS = 10000;
  const encoder = new TextEncoder();
  const bytes = value => encoder.encode(JSON.stringify(value)).length;

  const isPageChange = change => ['add-page', 'remove-page'].includes(change.kind);
  const targetId = change => change.objectId ?? change.object?.id;

  // `beforeLoad` lets the page put unfinished work into the board, `onChange` redraws it.
  function create({ sessionId, role, send, beforeLoad, onChange }) {
    let locked = false, connected = false, loading = null, readError = null, writeError = null;
    let saved = null, flight = null, pages = [], saveTimer = null;
    let draft = [], draftTimer = null, draftSize = 0, draftShown = false;
    // By the author: the changes and the timer that drops them.
    const drafts = new Map();

    // The lock is for the students only.
    const allowed = () => role === 'teacher' || !locked;
    const editable = () => Boolean(allowed() && connected && saved && !loading && !readError);
    const isSaved = pageId => Boolean(saved?.pages.some(page => page.id === pageId));
    // The board with the work of this page only, and as it looks with what the others are doing.
    const local = () => apply(pages, draft);
    const visible = () => apply(apply(pages, [...drafts.values()].flatMap(({ changes }) => changes)), draft);
    // A new label without words is not worth saving or showing yet.
    const sendable = change => change.kind !== 'put' || validObject(change.object);
    // The confirmed state together with the batch on its way.
    const sent = () => flight ? apply(saved.pages, flight.changes) : saved.pages;
    // What the server has not been told yet.
    const waiting = state => saved ? diff(sent(), state).filter(sendable) : [];
    const unsaved = () => Boolean(flight || waiting(local()).length);

    // Take a newer state of the server and keep the changes it does not know yet on top.
    function adopt(next) {
      const own = saved ? [...(flight?.changes ?? []), ...diff(sent(), pages)] : [];
      saved = next;
      pages = apply(next.pages, own);
    }

    // Save now, or right after the answer to the batch on its way.
    function flush() {
      window.clearTimeout(saveTimer);
      saveTimer = null;
      if (!editable() || writeError || flight) return;
      const batch = { type: 'board-edit', id: crypto.randomUUID(), changes: [] };
      let size = bytes(batch);
      // Any single change fits into a message, the rest waits for the answer.
      for (const change of diff(saved.pages, pages)) {
        size += bytes(change) + 1;
        if (size > MAX_MESSAGE_BYTES) break;
        batch.changes.push(change);
      }
      if (batch.changes.length && send(batch)) flight = { id: batch.id, changes: batch.changes };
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

    // Go back to what is saved.
    function dropUnsaved() {
      flight = null;
      writeError = null;
      draft = [];
      if (saved) pages = saved.pages;
    }

    // The server confirms every accepted batch before it tells about the lock, the rest is refused.
    function setLocked(value) {
      locked = value;
      if (locked) forgetDrafts();
      if (!allowed()) dropUnsaved();
    }

    function sendDraft() {
      draftTimer = null;
      if (!allowed() || !connected || !saved) return;
      const changes = waiting(local()).filter(change => !isPageChange(change) && isSaved(change.pageId));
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

    function forgetDraft(author) {
      window.clearTimeout(drafts.get(author)?.timer);
      drafts.delete(author);
    }
    const forgetDrafts = () => [...drafts.keys()].forEach(forgetDraft);

    function receiveDraft({ author, changes }) {
      if (loading || !saved) return;
      forgetDraft(author);
      if (changes.length) {
        const timer = window.setTimeout(() => { forgetDraft(author); onChange(); }, DRAFT_LIFETIME_MS);
        drafts.set(author, { changes, timer });
      }
      onChange();
    }

    function receiveChanged(message) {
      if (loading) { loading.updates.push(message); return; }
      if (!saved || readError) return;
      const updated = advance(saved, message);
      if (!updated) return load();
      if (updated === saved) return;
      adopt(updated);
      // Keep only what is still in somebody's hand.
      const written = new Set(message.changes.map(targetId));
      for (const item of drafts.values()) item.changes = item.changes.filter(change => !written.has(targetId(change)));
      onChange();
    }

    // The answer stands in the common order, so the own batch is received like any other.
    function receiveSaved({ revision }) {
      receiveChanged({ revision, changes: flight.changes });
      flight = null;
      if (!saveTimer) flush();
      onChange();
    }

    function receiveError({ error }) {
      flight = null;
      writeError = unsaved() ? error : null;
      onChange();
    }

    function receive(message) {
      if (message.type === 'board-changed') receiveChanged(message);
      else if (message.type === 'board-draft') receiveDraft(message);
      else if (flight?.id !== message.id) return;
      else if (message.type === 'board-saved') receiveSaved(message);
      else receiveError(message);
    }

    async function load() {
      const request = { controller: new AbortController(), updates: [] };
      loading = request;
      beforeLoad();
      draft = [];
      forgetDrafts();
      readError = null;
      onChange();
      try {
        const response = await fetch(`/api/sessions/${sessionId}/board?role=${role}`, { cache: 'no-store', signal: request.controller.signal });
        let snapshot = await response.json();
        if (request !== loading) return;
        if (!response.ok) throw new Error(snapshot.error);
        // A change can arrive over the socket before an older HTTP response.
        for (const message of request.updates) {
          snapshot = advance(snapshot, message);
          if (!snapshot) return load();
        }
        adopt(snapshot);
        writeError = null;
      } catch (error) {
        if (request !== loading) return;
        readError = error.message || 'Не удалось загрузить доску.';
      }
      loading = null;
      flush();
      onChange({ loaded: true });
    }

    return {
      edit, preview, flush, receive, load, allowed, editable, unsaved, isSaved,
      get locked() { return locked; },
      get pages() { return pages; },
      get local() { return local(); },
      get visible() { return visible(); },
      get ready() { return Boolean(saved); },
      get loading() { return Boolean(loading); },
      get connected() { return connected; },
      get readError() { return readError; },
      get writeError() { return writeError; },
      retry() {
        if (readError) return load();
        writeError = null;
        flush();
        onChange();
      },
      discard() {
        dropUnsaved();
        onChange();
      },
      lock(value) {
        setLocked(value);
        onChange();
      },
      connect(isLocked) {
        connected = true;
        setLocked(isLocked);
      },
      disconnect() {
        connected = false;
        // Its answer is lost. The changes are still in `pages`, the next load shows whether they were written.
        flight = null;
        loading?.controller.abort();
        loading = null;
      },
    };
  }

  window.SessionBoardSync = { create };
})();
