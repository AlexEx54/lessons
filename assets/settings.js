(() => {
  'use strict';

  const AVATAR_SIZE = 256;
  const PAYMENT_NOTICE_KEY = 'easyclass:paymentNotice';
  const PAYMENT_POLL_DELAYS_MS = [1500, 2000, 2500, 3000, 3000];
  const settingsTabs = document.getElementById('settings-tabs');
  const tabButtons = [...settingsTabs.querySelectorAll('[role="tab"]')];
  const profilePanel = document.getElementById('settings-panel-profile');
  const tariffPanel = document.getElementById('settings-panel-tariff');
  const tariffNotice = document.getElementById('tariff-notice');
  const tariffStatus = document.getElementById('tariff-status');
  const tariffStatusBadge = document.getElementById('tariff-status-badge');
  const tariffStatusTitle = document.getElementById('tariff-status-title');
  const tariffStatusNote = document.getElementById('tariff-status-note');
  const tariffProgress = document.getElementById('tariff-progress');
  const tariffProgressTrack = document.getElementById('tariff-progress-track');
  const tariffProgressFill = document.getElementById('tariff-progress-fill');
  const tariffProgressMeta = document.getElementById('tariff-progress-meta');
  const tariffCheckout = document.getElementById('tariff-checkout');
  const tariffForm = document.getElementById('tariff-form');
  const tariffPlans = document.getElementById('tariff-plans');
  const tariffPromoForm = document.getElementById('tariff-promo');
  const tariffPromoToggle = document.getElementById('tariff-promo-toggle');
  const tariffPromoBox = document.getElementById('tariff-promo-box');
  const tariffPromoInput = document.getElementById('tariff-promo-input');
  const tariffPromoApply = document.getElementById('tariff-promo-apply');
  const tariffPromoError = document.getElementById('tariff-promo-error');
  const tariffPromoApplied = document.getElementById('tariff-promo-applied');
  const tariffPromoLabel = document.getElementById('tariff-promo-label');
  const tariffPromoRemove = document.getElementById('tariff-promo-remove');
  const tariffSummary = document.getElementById('tariff-summary');
  const tariffSubmit = document.getElementById('tariff-submit');
  const tariffError = document.getElementById('tariff-error');
  const form = document.getElementById('settings-form');
  const submitButton = document.getElementById('settings-submit');
  const customAvatarOption = document.getElementById('settings-avatar-custom-option');
  const customAvatarRadio = customAvatarOption.querySelector('input');
  const customAvatarImage = document.getElementById('settings-avatar-custom-img');
  const uploadButton = document.getElementById('settings-avatar-upload');
  const uploadLabel = document.getElementById('settings-avatar-upload-label');
  const fileInput = document.getElementById('settings-avatar-input');
  const errorMessage = document.getElementById('settings-error');
  const emailForm = document.getElementById('settings-email');
  const emailStatus = document.getElementById('email-status');
  const sendButton = document.getElementById('email-send');
  const verification = document.getElementById('email-verification');
  const codeInput = emailForm.elements.code;
  const emailError = emailForm.querySelector('[role="alert"]');
  const initialParams = new URLSearchParams(window.location.search);
  const requestedTab = initialParams.get('tab');
  const paymentResult = initialParams.get('payment');
  const paymentInvId = initialParams.get('invId');
  let activeTab = 'profile';
  let appliedPromo = null;
  let emailToken = '';
  let pollingPayment = false;
  let resendTimer;
  let user = null;

  if (requestedTab === 'subscription' || paymentResult) profilePanel.hidden = true;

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
    submitButton.disabled = busy;
  }

  // Updates avatar controls and header avatars without touching an unsaved displayName input.
  function applyAvatar(nextUser) {
    user = nextUser;
    const hasCustomAvatar = Boolean(user.customAvatarUrl);
    customAvatarOption.hidden = !hasCustomAvatar;
    customAvatarRadio.disabled = !hasCustomAvatar;
    if (hasCustomAvatar) customAvatarImage.src = user.customAvatarUrl;
    uploadLabel.textContent = hasCustomAvatar ? 'Поменять аватарку' : 'Загрузить фото';
    form.elements.avatarChoice.value = user.avatarChoice;
    document.querySelectorAll('[data-user-avatar]').forEach(image => { image.src = user.avatarUrl; });
  }

  function applyProfile(nextUser) {
    form.elements.displayName.value = nextUser.displayName;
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
    emailStatus.textContent = profile.emailVerified ? 'Подтверждена' : 'Не подтверждена';
    emailStatus.classList.toggle('settings-email__badge--verified', profile.emailVerified);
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
          avatarChoice: form.elements.avatarChoice.value,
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
    const isSubscription = tab === 'subscription';
    tabButtons.forEach(button => {
      const selected = button.dataset.tab === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    profilePanel.hidden = isSubscription;
    tariffPanel.hidden = !isSubscription;
    if (syncUrl) {
      const url = new URL(window.location.href);
      if (isSubscription) url.searchParams.set('tab', 'subscription');
      else url.searchParams.delete('tab');
      window.history.replaceState(null, '', url);
    }
  }

  function showTariffError(message = '') {
    tariffError.textContent = message;
    tariffError.hidden = !message;
  }

  function showPromoError(message = '') {
    tariffPromoError.textContent = message;
    tariffPromoError.hidden = !message;
  }

  function setPromoBusy(busy) {
    tariffPromoInput.disabled = busy;
    tariffPromoApply.disabled = busy;
    tariffPromoApply.textContent = busy ? 'Проверяем…' : 'Применить';
  }

  function renderPromoState() {
    const hasPromo = Boolean(appliedPromo);
    tariffPromoApplied.hidden = !hasPromo;
    if (hasPromo) {
      tariffPromoLabel.textContent = `Промокод ${appliedPromo.code} применён`;
      tariffPromoToggle.hidden = true;
      tariffPromoToggle.setAttribute('aria-expanded', 'false');
      tariffPromoBox.hidden = true;
    } else {
      tariffPromoToggle.hidden = false;
    }
  }

  function showTariffNotice(message = '', tone = 'info') {
    tariffNotice.textContent = message;
    tariffNotice.hidden = !message;
    tariffNotice.classList.toggle('tariff-notice--success', tone === 'success');
    tariffNotice.classList.toggle('tariff-notice--warning', tone === 'warning');
  }

  function tariffSubmitLabel() {
    return user?.tariff?.status === 'active' ? 'Продлить подписку' : 'Оформить подписку';
  }

  function setTariffBusy(busy, busyLabel = 'Переходим к оплате…') {
    tariffCheckout.inert = busy;
    tariffCheckout.setAttribute('aria-busy', String(busy));
    tariffSubmit.disabled = busy;
    tariffSubmit.textContent = busy ? busyLabel : tariffSubmitLabel();
  }

  function savePaymentNotice(message) {
    try {
      window.sessionStorage.setItem(PAYMENT_NOTICE_KEY, message);
    } catch {
      // Ignore storage failures in restricted browsing modes.
    }
  }

  function takePaymentNotice() {
    try {
      const message = window.sessionStorage.getItem(PAYMENT_NOTICE_KEY);
      if (message) window.sessionStorage.removeItem(PAYMENT_NOTICE_KEY);
      return message || '';
    } catch {
      return '';
    }
  }

  function updateTariffSummary() {
    const selectedId = tariffForm.elements.tariffPlan.value;
    const plan = window.Tariff.findTariffPlan(selectedId);
    if (!plan || !user?.tariff) return;
    const endDate = window.Tariff.formatDateRu(window.Tariff.getSubscriptionEndDate(plan, user.tariff));
    const effectivePrice = appliedPromo ? Math.min(plan.totalPrice, appliedPromo.amountRub) : plan.totalPrice;
    const priceNodes = effectivePrice < plan.totalPrice
      ? [
        createEl('s', 'tariff-summary__old', window.Tariff.formatRubles(plan.totalPrice)),
        ' ',
        createEl('strong', '', window.Tariff.formatRubles(effectivePrice)),
      ]
      : [createEl('strong', '', window.Tariff.formatRubles(plan.totalPrice))];
    tariffSummary.replaceChildren(
      'К оплате: ',
      ...priceNodes,
      ' · полный доступ до ',
      createEl('strong', '', endDate),
    );
  }

  function ensureTariffPlans() {
    if (tariffPlans.childElementCount > 0) return;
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
  }

  function renderTariff(tariff) {
    const isActive = tariff.status === 'active';
    const isTrial = tariff.status === 'trial';
    tariffStatus.classList.toggle('tariff-status--active', isActive);
    tariffStatus.classList.toggle('tariff-status--trial', isTrial);
    if (isActive) {
      tariffStatusBadge.textContent = 'Активна';
      tariffStatusTitle.textContent = `Подписка активна до ${window.Tariff.formatDateRu(tariff.subscriptionEndsAt)}`;
      tariffStatusNote.textContent = `Осталось ${window.Tariff.formatDays(tariff.daysLeft)} полного доступа. Вы можете продлить подписку заранее — новый период добавится к текущей дате окончания.`;
    } else if (isTrial) {
      tariffStatusBadge.textContent = 'Пробный период';
      tariffStatusTitle.textContent = `Осталось ${window.Tariff.formatDays(tariff.daysLeft)} полного доступа`;
      tariffStatusNote.textContent = `Полный доступ открыт до ${window.Tariff.formatDateRu(tariff.trialEndsAt)}. При оформлении подписки оставшиеся дни сохранятся.`;
    } else {
      tariffStatusBadge.textContent = 'Подписка не активна';
      tariffStatusTitle.textContent = tariff.subscriptionEndsAt ? 'Подписка завершилась' : 'Пробный период завершился';
      tariffStatusNote.textContent = window.Tariff.EXPIRED_TRIAL_NOTE;
    }

    tariffProgress.hidden = !isTrial;
    if (isTrial) {
      const percent = Math.round((tariff.daysLeft / window.Tariff.TRIAL_DAYS) * 100);
      tariffProgressTrack.setAttribute('aria-valuemax', String(window.Tariff.TRIAL_DAYS));
      tariffProgressTrack.setAttribute('aria-valuenow', String(tariff.daysLeft));
      tariffProgressFill.style.width = `${percent}%`;
      tariffProgressMeta.textContent = `Осталось ${tariff.daysLeft} из ${window.Tariff.TRIAL_DAYS} дней`;
    }

    ensureTariffPlans();
    if (!tariffSubmit.disabled) tariffSubmit.textContent = tariffSubmitLabel();
    updateTariffSummary();
  }

  function submitRobokassaForm(action, fields) {
    document.querySelector('[data-robokassa-checkout]')?.remove();
    const checkoutForm = document.createElement('form');
    checkoutForm.method = 'POST';
    checkoutForm.action = action;
    checkoutForm.hidden = true;
    checkoutForm.dataset.robokassaCheckout = 'true';
    for (const [name, value] of Object.entries(fields)) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = String(value);
      checkoutForm.append(input);
    }
    document.body.append(checkoutForm);
    checkoutForm.submit();
  }

  async function applyPromoCode(event) {
    event?.preventDefault();
    showPromoError();
    showTariffError();
    const promoCode = tariffPromoInput.value.trim();
    if (!promoCode) {
      showPromoError('Введите промокод.');
      tariffPromoInput.focus();
      return;
    }
    const planId = tariffForm.elements.tariffPlan.value;
    let failed = false;
    setPromoBusy(true);
    try {
      const payload = await request('/api/payments/promo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId, promoCode }),
      });
      appliedPromo = { code: payload.promoCode, amountRub: payload.amountRub };
      renderPromoState();
      updateTariffSummary();
    } catch (error) {
      failed = true;
      showPromoError(error.message);
    } finally {
      setPromoBusy(false);
      if (failed) tariffPromoInput.focus();
    }
  }

  function removePromoCode() {
    appliedPromo = null;
    tariffPromoInput.value = '';
    showPromoError();
    showTariffError();
    renderPromoState();
    tariffPromoBox.hidden = true;
    tariffPromoToggle.setAttribute('aria-expanded', 'false');
    updateTariffSummary();
    tariffPromoToggle.focus();
  }

  async function startCheckout(event) {
    event.preventDefault();
    showTariffError();
    const planId = tariffForm.elements.tariffPlan.value;
    if (!window.Tariff.findTariffPlan(planId)) return;
    setTariffBusy(true);
    try {
      const payload = await request('/api/payments/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId, ...(appliedPromo ? { promoCode: appliedPromo.code } : {}) }),
      });
      submitRobokassaForm(payload.action, payload.fields);
    } catch (error) {
      showTariffError(error.message);
      setTariffBusy(false);
    }
  }

  function clearPaymentParams() {
    const url = new URL(window.location.href);
    url.searchParams.delete('payment');
    url.searchParams.delete('invId');
    url.searchParams.set('tab', 'subscription');
    window.history.replaceState(null, '', url);
  }

  async function pollPaymentStatus(invId) {
    let reloading = false;
    pollingPayment = true;
    setTariffBusy(true, 'Проверяем оплату…');
    showTariffNotice('Проверяем оплату…');
    try {
      for (let attempt = 0; attempt <= PAYMENT_POLL_DELAYS_MS.length; attempt += 1) {
        try {
          const payload = await request(`/api/payments/${encodeURIComponent(invId)}`, { cache: 'no-store' });
          if (payload.payment?.status === 'paid') {
            clearPaymentParams();
            const until = payload.tariff?.subscriptionEndsAt
              ? ` Подписка активна до ${window.Tariff.formatDateRu(payload.tariff.subscriptionEndsAt)}.`
              : '';
            const message = `Оплата прошла!${until}`;
            if (payload.tariff && user?.tariff?.status !== payload.tariff.status) {
              savePaymentNotice(message);
              reloading = true;
              window.location.reload();
              return;
            }
            if (payload.tariff) {
              user = { ...user, tariff: payload.tariff };
              renderTariff(payload.tariff);
            }
            showTariffNotice(message, 'success');
            return;
          }
          if (payload.payment?.status === 'failed') {
            clearPaymentParams();
            showTariffNotice('Оплата не была завершена. Вы можете выбрать период и попробовать снова.', 'warning');
            return;
          }
        } catch (error) {
          if (error.status === 400 || error.status === 404) {
            clearPaymentParams();
            showTariffNotice(error.message, 'warning');
            return;
          }
          showTariffNotice('Не удалось проверить статус платежа — повторно оплачивать пока не нужно. Обновите страницу через минуту.', 'warning');
          return;
        }
        if (attempt < PAYMENT_POLL_DELAYS_MS.length) {
          await new Promise(resolve => window.setTimeout(resolve, PAYMENT_POLL_DELAYS_MS[attempt]));
        }
      }
      showTariffNotice('Платёж обрабатывается — повторно оплачивать не нужно. Как только придёт подтверждение от банка, подписка активируется автоматически; обновите страницу через минуту.');
    } finally {
      pollingPayment = false;
      if (!reloading) setTariffBusy(false);
    }
  }

  function handlePaymentReturn() {
    if (!paymentResult) return;
    if (paymentResult === 'fail') {
      clearPaymentParams();
      showTariffNotice('Оплата не завершена. Если средства не списались, вы можете выбрать период и попробовать снова.', 'warning');
    } else if (paymentResult === 'success' && /^[1-9]\d*$/.test(paymentInvId || '')) {
      pollPaymentStatus(paymentInvId);
    } else {
      clearPaymentParams();
    }
  }

  async function load() {
    try {
      const payload = await request('/api/auth/me');
      applyProfile(payload.user);
      showEmailStatus(payload.user);
      if (payload.user.tariff) {
        renderTariff(payload.user.tariff);
        settingsTabs.hidden = false;
        const savedNotice = takePaymentNotice();
        setActiveTab(requestedTab === 'subscription' || paymentResult || savedNotice ? 'subscription' : 'profile', false);
        if (savedNotice) showTariffNotice(savedNotice, 'success');
        handlePaymentReturn();
      } else {
        profilePanel.hidden = false;
      }
      setBusy(false);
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
  tariffForm.addEventListener('change', () => {
    showTariffError();
    updateTariffSummary();
  });
  tariffPromoToggle.addEventListener('click', () => {
    const opening = tariffPromoBox.hidden;
    tariffPromoBox.hidden = !opening;
    tariffPromoToggle.setAttribute('aria-expanded', String(opening));
    showPromoError();
    if (opening) tariffPromoInput.focus();
  });
  tariffPromoInput.addEventListener('input', () => showPromoError());
  tariffPromoForm.addEventListener('submit', applyPromoCode);
  tariffPromoRemove.addEventListener('click', removePromoCode);
  tariffForm.addEventListener('submit', startCheckout);
  window.addEventListener('pageshow', () => {
    document.querySelector('[data-robokassa-checkout]')?.remove();
    if (user?.tariff && !pollingPayment) setTariffBusy(false);
  });
  sendButton.addEventListener('click', handleEmailVerification);
  emailForm.addEventListener('submit', handleEmailVerification);
  uploadButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const [file] = fileInput.files;
    fileInput.value = '';
    if (file) uploadAvatar(file);
  });
  form.addEventListener('submit', saveProfile);
  load();
})();
