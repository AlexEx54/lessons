(() => {
  'use strict';

  async function postJson(endpoint, body, controller = new AbortController()) {
    // Registration waits for SMTP. The other actions only wait for the HTTP handler.
    const timeout = window.setTimeout(() => controller.abort(), endpoint.startsWith('/api/auth/register') ? 45_000 : 20_000);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      // A proxy error page can be HTML. A successful password change has no body.
      const payload = text && response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : {};
      return { response, payload };
    } catch {
      throw new Error('Не удалось связаться с сервером. Проверьте интернет и попробуйте ещё раз.');
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function setAuthError(form, message = '', input) {
    const box = form.querySelector('.auth-form__error');
    box.classList.remove('auth-form__error--notice');
    box.textContent = message;
    form.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid');
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      if (input.autocomplete === 'one-time-code') input.select();
    }
  }

  function validEmail(email) {
    return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  function checkNewPassword(password, confirmation) {
    if (password.value.length < 10 || password.value.length > 256) {
      return { error: 'Пароль должен содержать от 10 до 256 символов.', input: password };
    }
    if (confirmation.value !== password.value) {
      return { error: 'Пароли не совпадают.', input: confirmation };
    }
  }

  function showPassword(input, shown) {
    const toggle = input.closest('.auth-form__control').querySelector('.auth-form__password-toggle');
    input.type = shown ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(shown));
    toggle.setAttribute('aria-label', shown ? 'Скрыть пароль' : 'Показать пароль');
  }

  // Accept a pasted code with spaces or dashes, including an initial zero.
  function normalizeCode(event) {
    event.target.value = event.target.value.replace(/\D/g, '').slice(0, 6);
  }

  function setupPasswordReset(login) {
    const view = login.closest('[data-login-view]');
    const loginEmail = login.querySelector('[autocomplete="username"]');
    const loginPassword = login.querySelector('[autocomplete="current-password"]');
    const form = document.createElement('form');
    form.className = 'auth-form password-reset';
    form.noValidate = true;
    form.hidden = true;
    form.innerHTML = `
      <section data-step="request">
        <h2>Восстановление пароля</h2>
        <p>Укажите почту аккаунта EasyClass. Для восстановления нужен подтверждённый адрес.</p>
        <label class="auth-form__field">Email
          <span class="auth-form__control"><input name="email" type="email" autocomplete="username" maxlength="254" required /></span>
        </label>
      </section>
      <section data-step="verify">
        <h2>Проверьте почту</h2>
        <p>Если для этого адреса доступно восстановление пароля, мы отправим код на <strong></strong>.
          <button type="button" class="auth-form__link" name="changeEmail">Изменить</button></p>
        <label class="auth-form__field">Код из письма
          <span class="auth-form__control"><input class="auth-form__code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="000000" required /></span>
        </label>
        <button type="button" class="auth-form__link" name="resend">Отправить код ещё раз</button>
        <p>Нет письма? Проверьте папку «Спам». Для аккаунта Яндекс ID вернитесь ко входу и выберите «Войти с Яндекс ID».</p>
      </section>
      <section data-step="complete">
        <h2>Новый пароль</h2>
        <p>От 10 до 256 символов. После смены пароля придётся войти заново на всех устройствах. Подключение к уроку может прерваться.</p>
        <label class="auth-form__field">Новый пароль
          <span class="auth-form__control"><input type="password" name="newPassword" autocomplete="new-password" required /></span>
        </label>
        <label class="auth-form__field">Повторите пароль
          <span class="auth-form__control"><input type="password" name="confirmation" autocomplete="new-password" required /></span>
        </label>
        <label class="password-reset__reveal"><input type="checkbox" name="reveal" /> Показать пароли</label>
      </section>
      <p class="auth-form__error" role="alert"></p>
      <button class="auth-form__submit" type="submit"></button>
      <button class="auth-form__link" type="button" name="back">Вернуться ко входу</button>
      <p class="password-reset__help">Нет доступа к почте? Напишите в поддержку на
        <a href="mailto:support@easyclass-edu.ru">support@easyclass-edu.ru</a> или в
        <a href="https://t.me/+albE0gXCUfY1YmJi" target="_blank" rel="noopener">Telegram</a>.
        Не отправляйте пароли и коды подтверждения.</p>`;
    view.after(form);

    const { email, code, newPassword, confirmation, reveal, resend, changeEmail, back } = form.elements;
    const submit = form.querySelector('[type="submit"]');
    const steps = {
      request: { input: email, label: 'Получить код' },
      verify: { input: code, label: 'Продолжить' },
      complete: { input: newPassword, label: 'Сохранить пароль' },
    };
    let step;
    let token;
    let pending;
    let resendTimer;
    let submitTimer;

    function setPending(controller, button) {
      pending = controller;
      for (const input of form.querySelectorAll('input:not([type=checkbox])')) input.readOnly = Boolean(controller);
      button.disabled = Boolean(controller);
    }

    function showStep(next, nextToken = '') {
      pending?.abort();
      setPending(null, submit);
      window.clearInterval(resendTimer);
      window.clearInterval(submitTimer);
      setAuthError(form);
      step = next;
      token = nextToken;
      code.value = newPassword.value = confirmation.value = '';
      reveal.checked = false;
      newPassword.type = confirmation.type = 'password';
      form.hidden = !step;
      view.hidden = Boolean(step);
      if (!step) return;
      for (const section of form.querySelectorAll('section')) section.hidden = section.dataset.step !== step;
      submit.textContent = steps[step].label;
      view.parentElement.scrollTop = 0;
      steps[step].input.focus();
    }

    function close() {
      if (form.hidden) return;
      loginEmail.value = email.value;
      loginPassword.value = '';
      showStep(null);
    }

    login.querySelector('[data-forgot-password]').addEventListener('click', () => {
      loginPassword.value = '';
      showPassword(loginPassword, false);
      setAuthError(login);
      email.value = loginEmail.value;
      showStep('request');
    });
    back.addEventListener('click', () => {
      close();
      loginEmail.focus();
    });
    window.addEventListener('pagehide', close);
    changeEmail.addEventListener('click', () => showStep('request'));
    code.addEventListener('input', normalizeCode);
    reveal.addEventListener('change', () => {
      newPassword.type = confirmation.type = reveal.checked ? 'text' : 'password';
    });
    form.addEventListener('input', event => {
      if (event.target !== reveal) setAuthError(form);
    });

    async function send(action, button) {
      if (pending || button.disabled) return;
      setAuthError(form);
      if (action === 'request' && !validEmail(email.value)) {
        return setAuthError(form, 'Укажите корректный email.', email);
      }
      if (action === 'verify' && code.value.length !== 6) return setAuthError(form, 'Введите 6-значный код из письма.', code);
      if (action === 'complete') {
        const problem = checkNewPassword(newPassword, confirmation);
        if (problem) return setAuthError(form, problem.error, problem.input);
      }

      const body = action === 'request' ? { email: email.value }
        : action === 'verify' ? { requestToken: token, code: code.value }
        : { resetToken: token, newPassword: newPassword.value };
      const controller = new AbortController();
      setPending(controller, button);
      let result;
      try {
        result = await postJson(`/api/auth/password-reset/${action}`, body, controller);
      } catch (error) {
        if (pending === controller) setAuthError(form, error.message + (action === 'complete' ? ' Попробуйте также войти с новым паролем.' : ''));
      }
      // Leaving a step cancels its request. Even a response already being read belongs to the old form.
      if (pending !== controller) return;
      setPending(null, button);
      if (!result) return;

      const { response, payload } = result;
      if (response.status === 410) {
        showStep('request');
        setAuthError(form, 'Время на смену пароля истекло. Запросите новый код.');
      } else if (response.status === 429) {
        if (button === resend) resendTimer = window.startResendCountdown(resend, payload.retryAfter);
        else submitTimer = window.startResendCountdown(submit, payload.retryAfter, steps[step].label);
        setAuthError(form, payload.error);
      } else if (!response.ok) {
        const input = response.status === 400 ? steps[action].input : null;
        setAuthError(form, payload.error || 'Не удалось выполнить запрос.', input);
      } else if (action === 'request' && response.status === 202 && payload.requestToken) {
        form.querySelector('strong').textContent = email.value;
        if (step === 'request') showStep('verify', payload.requestToken);
        else {
          token = payload.requestToken;
          code.value = '';
          code.focus();
        }
        resendTimer = window.startResendCountdown(resend, payload.resendAfter);
      } else if (action === 'verify' && payload.resetToken) {
        showStep('complete', payload.resetToken);
      } else if (action === 'complete' && response.status === 204) {
        close();
        const notice = login.querySelector('.auth-form__error');
        notice.classList.add('auth-form__error--notice');
        notice.textContent = 'Пароль изменён. Войдите с новым паролем.';
        loginPassword.focus();
      } else {
        setAuthError(form, 'Не удалось получить ответ сервера. Попробуйте ещё раз.');
      }
    }

    form.addEventListener('submit', event => {
      event.preventDefault();
      send(step, submit);
    });
    resend.addEventListener('click', () => send('request', resend));
    return close;
  }

  // The pages load this script deferred, so their forms are already parsed.
  for (const toggle of document.querySelectorAll('.auth-form__password-toggle')) {
    const input = toggle.closest('.auth-form__control').querySelector('input');
    toggle.addEventListener('click', () => showPassword(input, input.type === 'password'));
  }

  window.AuthForms = { postJson, setAuthError, validEmail, checkNewPassword, normalizeCode, setupPasswordReset };
})();
