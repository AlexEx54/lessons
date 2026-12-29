/* Looking at the same place. The teacher's page tells the class which part of the sheet it shows. A student's page goes
   along until the student moves the field or works on it, and then offers the way back.
   A new sheet or the button «Собрать всех здесь» brings everybody, see `present` in board.js. */
(() => {
  'use strict';

  const { inside, overlap } = window.BoardGeometry;
  // The class gets the moves of the teacher 10 times a second, board.css smooths them out.
  const SEND_INTERVAL_MS = 100;

  // A student who sees this much of the teacher's screen has not gone away: up to a quarter is out of sight on any side.
  const heart = ({ x, y, w, h }) => ({ x: x + w / 4, y: y + h / 4, w: w / 2, h: h / 2 });

  // The teacher's side. `presented()` is the ID of the sheet on the screen, if the class was shown it.
  function createGuide({ camera, send, presented }) {
    let told, timer;

    // What the class should see. The empty space around it would only make the words smaller on a phone.
    function area() {
      told = camera.chosen;
      const [x, y, w, h] = [told.x, told.y, told.w, told.h].map(Math.round);
      return { x, y, w, h };
    }

    return { area,
      // The space around is not empty any more when one of these boxes lies there. Then the class has to see it too.
      cover(boxes) {
        const { chosen } = camera, all = camera.area();
        if (!presented() || inside(chosen, all)) return;
        if (boxes.some(box => overlap(all, box) && !inside(chosen, box))) camera.chooseAll();
      },
      moved() {
        timer ??= window.setTimeout(() => {
          timer = null;
          const pageId = presented();
          if (pageId && camera.chosen !== told) send({ type: 'board-area', pageId, area: area() });
        }, SEND_INTERVAL_MS);
      } };
  }

  // The side of a student. `openPage()` is the ID of the sheet on the screen and `numberOf` tells the number of a sheet.
  function createFollower({ frame, camera, button, openPage, numberOf }) {
    // The sheet of the teacher and the visible part of it, while the teacher is here.
    let place = null, following = true;

    const isOn = pageId => Boolean(place) && place.pageId === pageId;
    const areaOf = pageId => following && isOn(pageId) ? place.area : undefined;

    function refresh() {
      const number = place && numberOf(place.pageId);
      const here = isOn(openPage());
      const inSight = here && (following || !place.area || inside(camera.area(), heart(place.area)));
      button.hidden = !number || inSight;
      if (!button.hidden) button.textContent = here ? 'К учителю' : `К учителю на лист ${number}`;
      frame.classList.toggle('board-following', following && here);
    }

    function look() {
      const area = areaOf(openPage());
      if (area) camera.fit(area);
      refresh();
    }

    return { refresh, areaOf, look,
      get pageId() { return place?.pageId; },
      // The teacher shows another place, or is gone when there is none.
      move(next) {
        place = next;
        look();
      },
      join() { following = true; },
      leave() {
        if (!following) return;
        following = false;
        refresh();
      } };
  }

  window.BoardFollow = { createGuide, createFollower };
})();
