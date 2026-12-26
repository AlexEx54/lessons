/* «Мои доски»: the teacher's free boards and their links. */
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const status = byId('boards-status'), retry = byId('boards-retry'), empty = byId('boards-empty'), grid = byId('boards-grid');
  const createButton = byId('boards-create'), heading = createButton.parentElement;
  const nameDialog = byId('boards-name-dialog'), nameInput = byId('boards-name-input');
  const confirmDialog = byId('boards-confirm-dialog');
  const menu = window.LessonCard.createMenu();
  const notify = message => window.AppShell.showToast(message);
  const day = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });
  const dayOfYear = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' });
  // A pen stroke across the picture of a board, so that neighbours do not look the same.
  const STROKES = [
    'M22 62c14-34 26-34 32-12s16 20 26 0 18-18 24-4 14 12 34-10',
    'M24 40c30-14 62-14 92-2M24 62c22-8 40-8 58-2',
    'M28 66 58 28l24 28 18-16 34 28',
    'M52 66c-22 0-22-28 0-28 3-22 36-24 42-4 24-8 34 32 10 32Z',
  ];
  let boards = [];

  // The year is shown only when it is not the current one.
  function formatDay(value) {
    const date = new Date(value);
    return (date.getFullYear() === new Date().getFullYear() ? day : dayOfYear).format(date);
  }

  // Every failure ends as an Error with words for the teacher.
  async function request(address, { method = 'GET', body, failure }) {
    let response;
    try {
      response = await fetch(`/api/boards${address}`, {
        method, cache: 'no-store',
        ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
    } catch { throw new Error(failure); }
    if (response.status === 401) window.location.href = '/login?next=/boards';
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || failure);
    return payload;
  }

  async function copyLink(board) {
    try {
      await window.CopyText.copyText(new URL(board.linkPath, window.location.origin).href);
      notify('Ссылка на доску скопирована.');
    } catch { notify('Не удалось скопировать ссылку.'); }
  }

  function element(tag, className, fields) {
    return Object.assign(document.createElement(tag), { className, ...fields });
  }

  function boardCard(board) {
    const card = element('article', 'board-card');
    const paper = element('div', 'board-card__paper');
    // The same board keeps its stroke wherever it moves in the list.
    const stroke = parseInt(board.id.slice(0, 4), 16) % STROKES.length;
    paper.dataset.ink = stroke;
    paper.innerHTML = `<svg viewBox="0 0 160 92" aria-hidden="true"><path d="${STROKES[stroke]}"/></svg>`;
    const title = element('h3');
    // The link covers the whole card, the buttons lie above it.
    title.append(element('a', 'board-card__open', { href: board.path, textContent: board.title }));
    const copy = element('button', 'page-action page-action--soft', { type: 'button', textContent: 'Скопировать ссылку' });
    copy.addEventListener('click', () => copyLink(board));
    card.append(paper, title, element('p', '', { textContent: `Изменена ${formatDay(board.updatedAt)}` }), copy);
    menu.addButton(card, () => [
      { label: 'Переименовать', onSelect: () => askName({ title: 'Переименовать доску', action: 'Сохранить', value: board.title, submit: name => rename(board, name) }) },
      { label: 'Сменить ссылку', onSelect: () => confirmAction({
        title: 'Сменить ссылку?', action: 'Сменить ссылку',
        text: `Старая ссылка на доску «${board.title}» перестанет работать, и все, кто открыл доску по ней, отключатся. Записи останутся.`,
        submit: () => replaceLink(board),
      }) },
      'separator',
      { label: 'Удалить', danger: true, onSelect: () => confirmAction({
        title: `Удалить доску «${board.title}»?`, action: 'Удалить доску',
        text: 'Все листы пропадут, а ссылка перестанет работать. Отменить удаление нельзя.',
        submit: () => remove(board),
      }) },
    ], 'Действия с доской');
    return card;
  }

  function render() {
    empty.hidden = boards.length > 0;
    const actions = empty.hidden ? heading : empty.querySelector('.page-empty');
    if (createButton.parentElement !== actions) actions.append(createButton);
    grid.hidden = !boards.length;
    grid.replaceChildren(...boards.map(boardCard));
    status.textContent = '';
  }

  async function load() {
    retry.hidden = true;
    status.textContent = 'Загружаем доски…';
    try {
      ({ boards } = await request('', { failure: 'Не удалось загрузить доски.' }));
      render();
    } catch (error) {
      status.textContent = error.message;
      retry.hidden = false;
    }
  }

  function replaceBoard(board) {
    boards = boards.map(item => item.id === board.id ? board : item);
    render();
  }

  async function create(title) {
    const { board } = await request('', { method: 'POST', body: { title }, failure: 'Не удалось создать доску.' });
    window.location.href = board.path;
  }
  async function rename(board, title) {
    replaceBoard((await request(`/${board.id}`, { method: 'PATCH', body: { title }, failure: 'Не удалось переименовать доску.' })).board);
  }
  async function replaceLink(board) {
    const { board: changed } = await request(`/${board.id}/link`, { method: 'POST', failure: 'Не удалось сменить ссылку.' });
    replaceBoard(changed);
    // Not copied here: after a request Safari no longer counts it as the teacher's own click.
    notify('Ссылка изменена. Скопируйте новую и отправьте ученику.');
  }
  async function remove(board) {
    await request(`/${board.id}`, { method: 'DELETE', failure: 'Не удалось удалить доску.' });
    boards = boards.filter(item => item.id !== board.id);
    render();
    notify(`Доска «${board.title}» удалена.`);
  }

  // A dialog closes when its action succeeds and shows the reason of a failure.
  function createDialog(dialog) {
    const errorNode = dialog.querySelector('.page-dialog__error'), close = dialog.querySelector('[data-close]');
    let action;
    dialog.querySelector('form').addEventListener('submit', async event => {
      event.preventDefault();
      const controls = [...dialog.querySelectorAll('button, input')];
      errorNode.textContent = '';
      controls.forEach(control => { control.disabled = true; });
      try {
        await action();
        dialog.close();
      } catch (error) {
        errorNode.textContent = error.message;
      } finally {
        controls.forEach(control => { control.disabled = false; });
      }
    });
    close.addEventListener('click', () => dialog.close());
    // A running request keeps its dialog open.
    dialog.addEventListener('cancel', event => { if (close.disabled) event.preventDefault(); });
    return submit => {
      action = submit;
      errorNode.textContent = '';
      dialog.showModal();
    };
  }
  const openName = createDialog(nameDialog), openConfirm = createDialog(confirmDialog);

  function askName({ title, action, value = '', submit }) {
    byId('boards-name-title').textContent = title;
    byId('boards-name-submit').textContent = action;
    nameInput.value = value;
    openName(() => {
      const name = nameInput.value.trim();
      if (!name) throw new Error('Введите название доски.');
      return submit(name);
    });
    nameInput.select();
  }
  function confirmAction({ title, text, action, submit }) {
    byId('boards-confirm-title').textContent = title;
    byId('boards-confirm-text').textContent = text;
    byId('boards-confirm-submit').textContent = action;
    openConfirm(submit);
    confirmDialog.querySelector('[data-close]').focus();
  }

  createButton.addEventListener('click', () => askName({ title: 'Новая доска', action: 'Создать', submit: create }));
  retry.addEventListener('click', load);
  // The browser may bring the page back from its cache after the teacher has drawn on a board.
  window.addEventListener('pageshow', event => { if (event.persisted) load(); });
  load();
})();
