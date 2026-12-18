(() => {
  'use strict';

  const AVATAR_SIZE = 256;
  const TARIFF_TOAST = 'Онлайн-оплата скоро заработает — подключим её в ближайшем обновлении.';
  const settingsLead = document.getElementById('settings-lead');
  const settingsTabs = document.getElementById('settings-tabs');
  const tabButtons = [...settingsTabs.querySelectorAll('[role="tab"]')];
  const profilePanel = document.getElementById('settings-panel-profile');
  const tariffPanel = document.getElementById('settings-panel-tariff');
  const tariffStatus = document.getElementById('tariff-status');
  const tariffStatusBadge = document.getElementById('tariff-status-badge');
  const tariffStatusTitle = document.getElementById('tariff-status-title');
  const tariffStatusNote = document.getElementById('tariff-status-note');
  const tariffProgress = document.getElementById('tariff-progress');
  const tariffProgressTrack = document.getElementById('tariff-progress-track');
  const tariffProgressFill = document.getElementById('tariff-progress-fill');
  const tariffProgressMeta = document.getElementById('tariff-progress-meta');
  const tariffForm = document.getElementById('tariff-form');
  const tariffPlans = document.getElementById('tariff-plans');
  const tariffSummary = document.getElementById('tariff-summary');
  const form = document.getElementById('settings-form');
  const preview = document.getElementById('settings-avatar-preview');
  const uploadButton = document.getElementById('settings-avatar-upload');
  const removeButton = document.getElementById('settings-avatar-remove');
  const fileInput = document.getElementById('settings-avatar-input');
  const errorMessage = document.getElementById('settings-error');
  const emailForm = document.getElementById('settings-email');
  const emailStatus = document.getElementById('email-status');
  const sendButton = document.getElementById('email-send');
  const verification = document.getElementById('email-verification');
  const codeInput = emailForm.elements.code;
  const emailError = emailForm.querySelector('[role="alert"]');
  const requestedTab = new URLSearchParams(window.location.search).get('tab');
  let activeTab = 'profile';
  let emailToken = '';
  let resendTimer;
  let user = null;

  if (requestedTab === 'tariff') profilePanel.hidden = true;

  async function request(url, options) {
    const response = await fetch(url, options).catch(() => {
      throw new Error('Проверьте подключение к интернету и попробуйте ещё раз.');
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error || 'Не удалось связаться с сервером.');
      error.status = response.status;
      error.retryAfter = payload.retryAfter;
      throw error;
    }
    return payload;
  }

  function showError(message = '') {
    errorMessage.textContent = message;
    errorMessage.hidden = !message;
  }

  function setBusy(busy) {
    form.inert = busy;
    form.setAttribute('aria-busy', String(busy));
  }

  function selectedDefaultAvatarSrc() {
    return form.querySelector('[name="defaultAvatar"]:checked')?.parentElement.querySelector('img').getAttribute('src');
  }

  // Updates every avatar on the page, including the header, without touching unsaved form fields.
  function applyAvatar(nextUser) {
    user = nextUser;
    removeButton.hidden = !user.customAvatarUrl;
    document.querySelectorAll('[data-user-avatar]').forEach(image => { image.src = user.avatarUrl; });
  }

  function applyProfile(nextUser) {
    form.elements.displayName.value = nextUser.displayName;
    form.elements.defaultAvatar.value = nextUser.defaultAvatar;
    document.querySelectorAll('[data-user-name]').forEach(element => { element.textContent = nextUser.displayName; });
    applyAvatar(nextUser);
  }

  function setEmailCodeStep(token) {
    emailToken = token;
    codeInput.value = '';
    codeInput.disabled = !token;
    verification.hidden = !token;
  }

  function showEmailStatus(profile) {
    emailForm.hidden = profile.role !== 'teacher';
    document.getElementById('email-address').textContent = profile.email;
    emailStatus.textContent = profile.emailVerified ? 'Почта подтверждена' : 'Почта не подтверждена';
    sendButton.hidden = profile.emailVerified;
    if (profile.emailVerified) {
      window.clearInterval(resendTimer);
      setEmailCodeStep('');
    }
  }

  async function handleEmailVerification(event) {
    event.preventDefault();
    const sending = event.currentTarget === sendButton;
    emailError.hidden = true;
    emailForm.inert = true;
    try {
      if (sending) {
        sendButton.textContent = 'Отправляем код…';
        const { token, resendAfter } = await request('/api/profile/email/request', { method: 'POST' });
        setEmailCodeStep(token);
        resendTimer = window.startResendCountdown(sendButton, resendAfter);
      } else {
        const payload = await request('/api/profile/email/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: emailToken, code: codeInput.value }),
        });
        showEmailStatus(payload.user);
      }
    } catch (error) {
      // The teacher may already have confirmed the address in another tab.
      if (error.status === 409) {
        showEmailStatus({ ...user, emailVerified: true });
      } else {
        emailError.textContent = error.message;
        emailError.hidden = false;
        if (sending) {
          setEmailCodeStep('');
          resendTimer = window.startResendCountdown(sendButton, error.retryAfter);
        }
      }
    } finally {
      emailForm.inert = false;
    }
    if (emailToken) {
      codeInput.focus();
      codeInput.select();
    } else if (sendButton.hidden) {
      emailStatus.focus();
    } else {
      sendButton.focus();
    }
  }

  // Crops the central square and scales it down, so the server only receives a small ready-made avatar.
  async function squareAvatar(file) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error('Не удалось прочитать изображение. Выберите JPG, PNG или WebP.');
    }
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    bitmap.close();
    // Browsers without WebP encoding return PNG, which the server accepts as well.
    return new Promise((resolve, reject) => {
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Не удалось обработать изображение.'))), 'image/webp', 0.9);
    });
  }

  async function uploadAvatar(file) {
    showError();
    setBusy(true);
    try {
      const blob = await squareAvatar(file);
      const payload = await request('/api/profile/avatar', {
        method: 'PUT',
        headers: { 'Content-Type': blob.type },
        body: blob,
      });
      applyAvatar(payload.user);
      window.AppShell.showToast('Фото обновлено.');
    } catch (error) {
      showError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeAvatar() {
    showError();
    setBusy(true);
    try {
      const payload = await request('/api/profile/avatar', { method: 'DELETE' });
      applyAvatar(payload.user);
      // The default avatar may already be changed in the form but not saved yet.
      preview.src = selectedDefaultAvatarSrc();
      window.AppShell.showToast('Фото удалено.');
    } catch (error) {
      showError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(event) {
    event.preventDefault();
    showError();
    setBusy(true);
    try {
      const payload = await request('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: form.elements.displayName.value,
          defaultAvatar: form.elements.defaultAvatar.value,
        }),
      });
      applyProfile(payload.user);
      window.AppShell.showToast('Настройки сохранены.');
    } catch (error) {
      showError(error.message);
    } finally {
      setBusy(false);
    }
  }

  function createEl(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function setActiveTab(tab, syncUrl = true) {
    activeTab = tab;
    const isTariff = tab === 'tariff';
    settingsLead.textContent = isTariff
      ? 'Текущий доступ и периоды подписки.'
      : 'Имя и аватарка показываются в шапке кабинета.';
    tabButtons.forEach(button => {
      const selected = button.dataset.tab === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    profilePanel.hidden = isTariff;
    tariffPanel.hidden = !isTariff;
    if (syncUrl) {
      const url = new URL(window.location.href);
      if (isTariff) url.searchParams.set('tab', 'tariff');
      else url.searchParams.delete('tab');
      window.history.replaceState(null, '', url);
    }
  }

  function updateTariffSummary() {
    const selectedId = tariffForm.elements.tariffPlan.value;
    const plan = window.Tariff.TARIFF_PLANS.find(item => item.id === selectedId);
    const endDate = window.Tariff.formatDateRu(window.Tariff.getSubscriptionEndDate(plan, user.tariff));
    tariffSummary.replaceChildren(
      'К оплате: ',
      createEl('strong', '', window.Tariff.formatRubles(plan.totalPrice)),
      ' · полный доступ до ',
      createEl('strong', '', endDate),
    );
  }

  function renderTariff(tariff) {
    const isTrial = tariff.status === 'trial';
    tariffStatus.classList.toggle('tariff-status--trial', isTrial);
    tariffStatusBadge.textContent = isTrial ? 'Пробный период' : 'Бесплатный доступ';
    tariffStatusTitle.textContent = isTrial
      ? `Осталось ${window.Tariff.formatDays(tariff.daysLeft)} полного доступа`
      : 'Пробный период завершился';
    tariffStatusNote.textContent = isTrial
      ? `Полный доступ открыт до ${window.Tariff.formatDateRu(tariff.trialEndsAt)}. При оформлении подписки оставшиеся дни сохранятся.`
      : 'Ваши материалы и классы сохранены. В бесплатном доступе открыты до 2 классов и 3 демо-урока.';

    tariffProgress.hidden = !isTrial;
    if (isTrial) {
      const percent = Math.round((tariff.daysLeft / window.Tariff.TRIAL_DAYS) * 100);
      tariffProgressTrack.setAttribute('aria-valuemax', String(window.Tariff.TRIAL_DAYS));
      tariffProgressTrack.setAttribute('aria-valuenow', String(tariff.daysLeft));
      tariffProgressFill.style.width = `${percent}%`;
      tariffProgressMeta.textContent = `Осталось ${tariff.daysLeft} из ${window.Tariff.TRIAL_DAYS} дней`;
    }

    const planCards = window.Tariff.TARIFF_PLANS.map(plan => {
      const card = createEl('label', 'tariff-plan');
      const input = createEl('input');
      input.type = 'radio';
      input.name = 'tariffPlan';
      input.value = plan.id;
      input.checked = plan.featured;
      card.append(input);
      if (plan.featured) card.append(createEl('span', 'tariff-plan__badge', 'Популярный'));
      card.append(createEl('span', 'tariff-plan__title', plan.title));
      const price = createEl('span', 'tariff-plan__price');
      price.append(window.Tariff.formatRubles(plan.monthlyPrice), createEl('span', '', '/ мес'));
      card.append(
        price,
        createEl('span', 'tariff-plan__billing', `${window.Tariff.formatRubles(plan.totalPrice)} ${plan.billingSuffix}`),
      );
      if (plan.savings > 0) {
        card.append(createEl('span', 'tariff-plan__savings', `Экономия ${window.Tariff.formatRubles(plan.savings)}`));
      }
      return card;
    });
    tariffPlans.replaceChildren(...planCards);
    updateTariffSummary();
  }

  async function load() {
    try {
      const payload = await request('/api/auth/me');
      applyProfile(payload.user);
      showEmailStatus(payload.user);
      if (payload.user.tariff) {
        renderTariff(payload.user.tariff);
        settingsTabs.hidden = false;
        setActiveTab(requestedTab === 'tariff' ? 'tariff' : 'profile', false);
      } else {
        profilePanel.hidden = false;
      }
      form.inert = false;
    } catch (error) {
      profilePanel.hidden = false;
      window.AppShell.showToast(error.message);
    }
  }

  tabButtons.forEach(button => button.addEventListener('click', () => setActiveTab(button.dataset.tab)));
  settingsTabs.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const next = tabButtons.find(button => button.dataset.tab !== activeTab);
    setActiveTab(next.dataset.tab);
    next.focus();
  });
  tariffForm.addEventListener('change', updateTariffSummary);
  tariffForm.addEventListener('submit', event => {
    event.preventDefault();
    window.AppShell.showToast(TARIFF_TOAST);
  });
  sendButton.addEventListener('click', handleEmailVerification);
  emailForm.addEventListener('submit', handleEmailVerification);
  uploadButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const [file] = fileInput.files;
    fileInput.value = '';
    if (file) uploadAvatar(file);
  });
  removeButton.addEventListener('click', removeAvatar);
  form.addEventListener('change', event => {
    if (event.target.name === 'defaultAvatar' && !user.customAvatarUrl) preview.src = selectedDefaultAvatarSrc();
  });
  form.addEventListener('submit', saveProfile);
  load();
})();
