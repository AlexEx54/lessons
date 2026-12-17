(() => {
  'use strict';

  const form = document.getElementById('login-form');
  const emailInput = document.getElementById('email');
  const passwordInput = document.getElementById('password');
  const submitButton = document.getElementById('login-button');
  const errorBox = document.getElementById('login-error');
  const yandexLink = document.getElementById('yandex-login');
  const params = new URLSearchParams(window.location.search);
  const next = safeNextPath(params.get('next'));
  const forgot = form.querySelector('[data-forgot-password]');
  window.AuthForms.setupPasswordReset(form);

  const YANDEX_ERRORS = {
    yandex_denied: 'Вход через Яндекс отменён.',
    yandex_failed: 'Не удалось войти через Яндекс. Попробуйте ещё раз.',
    yandex_no_email: 'В аккаунте Яндекса не указан email. Добавьте его в Яндекс ID или войдите по почте.',
    yandex_conflict: 'Этот email уже привязан к другому аккаунту Яндекса.',
    account_blocked: 'Аккаунт заблокирован.',
  };

  errorBox.textContent = YANDEX_ERRORS[params.get('error')] || '';
  yandexLink.href = `/api/auth/yandex?next=${encodeURIComponent(next)}`;

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitButton.disabled) return;
    window.AuthForms.setAuthError(form);
    forgot.disabled = true;
    submitButton.disabled = true;

    try {
      const { response, payload } = await window.AuthForms.postJson('/api/auth/login', {
        email: emailInput.value, password: passwordInput.value,
      });
      if (!response.ok) throw new Error(payload.error || 'Не удалось войти.');
      window.location.assign(next);
    } catch (error) {
      errorBox.textContent = error.message || 'Не удалось войти.';
      passwordInput.select();
      forgot.disabled = false;
      submitButton.disabled = false;
    }
  });
})();
