// The snow a teacher turns on for the class. The page is white, so the snow is icy blue, and it stays
// sparse and see-through enough to work on the task under it. ClassEffects draws it frame by frame.
(function initClassSnowfall(root) {
  'use strict';
  const TAU = Math.PI * 2;
  const FADE_IN_S = 1.4, FADE_OUT_S = 1.8, DRIFT_GROWTH_S = 25, DRIFT_HEIGHT = 30;
  const SPRITE = 64, POINTER_REACH = 90;
  const between = (min, max) => min + Math.random() * (max - min);
  const sprite = paint => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SPRITE;
    const ctx = canvas.getContext('2d');
    ctx.translate(SPRITE / 2, SPRITE / 2);
    paint(ctx);
    return canvas;
  };
  // The far snow is soft dots, the near snow is six-armed crystals of a few patterns.
  function paintDot(ctx) {
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, SPRITE / 2);
    glow.addColorStop(0, 'rgba(160, 200, 246, 1)');
    glow.addColorStop(.5, 'rgba(176, 210, 248, .8)');
    glow.addColorStop(1, 'rgba(190, 218, 250, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-SPRITE / 2, -SPRITE / 2, SPRITE, SPRITE);
  }
  // `branches` are pairs: how far along the arm a twig starts and how long it is.
  const paintCrystal = branches => ctx => {
    ctx.strokeStyle = '#7db4f2';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    for (let arm = 0; arm < 6; arm++) {
      ctx.rotate(TAU / 6);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(0, -28);
      for (const [from, length] of branches) {
        for (const side of [-1, 1]) { ctx.moveTo(0, -from); ctx.lineTo(side * length * .82, -from - length * .58); }
      }
      ctx.stroke();
    }
  };

  function createSnowfall(width, height) {
    const dot = sprite(paintDot), crystals = [[[17, 10]], [[11, 8], [20, 7]], [[9, 11]]].map(branches => sprite(paintCrystal(branches)));
    let flakes = [], age = 0, stoppedAt = null, pointer = null;
    // The lie of the snow at the bottom of the screen: a few waves of different length.
    const waves = [[.9, 310], [.6, 170], [.35, 83]].map(([size, length]) => ({ size, length, phase: between(0, TAU) }));
    const profile = x => .62 + waves.reduce((sum, wave) => sum + wave.size * Math.sin(x / wave.length + wave.phase), 0) * .2;
    const drift = () => DRIFT_HEIGHT * (1 - Math.exp(-age / DRIFT_GROWTH_S));

    function flake() {
      const depth = Math.random() ** 1.7, crystal = depth > .32;
      return { x: between(0, width), y: between(-20, height), depth, crystal, image: crystal ? crystals[Math.floor(Math.random() * crystals.length)] : dot,
        size: crystal ? 9 + depth * 17 : between(5, 9), speed: 30 + depth * 62, alpha: crystal ? .5 + depth * .35 : .85,
        sway: between(.5, 1.2), phase: between(0, TAU), spin: between(-.7, .7), pushX: 0, pushY: 0 };
    }
    function resize(newWidth, newHeight) {
      width = newWidth; height = newHeight;
      const count = Math.round(Math.min(170, Math.max(45, width * height / 9500)));
      flakes = Array.from({ length: count }, flake).sort((a, b) => a.depth - b.depth);
    }
    function move(item, dt) {
      const wind = Math.sin(age * .23) * 16 + Math.sin(age * .61 + 1) * 8;
      // A flake near the pointer gets out of its way and then calms down.
      if (pointer) {
        const dx = item.x - pointer.x, dy = item.y - pointer.y, distance = Math.hypot(dx, dy) || 1;
        if (distance < POINTER_REACH) {
          const push = (1 - distance / POINTER_REACH) * 900 * dt;
          item.pushX += dx / distance * push; item.pushY += dy / distance * push;
        }
      }
      const calm = Math.exp(-2.2 * dt);
      item.pushX *= calm; item.pushY *= calm;
      item.x += (wind * (.4 + item.depth) + Math.sin(age * item.sway + item.phase) * 16 + item.pushX) * dt;
      item.y += (item.speed + item.pushY) * dt;
      if (item.y > height - drift() * .5 + item.size) { item.y = -item.size; item.x = between(0, width); item.pushX = item.pushY = 0; }
      if (item.x < -30) item.x = width + 25;
      else if (item.x > width + 30) item.x = -25;
    }
    function drawDrift(ctx) {
      const tall = drift(), top = height - tall * 1.2;
      const snow = ctx.createLinearGradient(0, top, 0, height);
      snow.addColorStop(0, '#f3f9ff');
      snow.addColorStop(1, '#cfe3fa');
      ctx.beginPath();
      for (let x = 0; x <= width + 12; x += 12) ctx.lineTo(x, height - tall * profile(x));
      ctx.strokeStyle = '#b4d2f5'; ctx.lineWidth = 2; ctx.stroke();
      ctx.lineTo(width + 12, height + 4); ctx.lineTo(0, height + 4); ctx.closePath();
      ctx.fillStyle = snow; ctx.fill();
    }
    resize(width, height);
    return {
      resize,
      pointAt(x, y) { pointer = { x, y }; },
      stop() { stoppedAt ??= age; },
      finished: () => stoppedAt !== null && age - stoppedAt >= FADE_OUT_S,
      draw(ctx, dt) {
        age += dt;
        const shown = Math.min(1, age / FADE_IN_S) * (stoppedAt === null ? 1 : Math.max(0, 1 - (age - stoppedAt) / FADE_OUT_S));
        ctx.save();
        for (const item of flakes) {
          move(item, dt);
          ctx.save();
          ctx.globalAlpha = shown * item.alpha;
          ctx.translate(item.x, item.y);
          if (item.crystal) ctx.rotate(age * item.spin + item.phase);
          ctx.drawImage(item.image, -item.size / 2, -item.size / 2, item.size, item.size);
          ctx.restore();
        }
        ctx.globalAlpha = shown;
        drawDrift(ctx);
        ctx.restore();
      },
    };
  }
  root.ClassSnowfall = { createSnowfall };
})(window);
