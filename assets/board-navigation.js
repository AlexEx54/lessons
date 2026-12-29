/* Where the viewer is: the open sheet, the part of it in the frame and, in a class, the place the teacher shows.
   These depend on each other, so nobody else changes them. What is on the sheets does not matter here. */
(() => {
  'use strict';

  const { overlap, overview } = window.BoardGeometry;
  // One press on «+» or «−».
  const ZOOM_STEP = Math.SQRT2;
  const SIGHT_DELAY_MS = 250;

  // `place` is described in board.js. The board does its part of a move by these:
  //   onLeave()  — before another sheet opens;
  //   onChange() — another sheet is open and has to be drawn;
  //   onLook()   — the field has moved or changed its scale.
  function create({ frame, view, sync, place, role, send, notify, startsOnLast, onLeave, onChange, onLook }) {
    const teacher = role === 'teacher';
    const board = document.getElementById('board');
    const byId = id => document.getElementById('board-' + id);
    const count = byId('count'), prev = byId('prev'), next = byId('next'), gather = byId('gather'), lost = byId('lost');
    // The open sheet by its ID and its current place among the others.
    let openPage, index = startsOnLast ? Infinity : 0;
    // The sheet to open as soon as the board is read again, and the one the camera was set for.
    let requestedPage, shownPage;
    // The areas of the sheets the viewer has left, by their ID.
    const areas = new Map();
    // What the class was shown last and why the server refused to show it.
    let presentedView, presentError;
    // A page that has been connected knows its own view better than the server.
    let connectedBefore = false;
    let sightTimer;

    const page = () => sync.visible[index];
    const numberOf = pageId => sync.pages.findIndex(item => item.id === pageId) + 1;

    const camera = window.BoardCamera.create(frame, {
      onChange() {
        onLook();
        follower.refresh();
        watchSight();
      },
      onMove() {
        follower.leave();
        if (teacher) guide.moved();
      },
    });
    const guide = window.BoardFollow.createGuide({ camera, send, presented: () => !board.hidden && presentedView?.pageId === openPage && openPage });
    const follower = window.BoardFollow.createFollower({ frame, camera, button: byId('to-teacher'), openPage: () => openPage, numberOf });

    // Sheets before the open one may be gone. When it is gone itself, its place is taken by the next one or the last.
    function locate(loaded) {
      if (loaded && sync.ready && requestedPage) {
        openPage = requestedPage;
        requestedPage = null;
      }
      if (!sync.pages.length) return;
      const found = sync.pages.findIndex(item => item.id === openPage);
      index = found < 0 ? Math.max(Math.min(index, sync.pages.length - 1), 0) : found;
      openPage = sync.pages[index].id;
    }

    function select(pageIndex) {
      onLeave();
      requestedPage = null;
      index = pageIndex;
      openPage = sync.pages[index].id;
      onChange();
    }

    function turn(step) {
      follower.leave();
      select(index + step);
    }

    // Open this sheet now, or after the next reading when it is not known here yet.
    function request(pageId) {
      requestedPage = pageId;
      const target = sync.ready ? sync.pages.findIndex(item => item.id === pageId) : -1;
      if (target >= 0) select(target);
    }

    function showAll() {
      if (!page()) return;
      camera.fit(overview(page().objects.map(view.bounds)));
      if (teacher) guide.moved();
    }

    // A sheet opens where the teacher is or where it was left, for the first time it is shown whole.
    // Called when the sheet is drawn, a hidden one has no sizes and waits.
    function look() {
      if (!page() || board.hidden || page().id === shownPage) return;
      if (shownPage) areas.set(shownPage, camera.chosen);
      shownPage = page().id;
      const area = follower.areaOf(shownPage) ?? areas.get(shownPage);
      if (area) camera.fit(area);
      else showAll();
    }

    // Far from everything on the sheet the viewer is offered the way back. What the teacher sees is shown to the class.
    function watchSight() {
      sightTimer ??= window.setTimeout(() => {
        sightTimer = null;
        const boxes = (page()?.objects ?? []).map(view.bounds), area = camera.area();
        lost.hidden = !boxes.length || boxes.some(box => overlap(area, box));
        if (teacher) guide.cover(boxes);
      }, SIGHT_DELAY_MS);
    }

    const isPresented = ({ mode, pageId }) => pageId === presentedView?.pageId && mode === presentedView.mode;

    function present(reconnect = false) {
      if (!teacher || !sync.connected) return;
      presentError = null;
      if (place.mode === 'task') {
        presentedView = null;
        send({ type: 'board-view', mode: 'task' });
        return;
      }
      // The first sheet exists even before the board is read. New sheets wait until they are saved.
      const pageId = sync.ready ? page().id : 'first';
      if (sync.ready && !sync.isSaved(pageId)) return;
      const { mode } = place;
      const message = { type: 'board-view', mode, pageId };
      if (sync.ready) message.area = guide.area();
      if (reconnect && isPresented(message)) message.restore = true;
      if (send(message)) presentedView = { mode, pageId };
    }

    // The board has changed and is drawn again.
    function changed() {
      watchSight();
      // The class follows to a new sheet as soon as the server knows it.
      if (teacher && !board.hidden && sync.isSaved(page()?.id) && page().id !== presentedView?.pageId) present();
    }

    // The view of the class after the connection is back. Returns the view to open, if this page has to go there.
    function connect(shown) {
      // The page of a teacher that was opened again goes back to what the class is looking at.
      if (teacher && shown?.area && !connectedBefore) areas.set(shown.pageId, shown.area);
      // After a short loss of connection only what was missed is shown.
      const known = connectedBefore && (teacher || (shown && isPresented(shown)));
      connectedBefore = true;
      if (!teacher) {
        if (!known) follower.join();
        follower.move(shown ?? null);
      }
      if (!shown || known) return null;
      // The class already looks at it, there is nothing to present.
      presentedView = shown;
      return shown;
    }

    function update() {
      const pages = sync.pages.length;
      const title = pages ? `Лист ${index + 1} из ${pages}` : sync.loading ? 'Загрузка…' : 'Доска';
      if (count.textContent !== title) count.textContent = title;
      prev.disabled = !pages || !index;
      next.disabled = index + 1 >= pages;
      gather.disabled = !sync.connected;
      follower.refresh();
    }

    gather.hidden = !teacher;
    prev.addEventListener('click', () => turn(-1));
    next.addEventListener('click', () => turn(1));
    byId('zoom-out').addEventListener('click', () => camera.zoomBy(1 / ZOOM_STEP));
    byId('zoom-in').addEventListener('click', () => camera.zoomBy(ZOOM_STEP));
    for (const button of [byId('show-all'), lost]) button.addEventListener('click', () => { follower.leave(); showAll(); });
    byId('to-teacher').addEventListener('click', () => {
      follower.join();
      if (follower.pageId === openPage) follower.look();
      else select(numberOf(follower.pageId) - 1);
    });
    gather.addEventListener('click', () => {
      present();
      notify('Ученики видят то же место, что и вы.');
    });

    return { camera, page, locate, look, update, changed, request, present, connect,
      get index() { return index; },
      get pageId() { return openPage; },
      // Whether the board has to be read before the requested sheet can open.
      get isWaiting() { return Boolean(requestedPage); },
      get presentError() { return presentError; },
      // The next change adds this sheet.
      expect(pageId) { openPage = pageId; },
      closed() {
        requestedPage = null;
        present();
      },
      refused(error) { presentError = error; },
      // Tell the server again what the class was looking at.
      presentAgain(shared) { if (teacher && sync.ready && (!board.hidden || presentedView)) present(shared); },
      // The teacher shows the class another view, or closes the board when there is none.
      follow(shown) {
        presentedView = shown;
        follower.join();
        follower.move(shown);
      },
      // The teacher moves over the sheet, or is gone when there is no place.
      teacherAt: follower.move,
      // Whoever works on the board stays where the work is.
      stay: follower.leave,
      cover: guide.cover,
    };
  }

  window.BoardNavigation = { create };
})();
