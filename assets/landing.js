(() => {
  'use strict';

  const body = document.body;
  const menuToggle = document.getElementById('menu-toggle');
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
  // Sending a code email can keep the server busy for up to ~40 s, so these requests wait a little longer.
  const MAIL_TIMEOUT_MS = 45_000;
  const { postJson, setAuthError, setAuthNotice, validEmail, checkNewPassword, setupPasswordReset, normalizeCode } = window.AuthForms;
  const closeReset = setupPasswordReset(loginForm);
  const pageParams = new URLSearchParams(window.location.search);
  // Other public pages name themselves in links to the landing, so we know which of them bring teachers.
  const cameFrom = pageParams.get('from') || '/';
  let authNextPath = '/app';
  let registrationToken = '';
  let resendTimer = null;

  const showcaseTrack = document.getElementById('lesson-showcase-track');
  const showcaseDots = document.querySelector('.lesson-showcase__dots');
  const showcasePrevious = document.querySelector('.lesson-showcase__arrow--previous');
  const showcaseNext = document.querySelector('.lesson-showcase__arrow--next');
  const showcaseCarousel = document.querySelector('.lesson-showcase__carousel');
  const showcaseCard = document.getElementById('showcase-card');
  // The same width turns the page of three cards into one card in landing.css.
  const phoneShowcase = window.matchMedia('(max-width: 700px)');
  let showcaseLessons = [];
  let showcasePageCount = 0;
  let showcasePage = 0;
  let showcaseTouchStart = null;

  const SKILL_ICONS = { Speaking: '◯', Grammar: '≡', Listening: '♫', Writing: '✎', Watching: '▷' };

  function createShowcaseCard(lesson) {
    const card = showcaseCard.content.firstElementChild.cloneNode(true);
    const set = (part, text) => { card.querySelector(`.showcase-card__${part}`).textContent = text; };
    card.href = `/library/${encodeURIComponent(lesson.id)}`;
    card.setAttribute('aria-label', `Открыть урок ${lesson.title}`);
    card.querySelector('img').src = `${card.href}/card.jpg?v=${lesson.revision}`;
    set('level', lesson.level);
    set('title', lesson.title);
    set('facts', [lesson.age_label, lesson.level, lesson.duration].filter(Boolean).join(' • '));
    set('description', lesson.description);
    card.querySelector('.showcase-card__skills').append(...lesson.skills.map(skill => {
      const label = document.createElement('span');
      const icon = document.createElement('b');
      icon.textContent = SKILL_ICONS[skill] ?? '▣';
      label.append(icon, skill);
      return label;
    }));
    return card;
  }

  function renderShowcase() {
    const size = phoneShowcase.matches ? 1 : 3;
    showcasePageCount = Math.ceil(showcaseLessons.length / size);
    showcasePage = 0;
    showcaseTrack.replaceChildren(...Array.from({ length: showcasePageCount }, (_, index) => {
      const page = document.createElement('div');
      page.className = 'lesson-showcase__page';
      page.setAttribute('role', 'group');
      page.setAttribute('aria-roledescription', 'страница');
      page.setAttribute('aria-label', `${index + 1} из ${showcasePageCount}`);
      page.append(...showcaseLessons.slice(index * size, (index + 1) * size).map(createShowcaseCard));
      return page;
    }));
    showcaseDots.replaceChildren(...Array.from({ length: showcasePageCount }, (_, index) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.setAttribute('aria-label', `Перейти на страницу ${index + 1}`);
      dot.addEventListener('click', () => setShowcasePage(index));
      return dot;
    }));
    [showcasePrevious, showcaseNext, showcaseDots].forEach(control => { control.hidden = showcasePageCount < 2; });
    updateShowcase();
  }

  // Admins choose the lessons in the library. Without them the page has no showcase and no links to it.
  async function loadShowcase() {
    try {
      const response = await fetch('/api/showcase');
      if (response.ok) showcaseLessons = (await response.json()).lessons;
    } catch (_error) {
      // Offline: the rest of the page works without the showcase.
    }
    if (!showcaseLessons.length) {
      document.querySelectorAll('#lesson-showcase, a[href="#lesson-showcase"]').forEach(element => element.remove());
      return;
    }
    renderShowcase();
    phoneShowcase.addEventListener('change', renderShowcase);
  }

  function updateShowcase() {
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
    showcasePage = (page + showcasePageCount) % showcasePageCount;
    updateShowcase();
  }

  function setMenu(open) {
    body.classList.toggle('nav-open', open);
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
  }

  function setAuthTab(name, moveFocus = false) {
    closeReset();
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

  // Signing in from the window returns the teacher to the page they were heading to.
  function openAuth(name, nextPath) {
    if (!authModal) return;
    authNextPath = safeNextPath(nextPath);
    authModal.querySelectorAll('.yandex-auth__button').forEach(link => {
      link.href = `/api/auth/yandex?${new URLSearchParams({ next: authNextPath, from: cameFrom })}`;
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

  function setRegisterStep(step) {
    authPanels.register.querySelectorAll('[data-register-step]').forEach(element => {
      element.hidden = element.dataset.registerStep !== step;
    });
  }

  function showCodeStep({ email, token, resendAfter }) {
    registrationToken = token;
    authPanels.register.querySelector('[data-register-email]').textContent = email;
    verifyForm.reset();
    setAuthError(verifyForm);
    setRegisterStep('code');
    resendTimer = window.startResendCountdown(resendButton, resendAfter);
    verifyForm.elements['verify-code'].focus();
  }

  // The form keeps what the teacher typed, so after an expired code it only needs to be sent again.
  function showDetailsStep(message) {
    window.clearInterval(resendTimer);
    registrationToken = '';
    setRegisterStep('details');
    setAuthError(registerForm, message);
    registerForm.elements['register-email'].focus();
  }

  // An existing account cannot be registered again, so the teacher continues on the sign-in tab.
  function showExistingAccount(email) {
    window.clearInterval(resendTimer);
    registrationToken = '';
    setRegisterStep('details');
    setAuthTab('login');
    loginForm.elements['login-email'].value = email;
    loginForm.elements['login-password'].value = '';
    setAuthNotice(loginForm, 'Аккаунт с этим email уже есть — войдите по паролю или через Яндекс ID.');
    loginForm.elements['login-password'].focus();
  }

  async function resendRegistrationCode() {
    setAuthError(verifyForm);
    resendButton.disabled = true;
    try {
      const { response, payload } = await postJson('/api/auth/register/resend', { token: registrationToken }, { timeoutMs: MAIL_TIMEOUT_MS });
      if (response.status === 410) {
        showDetailsStep(payload.error);
        return;
      }
      if (!response.ok) {
        setAuthError(verifyForm, payload.error || 'Не удалось отправить код.');
        resendTimer = window.startResendCountdown(resendButton, payload.retryAfter);
        return;
      }
      resendTimer = window.startResendCountdown(resendButton, payload.resendAfter);
      verifyForm.elements['verify-code'].focus();
    } catch (error) {
      setAuthError(verifyForm, error.message);
      resendTimer = window.startResendCountdown(resendButton, 0);
    }
  }

  function loginRequest(form) {
    const emailInput = form.elements['login-email'];
    const passwordInput = form.elements['login-password'];
    const email = emailInput.value.trim();

    if (!validEmail(email)) {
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
    if (!validEmail(email)) {
      return { error: 'Укажите корректный email.', input: emailInput };
    }
    const passwordError = checkNewPassword(passwordInput, passwordConfirmInput);
    if (passwordError) return passwordError;
    if (!termsInput.checked) {
      return { error: 'Необходимо принять условия регистрации.', input: termsInput };
    }
    if (!consentInput.checked) {
      return { error: 'Необходимо дать согласие на обработку персональных данных.', input: consentInput };
    }
    return {
      endpoint: '/api/auth/register',
      body: { displayName, email, password: passwordInput.value, termsAccepted: true, from: cameFrom },
      timeoutMs: MAIL_TIMEOUT_MS,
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
    setAuthError(form);

    const request = AUTH_REQUESTS[form.dataset.authForm](form);
    if (request.error) {
      setAuthError(form, request.error, request.input);
      return;
    }

    const submitButton = form.querySelector('.auth-form__submit');
    const idleLabel = submitButton.textContent;
    form.dataset.submitting = 'true';
    submitButton.disabled = true;
    submitButton.textContent = request.pendingLabel;
    let completed = false;

    try {
      const { response, payload } = await postJson(request.endpoint, request.body, { timeoutMs: request.timeoutMs });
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
      setAuthError(form, error.message || 'Не удалось выполнить запрос.', error.input);
    } finally {
      if (!completed) {
        delete form.dataset.submitting;
        submitButton.disabled = false;
        submitButton.textContent = idleLabel;
      }
    }
  }

  menuToggle.addEventListener('click', () => setMenu(!body.classList.contains('nav-open')));

  document.querySelectorAll('.landing-nav a').forEach(link => {
    link.addEventListener('click', () => setMenu(false));
  });

  // A link keeps its href as the destination after sign-in.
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

  verifyForm?.elements['verify-code'].addEventListener('input', normalizeCode);
  resendButton?.addEventListener('click', resendRegistrationCode);
  verifyForm?.querySelector('[data-register-back]').addEventListener('click', () => showDetailsStep());

  // Escape and the Android back button cancel the dialog; the browser itself returns focus to where it was opened from.
  authModal?.addEventListener('close', () => {
    closeReset();
    body.classList.remove('auth-modal-open');
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') setMenu(false);
  });

  window.matchMedia('(min-width: 861px)').addEventListener('change', event => {
    if (event.matches) setMenu(false);
  });

  loadShowcase();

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
  if (pageParams.has('auth')) {
    openAuth(pageParams.get('auth'), pageParams.get('next'));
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
