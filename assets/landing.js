(() => {
  'use strict';

  const body = document.body;
  const menuToggle = document.getElementById('menu-toggle');
  const toast = document.getElementById('landing-toast');
  const authModal = document.getElementById('auth-modal');
  const authTabs = [...(authModal?.querySelectorAll('[data-auth-tab]') || [])];
  const authPanels = {
    login: document.getElementById('auth-login-panel'),
    register: document.getElementById('auth-register-panel'),
  };
  const registerForm = authModal?.querySelector('[data-auth-form="register"]');
  const verifyForm = authModal?.querySelector('[data-auth-form="verify"]');
  const loginForm = authModal?.querySelector('[data-auth-form="login"]');
  const resendButton = verifyForm?.querySelector('[data-register-resend]');
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // Sending a code email can keep the server busy for up to ~40 s, so the form waits a little longer.
  const REQUEST_TIMEOUT_MS = 45_000;
  const CONNECTION_ERROR = 'Не удалось связаться с сервером. Проверьте интернет и попробуйте ещё раз.';
  let authNextPath = '/app';
  let toastTimer = null;
  let registrationToken = '';
  let resendTimer = null;

  const showcasePages = [
    [
      { title: 'Future Careers', age: '15–18 лет', level: 'B1', duration: '50–60 мин', description: 'Обсуждаем профессии будущего и навыки, которые важны завтра.', image: '/assets/images/landing/lessons/lesson-careers.webp', skills: ['Vocabulary', 'Speaking'] },
      { title: 'My Superhero', age: '9–11 лет', level: 'A1', duration: '50–60 мин', description: 'Говорим о героях и развиваем словарный запас.', image: '/assets/images/landing/lessons/lesson-superhero.webp', skills: ['Vocabulary', 'Grammar', 'Speaking'] },
      { title: 'Travel & Transport', age: '12–14 лет', level: 'A2', duration: '50–60 мин', description: 'Транспорт, путешествия и полезные фразы.', image: '/assets/images/landing/lessons/lesson-travel.webp', skills: ['Vocabulary', 'Speaking'] },
    ],
    [
      { title: 'Animals and Their Superpowers', age: '9–11 лет', level: 'A1', duration: '50–60 мин', description: 'Изучаем животных и их удивительные способности.', image: '/assets/images/landing/lessons/lesson-animals.webp', skills: ['Vocabulary', 'Listening'] },
      { title: 'My Perfect Weekend', age: '12–14 лет', level: 'A2', duration: '50–60 мин', description: 'Рассказываем о выходных и любимых занятиях.', image: '/assets/images/landing/lessons/lesson-weekend.webp', skills: ['Speaking', 'Writing'] },
      { title: 'Music and Mood', age: '12–14 лет', level: 'A2', duration: '50–60 мин', description: 'Музыка, эмоции и выражение своего мнения.', image: '/assets/images/landing/lessons/lesson-music.webp', skills: ['Listening', 'Speaking'] },
    ],
    [
      { title: 'Working in Tech', age: '15–18 лет', level: 'B1', duration: '50–60 мин', description: 'Работа в IT: навыки, команды и современные проекты.', image: '/assets/images/landing/lessons/lesson-work-tech.webp', skills: ['Listening', 'Speaking'] },
      { title: 'Global Issues', age: '15–18 лет', level: 'B2', duration: '50–60 мин', description: 'Обсуждаем важные мировые проблемы на английском.', image: '/assets/images/landing/lessons/lesson-global.webp', skills: ['Listening', 'Speaking'] },
      { title: 'Everyday Communication', age: '12–14 лет', level: 'B1', duration: '50–60 мин', description: 'Учимся уверенно общаться каждый день.', image: '/assets/images/landing/lessons/lesson-communication.webp', skills: ['Speaking', 'Grammar'] },
    ],
  ];

  const showcaseTrack = document.getElementById('lesson-showcase-track');
  const showcaseDots = document.querySelector('.lesson-showcase__dots');
  const showcasePrevious = document.querySelector('.lesson-showcase__arrow--previous');
  const showcaseNext = document.querySelector('.lesson-showcase__arrow--next');
  const showcaseCarousel = document.querySelector('.lesson-showcase__carousel');
  let showcasePage = 0;
  let showcaseTouchStart = null;

  function skillIcon(skill) {
    if (skill === 'Speaking') return '◯';
    if (skill === 'Grammar') return '≡';
    if (skill === 'Listening') return '♫';
    if (skill === 'Writing') return '✎';
    return '▣';
  }

  function renderShowcase() {
    if (!showcaseTrack) return;

    showcaseTrack.innerHTML = showcasePages.map((page, pageIndex) => `
      <div class="lesson-showcase__page" role="group" aria-roledescription="страница" aria-label="${pageIndex + 1} из ${showcasePages.length}">
        ${page.map(lesson => `
          <a class="showcase-card" href="/library.html" data-auth-open="register" aria-label="Открыть урок ${lesson.title}">
            <div class="showcase-card__cover">
              <img src="${lesson.image}" alt="" width="720" height="405" loading="lazy" decoding="async" />
              <span class="showcase-card__level">${lesson.level}</span>
              <span class="showcase-card__skills" aria-hidden="true">
                ${lesson.skills.map(skill => `<span><b>${skillIcon(skill)}</b>${skill}</span>`).join('')}
              </span>
            </div>
            <div class="showcase-card__body">
              <h3>${lesson.title}</h3>
              <p class="showcase-card__facts">${lesson.age}<i>•</i>${lesson.level}<i>•</i>${lesson.duration}</p>
              <p class="showcase-card__description">${lesson.description}</p>
            </div>
          </a>
        `).join('')}
      </div>
    `).join('');

    showcaseDots.innerHTML = showcasePages.map((_, index) => `
      <button type="button" aria-label="Перейти на страницу ${index + 1}" aria-current="${index === 0 ? 'true' : 'false'}"></button>
    `).join('');

    showcaseDots.querySelectorAll('button').forEach((dot, index) => {
      dot.addEventListener('click', () => setShowcasePage(index));
    });

    updateShowcase();
  }

  function updateShowcase() {
    if (!showcaseTrack) return;
    showcaseTrack.style.transform = `translateX(-${showcasePage * 100}%)`;
    showcaseTrack.querySelectorAll('.lesson-showcase__page').forEach((page, index) => {
      page.setAttribute('aria-hidden', String(index !== showcasePage));
      page.querySelectorAll('a').forEach(link => { link.tabIndex = index === showcasePage ? 0 : -1; });
    });
    showcaseDots.querySelectorAll('button').forEach((dot, index) => {
      dot.setAttribute('aria-current', String(index === showcasePage));
    });
  }

  function setShowcasePage(page) {
    showcasePage = (page + showcasePages.length) % showcasePages.length;
    updateShowcase();
  }

  function setMenu(open) {
    body.classList.toggle('nav-open', open);
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
  }

  function showToast(label) {
    toast.textContent = `${label}: раздел скоро появится.`;
    toast.classList.add('landing-toast--visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('landing-toast--visible'), 2400);
  }

  function setAuthTab(name, moveFocus = false) {
    const activeName = name === 'register' ? 'register' : 'login';
    authTabs.forEach(tab => {
      const active = tab.dataset.authTab === activeName;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && moveFocus) tab.focus();
    });
    Object.entries(authPanels).forEach(([panelName, panel]) => {
      if (panel) panel.hidden = panelName !== activeName;
    });
  }

  function safeNextPath(path) {
    return path && path.startsWith('/') && !path.startsWith('//') ? path : '/app';
  }

  // Signing in from the window returns the teacher to the page they were heading to.
  function openAuth(name, nextPath) {
    if (!authModal) return;
    authNextPath = safeNextPath(nextPath);
    authModal.querySelectorAll('.yandex-auth__button').forEach(link => {
      link.href = `/api/auth/yandex?next=${encodeURIComponent(authNextPath)}`;
    });
    setAuthTab(name);
    if (!authModal.open) authModal.showModal();
    body.classList.add('auth-modal-open');
    [...(authPanels[name]?.querySelectorAll('[data-auth-initial]') || [])]
      .find(input => !input.closest('[hidden]'))?.focus();
  }

  function closeAuth() {
    authModal?.close();
  }

  function clearAuthError(form) {
    const errorBox = form.querySelector('.auth-form__error');
    if (errorBox) {
      errorBox.textContent = '';
      errorBox.classList.remove('auth-form__error--notice');
    }
    form.querySelectorAll('[aria-invalid="true"]').forEach(input => input.removeAttribute('aria-invalid'));
  }

  function showAuthError(form, message, input) {
    const errorBox = form.querySelector('.auth-form__error');
    if (errorBox) {
      errorBox.textContent = message;
      errorBox.classList.remove('auth-form__error--notice');
    }
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    }
  }

  // A lost or stalled response becomes a readable error instead of a form that waits forever.
  async function postJson(endpoint, requestBody) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response;
    let responseText;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
      responseText = await response.text();
    } catch (_error) {
      throw new Error(CONNECTION_ERROR);
    } finally {
      window.clearTimeout(timeout);
    }

    let payload = {};
    try {
      payload = JSON.parse(responseText);
    } catch (_error) {
      // A proxy error page is not JSON; the caller falls back to its own message.
    }
    return { response, payload };
  }

  function setRegisterStep(step) {
    authPanels.register.querySelectorAll('[data-register-step]').forEach(element => {
      element.hidden = element.dataset.registerStep !== step;
    });
  }

  function startResendCountdown(seconds) {
    window.clearInterval(resendTimer);
    let left = Math.ceil(seconds || 0);
    const render = () => {
      resendButton.disabled = left > 0;
      resendButton.textContent = left > 0 ? `Отправить ещё раз через ${left} с` : 'Отправить код ещё раз';
    };
    render();
    resendTimer = window.setInterval(() => {
      left -= 1;
      render();
      if (left <= 0) window.clearInterval(resendTimer);
    }, 1000);
  }

  function showCodeStep({ email, token, resendAfter }) {
    registrationToken = token;
    authPanels.register.querySelector('[data-register-email]').textContent = email;
    verifyForm.reset();
    clearAuthError(verifyForm);
    setRegisterStep('code');
    startResendCountdown(resendAfter);
    verifyForm.elements['verify-code'].focus();
  }

  // The form keeps what the teacher typed, so after an expired code it only needs to be sent again.
  function showDetailsStep(message) {
    window.clearInterval(resendTimer);
    registrationToken = '';
    setRegisterStep('details');
    clearAuthError(registerForm);
    if (message) showAuthError(registerForm, message);
    registerForm.elements['register-email'].focus();
  }

  // An existing account cannot be registered again, so the teacher continues on the sign-in tab.
  function showExistingAccount(email) {
    window.clearInterval(resendTimer);
    registrationToken = '';
    setRegisterStep('details');
    setAuthTab('login');
    clearAuthError(loginForm);
    loginForm.elements['login-email'].value = email;
    loginForm.elements['login-password'].value = '';
    const notice = loginForm.querySelector('.auth-form__error');
    notice.textContent = 'Аккаунт с этим email уже есть — войдите по паролю или через Яндекс ID.';
    notice.classList.add('auth-form__error--notice');
    loginForm.elements['login-password'].focus();
  }

  async function resendRegistrationCode() {
    clearAuthError(verifyForm);
    resendButton.disabled = true;
    try {
      const { response, payload } = await postJson('/api/auth/register/resend', { token: registrationToken });
      if (response.status === 410) {
        showDetailsStep(payload.error);
        return;
      }
      if (!response.ok) {
        showAuthError(verifyForm, payload.error || 'Не удалось отправить код.');
        startResendCountdown(payload.retryAfter);
        return;
      }
      startResendCountdown(payload.resendAfter);
      verifyForm.elements['verify-code'].focus();
    } catch (error) {
      showAuthError(verifyForm, error.message);
      startResendCountdown(0);
    }
  }

  function loginRequest(form) {
    const emailInput = form.elements['login-email'];
    const passwordInput = form.elements['login-password'];
    const email = emailInput.value.trim();

    if (!EMAIL_PATTERN.test(email) || email.length > 254) {
      return { error: 'Укажите корректный email.', input: emailInput };
    }
    if (!passwordInput.value) {
      return { error: 'Введите пароль.', input: passwordInput };
    }
    return {
      endpoint: '/api/auth/login',
      body: { email, password: passwordInput.value },
      pendingLabel: 'Входим…',
    };
  }

  function registrationRequest(form) {
    const nameInput = form.elements['register-name'];
    const emailInput = form.elements['register-email'];
    const passwordInput = form.elements['register-password'];
    const passwordConfirmInput = form.elements['register-password-confirm'];
    const termsInput = form.elements.terms;
    const consentInput = form.elements.consent;
    const displayName = nameInput.value.trim();
    const email = emailInput.value.trim();

    if (!displayName || displayName.length > 80) {
      return { error: 'Имя должно содержать от 1 до 80 символов.', input: nameInput };
    }
    if (!EMAIL_PATTERN.test(email) || email.length > 254) {
      return { error: 'Укажите корректный email.', input: emailInput };
    }
    if (passwordInput.value.length < 10 || passwordInput.value.length > 256) {
      return { error: 'Пароль должен содержать от 10 до 256 символов.', input: passwordInput };
    }
    if (passwordConfirmInput.value !== passwordInput.value) {
      return { error: 'Пароли не совпадают.', input: passwordConfirmInput };
    }
    if (!termsInput.checked) {
      return { error: 'Необходимо принять условия регистрации.', input: termsInput };
    }
    if (!consentInput.checked) {
      return { error: 'Необходимо дать согласие на обработку персональных данных.', input: consentInput };
    }
    return {
      endpoint: '/api/auth/register',
      body: { displayName, email, password: passwordInput.value, termsAccepted: true },
      pendingLabel: 'Отправляем код…',
      onConflict: () => showExistingAccount(email),
      onSuccess: showCodeStep,
    };
  }

  function verifyRequest(form) {
    const codeInput = form.elements['verify-code'];
    if (codeInput.value.length !== 6) {
      return { error: 'Введите 6-значный код из письма.', input: codeInput };
    }
    return {
      endpoint: '/api/auth/register/verify',
      body: { token: registrationToken, code: codeInput.value },
      pendingLabel: 'Проверяем…',
      errorInputs: { 400: codeInput, 429: codeInput },
      // The same email may have signed up another way (e.g. Yandex) while the code was on its way.
      onConflict: () => showExistingAccount(registerForm.elements['register-email'].value.trim()),
    };
  }

  const AUTH_REQUESTS = { login: loginRequest, register: registrationRequest, verify: verifyRequest };

  async function submitAuthForm(form) {
    if (form.dataset.submitting === 'true') return;
    clearAuthError(form);

    const request = AUTH_REQUESTS[form.dataset.authForm](form);
    if (request.error) {
      showAuthError(form, request.error, request.input);
      return;
    }

    const submitButton = form.querySelector('.auth-form__submit');
    const idleLabel = submitButton.textContent;
    form.dataset.submitting = 'true';
    submitButton.disabled = true;
    submitButton.textContent = request.pendingLabel;
    let completed = false;

    try {
      const { response, payload } = await postJson(request.endpoint, request.body);
      // 410 means the pending registration expired or was replaced: the code step cannot finish it.
      if (response.status === 410) {
        showDetailsStep(payload.error);
        return;
      }
      if (response.status === 409 && request.onConflict) {
        request.onConflict();
        return;
      }
      if (!response.ok) {
        const error = new Error(payload.error || 'Не удалось выполнить запрос.');
        error.input = request.errorInputs?.[response.status];
        throw error;
      }
      if (request.onSuccess) {
        request.onSuccess(payload);
        return;
      }
      completed = true;
      window.location.assign(authNextPath);
    } catch (error) {
      showAuthError(form, error.message || 'Не удалось выполнить запрос.', error.input);
    } finally {
      if (!completed) {
        delete form.dataset.submitting;
        submitButton.disabled = false;
        submitButton.textContent = idleLabel;
      }
    }
  }

  menuToggle.addEventListener('click', () => setMenu(!body.classList.contains('nav-open')));

  document.querySelectorAll('[data-soon]').forEach(button => {
    button.addEventListener('click', () => {
      setMenu(false);
      showToast(button.dataset.soon);
    });
  });

  document.querySelectorAll('.landing-nav a').forEach(link => {
    link.addEventListener('click', () => setMenu(false));
  });

  loginForm?.querySelector('.password-help').addEventListener('toggle', event => {
    if (event.target.open) event.target.scrollIntoView({ block: 'nearest' });
  });

  // Delegated, because showcase cards are rendered later. A link keeps its href as the destination after sign-in.
  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-auth-open]');
    if (!trigger) return;
    event.preventDefault();
    setMenu(false);
    openAuth(trigger.dataset.authOpen, trigger instanceof HTMLAnchorElement ? trigger.pathname : undefined);
  });

  authTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => setAuthTab(tab.dataset.authTab));
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      const nextTab = authTabs[(index + direction + authTabs.length) % authTabs.length];
      setAuthTab(nextTab.dataset.authTab, true);
    });
  });

  authModal?.querySelectorAll('[data-auth-close]').forEach(button => {
    button.addEventListener('click', closeAuth);
  });

  authModal?.querySelectorAll('[data-auth-form]').forEach(form => {
    form.addEventListener('submit', event => {
      event.preventDefault();
      submitAuthForm(form);
    });
    form.addEventListener('input', event => {
      event.target.removeAttribute('aria-invalid');
      // A notice is a hint for the next step, so it stays while the teacher types.
      const errorBox = form.querySelector('.auth-form__error:not(.auth-form__error--notice)');
      if (errorBox) errorBox.textContent = '';
    });
  });

  // Accepts a pasted code with spaces or dashes.
  verifyForm?.elements['verify-code'].addEventListener('input', event => {
    event.target.value = event.target.value.replace(/\D/g, '').slice(0, 6);
  });
  resendButton?.addEventListener('click', resendRegistrationCode);
  verifyForm?.querySelector('[data-register-back]').addEventListener('click', () => showDetailsStep());

  authModal?.querySelectorAll('.auth-form__password-toggle').forEach(button => {
    button.addEventListener('click', () => {
      const input = button.closest('.auth-form__control').querySelector('input');
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(reveal));
      button.setAttribute('aria-label', reveal ? 'Скрыть пароль' : 'Показать пароль');
    });
  });

  // Escape and the Android back button cancel the dialog; the browser itself returns focus to where it was opened from.
  authModal?.addEventListener('close', () => body.classList.remove('auth-modal-open'));

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') setMenu(false);
  });

  window.matchMedia('(min-width: 861px)').addEventListener('change', event => {
    if (event.matches) setMenu(false);
  });

  renderShowcase();

  // The hero video matches desktop (16:10) and mobile (4:5) viewports and loads only when motion is welcome.
  const heroVideo = document.querySelector('.hero__video');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (heroVideo && !reducedMotion.matches) {
    const mobileHeroQuery = window.matchMedia('(max-width: 860px)');
    let activeHeroSrc = '';
    const syncHeroVideo = () => {
      const nextSrc = mobileHeroQuery.matches ? heroVideo.dataset.srcMobile : heroVideo.dataset.srcDesktop;
      if (!nextSrc || nextSrc === activeHeroSrc) return;
      activeHeroSrc = nextSrc;
      heroVideo.classList.remove('hero__video--playing');
      heroVideo.muted = true;
      heroVideo.autoplay = true;
      heroVideo.src = nextSrc;
      heroVideo.load();
      heroVideo.play().catch(() => {});
    };
    heroVideo.addEventListener('playing', () => heroVideo.classList.add('hero__video--playing'));
    syncHeroVideo();
    mobileHeroQuery.addEventListener('change', syncHeroVideo);
  }

  // The server sends guests here from closed pages such as the library.
  const requestedAuth = new URLSearchParams(window.location.search);
  if (requestedAuth.has('auth')) {
    openAuth(requestedAuth.get('auth'), requestedAuth.get('next'));
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  }

  showcasePrevious?.addEventListener('click', () => setShowcasePage(showcasePage - 1));
  showcaseNext?.addEventListener('click', () => setShowcasePage(showcasePage + 1));

  showcaseCarousel?.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') setShowcasePage(showcasePage - 1);
    if (event.key === 'ArrowRight') setShowcasePage(showcasePage + 1);
  });

  showcaseCarousel?.addEventListener('touchstart', event => {
    showcaseTouchStart = event.changedTouches[0].clientX;
  }, { passive: true });

  showcaseCarousel?.addEventListener('touchend', event => {
    if (showcaseTouchStart === null) return;
    const distance = event.changedTouches[0].clientX - showcaseTouchStart;
    if (Math.abs(distance) > 50) setShowcasePage(showcasePage + (distance < 0 ? 1 : -1));
    showcaseTouchStart = null;
  }, { passive: true });
})();
