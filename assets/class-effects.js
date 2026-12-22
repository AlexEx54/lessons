// Mood of a live class: the teacher celebrates a success or lets it snow, and everyone in the class sees it.
// A celebration plays once; the snow is a state of the room, so the server repeats it to whoever joins later.
(() => {
  'use strict';
  // Sharp enough for moving pictures, and almost half the pixels of a retina screen: the page may be in a video call.
  const MAX_PIXEL_RATIO = 1.5, MAX_FRAME_S = .05;
  // With reduced motion a celebration is one still picture that fades in and out, and the snow stays off this screen.
  const STILL = { kind: 'trophy', at: 2.6, duration: 2.8, fade: .5 };
  window.ClassEffects = { create({ role, send, onCelebrate }) {
    const { kinds, createScene } = window.ClassCelebrations;
    const canvas = document.getElementById('lesson-effects-layer'), ctx = canvas.getContext('2d');
    const celebrateButton = document.getElementById('lesson-celebrate'), snowButton = document.getElementById('lesson-snow');
    const stillOnly = window.matchMedia('(prefers-reduced-motion: reduce)');
    let connected = false, snowing = false, scene = null, snowfall = null, frame = 0, lastFrameAt = 0, width = 0, height = 0;

    function fit() {
      const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      width = window.innerWidth; height = window.innerHeight;
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    }
    // The canvas exists for the browser only while something is on it.
    function wake() {
      if (frame) return;
      canvas.hidden = false;
      fit();
      lastFrameAt = performance.now();
      frame = window.requestAnimationFrame(paint);
    }
    function paint(now) {
      ctx.clearRect(0, 0, width, height);
      const dt = Math.min(MAX_FRAME_S, Math.max(0, (now - lastFrameAt) / 1000));
      lastFrameAt = now;
      if (scene) {
        const t = Math.max(0, (now - scene.startedAt) / 1000);
        if (t < scene.duration) scene.draw(ctx, t);
        else { scene = null; canvas.style.opacity = ''; }
      }
      if (snowfall) {
        snowfall.draw(ctx, dt);
        if (snowfall.finished()) snowfall = null;
      }
      if (scene || snowfall) { frame = window.requestAnimationFrame(paint); return; }
      frame = 0;
      canvas.hidden = true;
      canvas.width = canvas.height = 0;
    }
    window.addEventListener('resize', () => {
      if (!frame) return;
      fit();
      snowfall?.resize(width, height);
    });
    window.addEventListener('pointermove', event => snowfall?.pointAt(event.clientX, event.clientY), { passive: true });

    function stillScene() {
      const picture = createScene(STILL.kind, width, height);
      return { duration: STILL.duration, draw(target, t) {
        canvas.style.opacity = String(Math.min(1, t / STILL.fade, (STILL.duration - t) / STILL.fade));
        picture.draw(target, STILL.at);
      } };
    }
    function celebrate(kind) {
      wake();
      scene = { ...(stillOnly.matches ? stillScene() : createScene(kind, width, height)), startedAt: performance.now() };
      return scene.duration;
    }
    function showSnow(on) {
      snowing = on;
      snowButton.setAttribute('aria-pressed', String(on));
      snowButton.title = on ? 'Остановить снег' : 'Включить снег';
      if (!on) { snowfall?.stop(); return; }
      if (stillOnly.matches) return;
      wake();
      snowfall = window.ClassSnowfall.createSnowfall(width, height);
    }

    // All five come up before any of them repeats, and never the same one twice in a row.
    let queue = [], lastKind = null;
    function nextKind() {
      if (!queue.length) {
        queue = [...kinds];
        for (let i = queue.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [queue[i], queue[j]] = [queue[j], queue[i]];
        }
        if (queue[0] === lastKind) queue.push(queue.shift());
      }
      lastKind = queue.shift();
      return lastKind;
    }
    let celebrating = false;
    function updateButtons() {
      celebrateButton.disabled = !connected || celebrating;
      snowButton.disabled = !connected;
    }
    if (role === 'teacher') {
      document.getElementById('lesson-effects').hidden = false;
      celebrateButton.addEventListener('click', () => {
        const kind = nextKind();
        send({ type: 'celebrate', kind });
        onCelebrate?.();
        celebrating = true;
        updateButtons();
        window.setTimeout(() => { celebrating = false; updateButtons(); }, celebrate(kind) * 1000);
      });
      // The snow starts for everyone at once, the teacher included, when the server confirms it.
      snowButton.addEventListener('click', () => send({ type: 'snow', on: !snowing }));
    }
    updateButtons();
    return {
      setConnected(value) { connected = value; updateButtons(); },
      receive(message) {
        if (message.type === 'snow') { if (message.on !== snowing) showSnow(message.on); }
        else if (kinds.includes(message.kind)) celebrate(message.kind);
      },
    };
  } };
})();
