(function initItemPicturesEditor(root) {
  'use strict';
  // Draft only: the list where the pictures of a word game are put in by hand, one row per word,
  // while the game above it goes on. `onUpload` and `onDelete` of the game's options return the saved
  // component; `onPictures(items)` hands its items over, as one file can stand for several words.
  function renderItemPicturesEditor(doc, component, { onUpload, onDelete, onMessage }, onPictures) {
    const { items } = component;
    const el = (tag, name, text) => {
      const node = doc.createElement(tag);
      if (name) node.className = `item-pictures__${name}`;
      if (text != null) node.textContent = text;
      if (tag === 'button') node.type = 'button';
      return node;
    };
    const box = el('div'), list = el('ol', 'list');
    box.className = 'item-pictures';
    box.append(el('h3', 'title', 'Картинки к словам'), list);
    const notify = message => onMessage?.(message);
    const pictures = new Map(items.map(item => [item.id, item.imageSrc]));
    let saving = false;
    const rows = items.map((item, index) => {
      const row = el('li', 'row'), picture = el('span', 'picture'), text = el('div', 'text');
      const copy = el('button', 'action', 'Скопировать промт');
      const upload = el('button', 'action'), remove = el('button', 'action', 'Удалить');
      remove.classList.add('item-pictures__action--remove');
      const input = el('input'); input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp'; input.hidden = true;
      const actions = el('div', 'actions');
      text.append(el('strong', 'word', item.word), el('p', 'prompt', item.imagePrompt));
      actions.append(copy, upload, remove, input);
      row.append(picture, text, actions);
      list.append(row);
      copy.addEventListener('click', async () => {
        try {
          await root.navigator.clipboard.writeText(item.imagePrompt);
          notify('Промт скопирован.');
        } catch {
          notify('Не удалось скопировать промт.');
        }
      });
      upload.addEventListener('click', () => input.click());
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        input.value = '';
        if (file) save(() => onUpload(file, component.id, item.id));
      });
      remove.addEventListener('click', () => {
        if (typeof root.confirm === 'function' && !root.confirm(`Удалить картинку к слову «${item.word}»?`)) return;
        save(() => onDelete(component.id, item.id));
      });
      return { id: item.id, number: index + 1, picture, upload, remove, buttons: [copy, upload, remove] };
    });
    function paint() {
      box.setAttribute('aria-busy', String(saving));
      for (const { id, number, picture, upload, remove, buttons } of rows) {
        const src = pictures.get(id), image = src ? el('img') : null;
        if (image) { image.src = src; image.alt = `Picture ${number}`; }
        picture.replaceChildren(image || doc.createTextNode(String(number)));
        picture.classList.toggle('item-pictures__picture--empty', !image);
        upload.textContent = src ? 'Заменить' : 'Загрузить';
        remove.hidden = !src || typeof onDelete !== 'function';
        for (const button of buttons) button.disabled = saving;
      }
    }
    async function save(change) {
      if (saving) return;
      saving = true; paint();
      try {
        const saved = await change();
        for (const { id, imageSrc } of saved.items) pictures.set(id, imageSrc);
        onPictures(saved.items);
      } catch {
        // The editor has already shown the error.
      } finally {
        saving = false; paint();
      }
    }
    paint();
    return box;
  }
  const api = { renderItemPicturesEditor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ItemPicturesEditor = api;
})(typeof window !== 'undefined' ? window : globalThis);
