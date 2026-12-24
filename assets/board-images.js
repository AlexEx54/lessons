/* Pictures from a file, the clipboard or dropped on the sheet. */
(() => {
  'use strict';

  const { WIDTH, HEIGHT, newId } = window.BoardScene;
  const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  // The server keeps at most this side and refuses files over 5 MB.
  const MAX_SIDE = 1600, MAX_BYTES = 4 * 1024 * 1024;
  // A new picture leaves room for writing next to it.
  const ROOM = { w: 640, h: 560 };

  function toBlob(canvas) {
    return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  }

  // Phone photos are made smaller here, everything else is sent as is.
  async function prepare(file) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); }
    catch { throw new Error('Не удалось прочитать картинку. Подойдут JPEG, PNG и WebP.'); }
    const { width, height } = bitmap;
    let body = file;
    if (!TYPES.includes(file.type) || file.size > MAX_BYTES) {
      const scale = Math.min(MAX_SIDE / Math.max(width, height), 1);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const paint = canvas.getContext('2d');
      // JPEG would turn transparent places black.
      paint.fillStyle = 'white';
      paint.fillRect(0, 0, canvas.width, canvas.height);
      paint.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      body = await toBlob(canvas);
    }
    bitmap.close();
    return { body, width, height };
  }

  function create({ url, button, input, desk, allowed }) {
    let loading = 0;

    async function upload(file) {
      const { body, width, height } = await prepare(file);
      let response;
      try {
        response = await fetch(url, {
          method: 'POST', headers: { 'Content-Type': body.type }, body });
      } catch { throw new Error('Картинка не отправлена: нет связи. Попробуйте ещё раз.'); }
      const { asset, error } = await response.json().catch(() => ({}));
      if (!asset) throw new Error(error || 'Не удалось добавить картинку. Попробуйте ещё раз.');
      return { asset, width, height };
    }

    // The picture goes to the sheet that was open when it was chosen.
    // Without a point it takes a free place there.
    async function add(files, point) {
      if (!allowed) { desk.notify('Картинки на эту доску добавляет преподаватель.'); return; }
      const pictures = [...files].filter(file => file.type.startsWith('image/'));
      if (!pictures.length) { desk.notify('Сюда можно добавить только картинки.'); return; }
      const pageId = desk.pageId();
      button.classList.toggle('board-busy', ++loading > 0);
      try {
        for (const [index, file] of pictures.entries()) {
          const { asset, width, height } = await upload(file);
          const scale = Math.min(ROOM.w / width, ROOM.h / height, 1);
          const w = Math.max(Math.round(width * scale), 40), h = Math.max(Math.round(height * scale), 40);
          const place = point ? {
            x: Math.round(Math.min(Math.max(point.x - w / 2 + index * 40, 0), WIDTH - w)),
            y: Math.round(Math.min(Math.max(point.y - h / 2 + index * 40, 0), HEIGHT - h)),
          } : desk.freePlace({ w, h }, pageId);
          desk.place({ id: newId(), kind: 'image', asset, ...place, w, h }, pageId);
        }
      } catch (error) {
        desk.notify(error.message);
      } finally {
        button.classList.toggle('board-busy', --loading > 0);
      }
    }

    button.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      if (input.files.length) add(input.files);
      input.value = '';
    });
    return { add };
  }

  window.BoardImages = { create };
})();
