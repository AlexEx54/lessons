(() => {
  'use strict';

  const MOBILE_QUERY = '(max-width: 860px)';
  const body = document.body;
  const sidebar = document.getElementById('sidebar');
  const menuButton = document.getElementById('menu-button');
  const navOverlay = document.getElementById('nav-overlay');
  const toast = document.getElementById('toast');
  const mobileMedia = window.matchMedia(MOBILE_QUERY);
  const profileButton = document.getElementById('profile-button');
  const mobileProfileButton = document.getElementById('mobile-profile-button');
  const profileMenu = document.getElementById('profile-menu');
  const mobileProfileMenu = document.getElementById('mobile-profile-menu');
  const notificationsButton = document.getElementById('notifications-button');
  const notificationsPanel = document.getElementById('notifications-panel');
  const mobileNotificationsButton = document.getElementById('mobile-notifications-button');
  const mobileNotificationsPanel = document.getElementById('mobile-notifications-panel');
  const headerMenus = [
    [profileButton, profileMenu],
    [mobileProfileButton, mobileProfileMenu],
    [notificationsButton, notificationsPanel],
    [mobileNotificationsButton, mobileNotificationsPanel],
  ].filter(([button, menu]) => button && menu);
  const logoutButton = document.getElementById('logout-button');
  const mobileLogoutButton = document.getElementById('mobile-logout-button');
  const newLessonModal = document.getElementById('new-lesson-modal');
  const newLessonDialog = newLessonModal?.querySelector('.new-lesson-dialog');
  const newLessonInputs = newLessonModal?.querySelector('[data-new-lesson-inputs]');
  const newLessonWishes = document.getElementById('new-lesson-wishes');
  const newLessonSynthetic = document.getElementById('new-lesson-synthetic');
  const createLessonDraftButton = newLessonModal?.querySelector('[data-create-lesson-draft]');
  const newLessonSelects = newLessonModal
    ? [...newLessonModal.querySelectorAll('[data-new-lesson-select]')].map(container => ({
      container,
      trigger: container.querySelector('.new-lesson-select__trigger'),
      list: container.querySelector('.new-lesson-select__list'),
      value: container.querySelector('.new-lesson-select__value'),
      input: container.querySelector('input[type="hidden"]'),
      get options() { return [...container.querySelectorAll('.new-lesson-select__option')]; },
    }))
    : [];
  const newLessonSelectInput = newLessonModal?.querySelector('[data-new-lesson-template-value]');
  const newLessonTemplateSelect = newLessonSelects.find(select => select.input === newLessonSelectInput);
  const newLessonModelInput = newLessonModal?.querySelector('[data-new-lesson-model-value]');
  const newLessonChoiceGroups = newLessonModal
    ? [...newLessonModal.querySelectorAll('[data-new-lesson-choice-group]')]
    : [];
  let toastTimer = null;
  let newLessonReturnFocus = null;
  let newLessonTemplates = [];
  // What was typed, by input name: it survives switching templates and reopening the modal.
  const newLessonInputValues = new Map();

  function showToast(message) {
    if (!message) return;
    toast.textContent = message;
    toast.classList.add('toast--visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('toast--visible'), 2800);
  }

  function setMobileAccessibility(open) {
    if (!mobileMedia.matches) {
      sidebar.inert = false;
      sidebar.removeAttribute('aria-hidden');
      navOverlay.setAttribute('aria-hidden', 'true');
      return;
    }

    sidebar.inert = !open;
    sidebar.setAttribute('aria-hidden', String(!open));
    navOverlay.setAttribute('aria-hidden', String(!open));
  }

  function closeNavigation({ restoreFocus = true } = {}) {
    const wasOpen = body.classList.contains('nav-open');
    body.classList.remove('nav-open');
    menuButton.setAttribute('aria-expanded', 'false');
    menuButton.setAttribute('aria-label', 'Открыть меню');
    setMobileAccessibility(false);
    if (restoreFocus && wasOpen && mobileMedia.matches) menuButton.focus();
  }

  function openNavigation() {
    if (!mobileMedia.matches) return;
    body.classList.add('nav-open');
    menuButton.setAttribute('aria-expanded', 'true');
    menuButton.setAttribute('aria-label', 'Закрыть меню');
    setMobileAccessibility(true);
    const focusTarget = sidebar.querySelector('[aria-current="page"]') || sidebar.querySelector('a[href], button');
    window.requestAnimationFrame(() => focusTarget?.focus());
  }

  function toggleNavigation() {
    if (body.classList.contains('nav-open')) closeNavigation();
    else openNavigation();
  }

  function keepFocusInsideSidebar(event) {
    if (event.key !== 'Tab' || !mobileMedia.matches || !body.classList.contains('nav-open')) return;
    const focusable = [...sidebar.querySelectorAll('a[href], button:not([disabled])')];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function syncViewportState() {
    closeNavigation({ restoreFocus: false });
    setMobileAccessibility(false);
  }

  function getOpenHeaderMenu() {
    return headerMenus.find(([, menu]) => !menu.hidden) || null;
  }

  function closeHeaderMenus() {
    headerMenus.forEach(([button, menu]) => {
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    });
  }

  function toggleHeaderMenu(button, menu) {
    const willOpen = menu.hidden;
    closeHeaderMenus();
    menu.hidden = !willOpen;
    button.setAttribute('aria-expanded', String(willOpen));
  }

  function getOpenNewLessonSelect() {
    return newLessonSelects.find(select => select.container.classList.contains('new-lesson-select--open')) || null;
  }

  function isNewLessonSelectOpen() {
    return Boolean(getOpenNewLessonSelect());
  }

  function closeNewLessonSelect({ restoreFocus = false } = {}) {
    const select = getOpenNewLessonSelect();
    if (!select) return;
    select.container.classList.remove('new-lesson-select--open');
    select.trigger?.setAttribute('aria-expanded', 'false');
    select.list?.setAttribute('hidden', '');
    if (restoreFocus) select.trigger?.focus();
  }

  function openNewLessonSelect(select) {
    if (!select?.trigger || !select.list) return;
    closeNewLessonSelect();
    select.container.classList.add('new-lesson-select--open');
    select.trigger.setAttribute('aria-expanded', 'true');
    select.list.removeAttribute('hidden');
    const selected = select.options.find(option => option.getAttribute('aria-selected') === 'true')
      || select.options[0];
    window.requestAnimationFrame(() => selected?.focus());
  }

  function toggleNewLessonSelect(select) {
    if (select.container.classList.contains('new-lesson-select--open')) {
      closeNewLessonSelect({ restoreFocus: true });
    } else {
      openNewLessonSelect(select);
    }
  }

  function selectNewLessonOption(select, option) {
    if (!option || !select.value || !select.input) return;
    const value = option.dataset.value || '';
    const label = option.textContent.trim();
    select.options.forEach(item => {
      item.setAttribute('aria-selected', String(item === option));
    });
    select.value.textContent = label;
    select.input.value = value;
    if (select === newLessonTemplateSelect) renderNewLessonInputs();
    closeNewLessonSelect({ restoreFocus: true });
  }

  function selectedNewLessonTemplate() {
    return newLessonTemplates.find(template => template.id === newLessonSelectInput?.value) || null;
  }

  // The topic comes first, then required fields, then optional ones, each in template order.
  function orderedNewLessonInputs(inputs) {
    const rank = ([name, input]) => (name === 'topic' ? 0 : input.optional ? 2 : 1);
    return Object.entries(inputs).sort((a, b) => rank(a) - rank(b));
  }

  function newLessonInputPlaceholder(input, inputs) {
    if (input.placeholder) return input.placeholder;
    if (!input.optional) return '';
    const fallback = inputs[input.fallback];
    return fallback ? `Необязательно — по умолчанию «${fallback.label}»` : 'Необязательно';
  }

  // Rebuilds the fields for the chosen template; a field being typed in keeps focus and caret.
  function renderNewLessonInputs() {
    const template = selectedNewLessonTemplate();
    if (!newLessonInputs || !template) return;
    const active = newLessonInputs.contains(document.activeElement) ? document.activeElement : null;
    newLessonInputs.replaceChildren(...orderedNewLessonInputs(template.inputs).map(([name, input]) => {
      const label = document.createElement('label');
      label.className = 'new-lesson-field';
      label.htmlFor = `new-lesson-input-${name}`;
      const caption = document.createElement('span');
      caption.textContent = input.label;
      const field = document.createElement('input');
      Object.assign(field, {
        id: label.htmlFor,
        name,
        type: 'text',
        autocomplete: 'off',
        maxLength: 120,
        required: !input.optional,
        placeholder: newLessonInputPlaceholder(input, template.inputs),
        value: newLessonInputValues.get(name) || '',
      });
      label.append(caption, field);
      return label;
    }));
    const restored = active && newLessonInputs.querySelector(`input[name="${active.name}"]`);
    if (restored) {
      restored.focus();
      restored.setSelectionRange(active.selectionStart, active.selectionEnd);
    }
  }

  function moveNewLessonSelectFocus(delta) {
    const openSelect = getOpenNewLessonSelect();
    if (!openSelect || !openSelect.options.length) return;
    const currentIndex = openSelect.options.indexOf(document.activeElement);
    const nextIndex = currentIndex < 0
      ? 0
      : (currentIndex + delta + openSelect.options.length) % openSelect.options.length;
    openSelect.options[nextIndex]?.focus();
  }

  // Copies change on the templates page, so the list is loaded on every opening.
  // The previous choice stays selected while it still exists. Until the list arrives the
  // fields are unknown, so a lesson cannot be created.
  async function loadNewLessonTemplates() {
    if (!newLessonTemplateSelect) return;
    const { list, value, input } = newLessonTemplateSelect;
    if (createLessonDraftButton) createLessonDraftButton.disabled = true;
    try {
      const response = await fetch('/api/lesson-templates', { cache: 'no-store' });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Не удалось загрузить шаблоны.');
      const selected = payload.templates.find(template => template.id === input.value) || payload.templates[0];
      list.replaceChildren(...payload.templates.map(template => {
        const option = document.createElement('li');
        option.className = 'new-lesson-select__option';
        option.setAttribute('role', 'option');
        option.tabIndex = -1;
        option.dataset.value = template.id;
        option.setAttribute('aria-selected', String(template === selected));
        option.textContent = template.title;
        return option;
      }));
      value.textContent = selected?.title || 'Шаблонов нет';
      input.value = selected?.id || '';
      newLessonTemplates = payload.templates;
      renderNewLessonInputs();
      if (createLessonDraftButton) createLessonDraftButton.disabled = !selected;
    } catch (error) {
      value.textContent = 'Не удалось загрузить шаблоны';
      showToast(error.message || 'Не удалось загрузить шаблоны.');
    }
  }

  function openNewLessonModal(event) {
    if (!newLessonModal || !newLessonDialog) return;
    newLessonReturnFocus = event.currentTarget;
    closeHeaderMenus();
    closeNavigation({ restoreFocus: false });
    closeNewLessonSelect();
    newLessonModal.classList.add('new-lesson-modal--visible');
    newLessonModal.setAttribute('aria-hidden', 'false');
    body.classList.add('new-lesson-modal-open');
    window.requestAnimationFrame(() => newLessonInputs?.querySelector('input')?.focus());
    loadNewLessonTemplates();
  }

  function closeNewLessonModal() {
    if (!newLessonModal?.classList.contains('new-lesson-modal--visible')) return;
    closeNewLessonSelect();
    newLessonModal.classList.remove('new-lesson-modal--visible');
    newLessonModal.setAttribute('aria-hidden', 'true');
    body.classList.remove('new-lesson-modal-open');
    newLessonReturnFocus?.focus();
    newLessonReturnFocus = null;
  }

  async function createLessonDraft() {
    if (!createLessonDraftButton || !newLessonInputs) return;
    const template = selectedNewLessonTemplate();
    if (!template) {
      showToast('Выберите шаблон урока.');
      return;
    }
    const fields = [...newLessonInputs.querySelectorAll('input')];
    const missing = fields.find(field => field.required && !field.value.trim());
    if (missing) {
      showToast(`Заполните поле «${template.inputs[missing.name].label}».`);
      missing.focus();
      return;
    }
    const ageGroup = newLessonModal
      ?.querySelector('.new-lesson-choice-grid--age .new-lesson-choice[aria-pressed="true"]')
      ?.dataset.value;
    const level = newLessonModal
      ?.querySelector('.new-lesson-choice-grid--level .new-lesson-choice[aria-pressed="true"]')
      ?.dataset.value;

    const originalLabel = createLessonDraftButton.innerHTML;
    createLessonDraftButton.disabled = true;
    createLessonDraftButton.textContent = 'Создаём структуру…';
    try {
      const response = await fetch('/api/lesson-drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputs: Object.fromEntries(fields.map(field => [field.name, field.value.trim()])),
          wishes: newLessonWishes && !newLessonWishes.disabled ? newLessonWishes.value.trim() : '',
          ageGroup,
          level,
          template: template.id,
          model: newLessonModelInput?.value || '',
          synthetic: Boolean(newLessonSynthetic?.checked),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Не удалось создать черновик.');
      window.location.assign('/lesson-drafts');
    } catch (error) {
      showToast(error.message || 'Не удалось создать черновик.');
      createLessonDraftButton.disabled = false;
      createLessonDraftButton.innerHTML = originalLabel;
    }
  }

  function keepFocusInsideNewLessonModal(event) {
    if (event.key !== 'Tab' || !newLessonModal?.classList.contains('new-lesson-modal--visible')) return;
    const focusable = [...newLessonDialog.querySelectorAll('button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"])')]
      .filter(el => !el.classList.contains('new-lesson-select__option'));
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;

    const activeSelect = newLessonSelects.find(select => select.options.includes(document.activeElement))
      || getOpenNewLessonSelect();
    if (activeSelect) {
      event.preventDefault();
      closeNewLessonSelect();
      const triggerIndex = Math.max(0, focusable.indexOf(activeSelect.trigger));
      const next = event.shiftKey
        ? focusable[triggerIndex - 1] || last
        : focusable[triggerIndex + 1] || first;
      next.focus();
      return;
    }

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function logout() {
    if (logoutButton) logoutButton.disabled = true;
    if (mobileLogoutButton) mobileLogoutButton.disabled = true;
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      window.location.assign('/');
    }
  }

  menuButton.addEventListener('click', toggleNavigation);
  navOverlay.addEventListener('click', () => closeNavigation());
  sidebar.querySelectorAll('a[href]').forEach(link => {
    link.addEventListener('click', () => closeNavigation({ restoreFocus: false }));
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && isNewLessonSelectOpen()) {
      event.preventDefault();
      closeNewLessonSelect({ restoreFocus: true });
      return;
    }
    if (event.key === 'Escape' && newLessonModal?.classList.contains('new-lesson-modal--visible')) {
      event.preventDefault();
      closeNewLessonModal();
      return;
    }
    const openHeaderMenu = getOpenHeaderMenu();
    if (event.key === 'Escape' && openHeaderMenu) {
      event.preventDefault();
      closeHeaderMenus();
      openHeaderMenu[0].focus();
      return;
    }
    if (event.key === 'Escape' && body.classList.contains('nav-open')) {
      event.preventDefault();
      closeNavigation();
      return;
    }
    if (isNewLessonSelectOpen()) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        moveNewLessonSelectFocus(1);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        moveNewLessonSelectFocus(-1);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        getOpenNewLessonSelect()?.options[0]?.focus();
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        getOpenNewLessonSelect()?.options.at(-1)?.focus();
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        const option = document.activeElement?.closest?.('.new-lesson-select__option');
        const select = getOpenNewLessonSelect();
        if (option && select) {
          event.preventDefault();
          selectNewLessonOption(select, option);
          return;
        }
      }
    }
    keepFocusInsideNewLessonModal(event);
    keepFocusInsideSidebar(event);
  });

  mobileMedia.addEventListener('change', syncViewportState);
  headerMenus.forEach(([button, menu]) => {
    button.addEventListener('click', event => {
      event.stopPropagation();
      toggleHeaderMenu(button, menu);
    });
  });
  logoutButton?.addEventListener('click', logout);
  mobileLogoutButton?.addEventListener('click', logout);
  document.querySelectorAll('[data-open-new-lesson-modal]').forEach(button => {
    button.addEventListener('click', openNewLessonModal);
  });
  newLessonModal?.querySelectorAll('[data-close-new-lesson-modal]').forEach(button => {
    button.addEventListener('click', closeNewLessonModal);
  });
  newLessonSelects.forEach(select => {
    select.trigger?.addEventListener('click', event => {
      event.stopPropagation();
      toggleNewLessonSelect(select);
    });
    select.list?.addEventListener('click', event => {
      const option = event.target.closest('.new-lesson-select__option');
      if (!option) return;
      event.stopPropagation();
      selectNewLessonOption(select, option);
    });
  });
  newLessonChoiceGroups.forEach(group => {
    group.addEventListener('click', event => {
      const choice = event.target.closest('.new-lesson-choice');
      if (!choice || !group.contains(choice)) return;
      group.querySelectorAll('.new-lesson-choice').forEach(button => {
        button.setAttribute('aria-pressed', String(button === choice));
      });
    });
  });
  newLessonInputs?.addEventListener('input', event => {
    newLessonInputValues.set(event.target.name, event.target.value);
  });
  // A synthetic lesson is built without the model: nobody would read the wishes.
  newLessonSynthetic?.addEventListener('change', () => { newLessonWishes.disabled = newLessonSynthetic.checked; });
  createLessonDraftButton?.addEventListener('click', createLessonDraft);
  document.addEventListener('click', event => {
    if (!headerMenus.some(([, menu]) => menu.contains(event.target))) closeHeaderMenus();
    if (!event.target.closest('[data-new-lesson-select]')) closeNewLessonSelect();
  });
  window.AppShell = Object.freeze({ closeHeaderMenus, closeNavigation, showToast });
  syncViewportState();
})();
