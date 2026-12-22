// The celebrations a teacher sends to the class. ClassEffects plays them and the server checks their names.
// A scene is built once for a screen size; after that every frame depends on the time alone:
// `draw(ctx, t)` paints the moment `t` seconds after the start.
(function initClassCelebrations(root) {
  'use strict';
  const TAU = Math.PI * 2;
  const PALETTE = [
    { base: '#ff4d6d', light: '#ff9fb1', dark: '#cf2447' },
    { base: '#ff9f1c', light: '#ffd08a', dark: '#d97a00' },
    { base: '#ffd23f', light: '#ffeb9c', dark: '#e0a800' },
    { base: '#2ec4a6', light: '#8fe8d5', dark: '#16957c' },
    { base: '#3f9bff', light: '#a3d0ff', dark: '#1c6fd0' },
    { base: '#7b5cff', light: '#bcabff', dark: '#5334d6' },
    { base: '#f764b8', light: '#ffb3de', dark: '#cc3a8d' },
  ];
  const PRAISE = 'Great job!';

  const between = (min, max) => min + Math.random() * (max - min);
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const times = (count, make) => Array.from({ length: Math.round(count) }, (_, index) => make(index));
  // Goes from 0 to 1 while `t` goes from `from` to `to`.
  const ramp = (t, from, to) => clamp((t - from) / (to - from), 0, 1);
  // Overshoots its target a little, so things pop into place.
  const popIn = p => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;
  const fadeInOut = (t, duration, fadeIn, fadeOut) => Math.min(ramp(t, 0, fadeIn), 1 - ramp(t, duration - fadeOut, duration));

  function veil(ctx, { width, height }, color, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
  function roundedRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + width, y, x + width, y + height, radius);
    ctx.arcTo(x + width, y + height, x, y + height, radius);
    ctx.arcTo(x, y + height, x, y, radius);
    ctx.arcTo(x, y, x + width, y, radius);
    ctx.closePath();
  }
  function starPath(ctx, radius, points = 5, inner = .52) {
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const angle = i * Math.PI / points - Math.PI / 2, r = i % 2 ? radius * inner : radius;
      ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
    }
    ctx.closePath();
  }
  function heartPath(ctx, r) {
    ctx.beginPath();
    ctx.moveTo(0, r);
    ctx.bezierCurveTo(-r * 1.5, r * .05, -r * 1.05, -r * 1.15, 0, -r * .45);
    ctx.bezierCurveTo(r * 1.05, -r * 1.15, r * 1.5, r * .05, 0, r);
    ctx.closePath();
  }
  // A four-pointed glint.
  function sparkle(ctx, x, y, radius, color, alpha) {
    if (radius <= 0 || alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.translate(x, y);
    ctx.fillStyle = color;
    starPath(ctx, radius, 4, .28);
    ctx.fill();
    ctx.restore();
  }
  // The friendly face of the big stars and the cup.
  function face(ctx, size) {
    ctx.save();
    ctx.fillStyle = 'rgba(255, 110, 110, .5)';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * size * .62, size * .2, size * .17, size * .11, 0, 0, TAU);
      ctx.fill();
    }
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#5b3410';
      ctx.beginPath();
      ctx.ellipse(side * size * .36, -size * .08, size * .12, size * .17, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(side * size * .36 + size * .04, -size * .15, size * .05, 0, TAU);
      ctx.fill();
    }
    ctx.strokeStyle = '#5b3410';
    ctx.lineWidth = size * .09;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, size * .1, size * .22, Math.PI * .12, Math.PI * .88);
    ctx.stroke();
    ctx.restore();
  }

  // A piece of paper: turns over as it falls, showing a darker back.
  function paper(unit) {
    return { color: pick(PALETTE), shape: pick(['strip', 'strip', 'strip', 'dot', 'curl']), size: between(10, 18) * unit,
      angle: between(0, TAU), turn: between(-2.5, 2.5), flip: between(5, 11), phase: between(0, TAU) };
  }
  function drawPaper(ctx, piece, x, y, age) {
    const flip = Math.cos(age * piece.flip + piece.phase), { size } = piece;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(piece.angle + age * piece.turn);
    if (piece.shape === 'curl') {
      ctx.strokeStyle = piece.color.base;
      ctx.lineWidth = size * .3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i <= 14; i++) ctx.lineTo((i - 7) * size * .24, Math.sin(i * .95 + age * piece.flip) * size * .42);
      ctx.stroke();
    } else {
      ctx.scale(1, Math.abs(flip) * .92 + .08);
      ctx.fillStyle = flip > 0 ? piece.color.base : piece.color.dark;
      if (piece.shape === 'dot') {
        ctx.beginPath();
        ctx.arc(0, 0, size * .5, 0, TAU);
        ctx.fill();
      } else ctx.fillRect(-size * .5, -size * .32, size, size * .64);
    }
    ctx.restore();
  }
  // Paper thrown `reachX`, `reachY` far: air stops the throw, then the piece flutters down at its own speed.
  const DRAG = 2.4;
  function drawThrown(ctx, piece, age) {
    if (age <= 0) return;
    const thrown = 1 - Math.exp(-DRAG * age);
    drawPaper(ctx, piece,
      piece.x + piece.reachX * thrown + Math.sin(age * piece.sway + piece.phase) * piece.size * 1.6 * thrown,
      piece.y - piece.reachY * thrown + piece.fall * (age - thrown / DRAG), age);
  }

  // Where the sparks of a firework fly: directions of length up to 1.
  const BURSTS = {
    // The golden angle spreads the sparks evenly over a sphere, seen here from the side.
    ball: () => times(170, i => {
      const angle = i * 2.39996, r = Math.sqrt(1 - (1 - 2 * (i + .5) / 170) ** 2) * between(.94, 1);
      return [Math.cos(angle) * r, Math.sin(angle) * r];
    }),
    rings: () => [...times(44, i => [Math.cos(i / 44 * TAU), Math.sin(i / 44 * TAU)]),
      ...times(26, i => [Math.cos(i / 26 * TAU) * .5, Math.sin(i / 26 * TAU) * .5])],
    heart: () => times(60, i => {
      const a = i / 60 * TAU;
      return [16 * Math.sin(a) ** 3 / 17, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 17];
    }),
    star: () => times(70, i => {
      const corner = i / 7, k = corner % 1, at = n => [Math.cos(n * Math.PI / 5 - Math.PI / 2) * (n % 2 ? .45 : 1), Math.sin(n * Math.PI / 5 - Math.PI / 2) * (n % 2 ? .45 : 1)];
      const [ax, ay] = at(Math.floor(corner)), [bx, by] = at(Math.floor(corner) + 1);
      return [ax + (bx - ax) * k, ay + (by - ay) * k];
    }),
    willow: () => times(130, i => {
      const angle = i * 2.39996, r = between(.45, 1);
      return [Math.cos(angle) * r, Math.sin(angle) * r];
    }),
  };
  function fireworks(size) {
    const { width, height, unit } = size, duration = 6, RISE = .7;
    const start = Math.random(), first = Math.floor(between(0, PALETTE.length)), color = i => PALETTE[(first + i * 2) % PALETTE.length];
    const shapes = ['ball', 'heart', 'rings', 'ball', 'star', 'rings'];
    const shell = (launch, shape, x, y, radius, paint) => ({ launch, shape, x, y, radius, color: paint,
      life: shape === 'willow' ? 2.2 : 1.75, drift: between(-60, 60) * unit,
      sparks: BURSTS[shape]().map(([dx, dy]) => ({ dx, dy, phase: between(0, TAU) })) });
    const shells = shapes.map((shape, i) => shell(.1 + i * .43, shape,
      // The golden ratio spreads the bursts over the sky without clumps.
      width * (.14 + .72 * ((start + i * .618) % 1)), height * between(.18, .44), between(165, 225) * unit, color(i)));
    shells.push(shell(2.9, 'ball', width * .24, height * .34, 215 * unit, color(6)),
      shell(3.05, 'willow', width * .5, height * .25, 300 * unit, { base: '#ffc94d', light: '#fff0bf' }),
      shell(2.98, 'ball', width * .76, height * .34, 215 * unit, color(7)));
    const sky = times(70, () => ({ x: between(0, width), y: between(0, height * .8), r: between(.6, 1.7), phase: between(0, TAU) }));

    function drawRocket(ctx, rocket, p) {
      const at = q => [rocket.x + rocket.drift * (1 - q), height - (height - rocket.y) * (1 - (1 - q) ** 2)];
      const [x, y] = at(p), [tailX, tailY] = at(Math.max(0, p - .16));
      const trail = ctx.createLinearGradient(tailX, tailY, x, y);
      trail.addColorStop(0, 'rgba(255, 190, 90, 0)');
      trail.addColorStop(1, 'rgba(255, 236, 190, .95)');
      ctx.strokeStyle = trail;
      ctx.lineWidth = 3 * unit;
      ctx.beginPath(); ctx.moveTo(tailX, tailY); ctx.lineTo(x, y); ctx.stroke();
    }
    function drawBurst(ctx, burst, age) {
      const { x, y, radius, color, life } = burst, pull = burst.shape === 'willow' ? 95 : 42;
      if (age < .45) {
        const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
        glow.addColorStop(0, color.light);
        glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.globalAlpha = .3 * (1 - age / .45);
        ctx.fillStyle = glow;
        ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      }
      const at = moment => ({ spread: radius * (1 - Math.exp(-3 * moment)), sag: pull * unit * moment ** 2 });
      const head = at(age), alpha = 1 - (age / life) ** 2.4;
      // All sparks of a burst share one path, so hundreds of them cost a stroke per layer.
      function strokeSparks(trail, strokeStyle, lineWidth, strength) {
        const tail = at(Math.max(0, age - trail));
        ctx.beginPath();
        for (const spark of burst.sparks) {
          if (age > life * .6 && Math.sin(age * 26 + spark.phase) < -.3) continue;
          ctx.moveTo(x + spark.dx * tail.spread, y + spark.dy * tail.spread + tail.sag);
          ctx.lineTo(x + spark.dx * head.spread, y + spark.dy * head.spread + head.sag);
        }
        ctx.globalAlpha = alpha * strength; ctx.strokeStyle = strokeStyle; ctx.lineWidth = lineWidth * unit; ctx.stroke();
      }
      // From the long faint tail to the short bright head, with a soft glow around it.
      const trail = burst.shape === 'willow' ? .5 : .28;
      strokeSparks(trail, color.base, 1.4, .4);
      strokeSparks(trail * .55, color.base, 2.2, .6);
      strokeSparks(trail * .2, color.base, 6, .35);
      strokeSparks(trail * .2, color.light, 2.6, 1);
    }
    return { duration, draw(ctx, t) {
      const night = fadeInOut(t, duration, .35, .7);
      veil(ctx, size, '#0b0a26', night * .9);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.fillStyle = '#fff';
      for (const star of sky) {
        ctx.globalAlpha = night * (.35 + .3 * Math.sin(t * 2 + star.phase));
        ctx.beginPath(); ctx.arc(star.x, star.y, star.r, 0, TAU); ctx.fill();
      }
      ctx.globalCompositeOperation = 'lighter';
      for (const item of shells) {
        const age = t - item.launch;
        ctx.globalAlpha = 1;
        if (age > 0 && age < RISE) drawRocket(ctx, item, age / RISE);
        else if (age >= RISE && age < RISE + item.life) drawBurst(ctx, item, age - RISE);
      }
      ctx.restore();
    } };
  }

  function confetti({ width, height, unit }) {
    const duration = 5.6, volleys = [.3, .8, 1.3], count = 52 * clamp(width / 1200, .5, 1.2);
    const corner = side => side < 0 ? -6 * unit : width + 6 * unit;
    const pieces = [-1, 1].flatMap(side => volleys.flatMap(at => times(count, () => ({ ...paper(unit), at: at + between(0, .09),
      x: corner(side) - side * 70 * unit, y: height - 82 * unit,
      reachX: -side * between(.02, .62) * width, reachY: between(.35, 1.02) * height,
      fall: height * between(.24, .42), sway: between(1.5, 3.5) }))));
    function popper(ctx, side, t) {
      const shown = popIn(ramp(t, 0, .28)) * (1 - ramp(t, 1.9, 2.3));
      const kick = volleys.reduce((sum, at) => sum + (t > at ? Math.exp(-(t - at) * 9) : 0), 0);
      if (shown <= 0) return;
      ctx.save();
      ctx.translate(corner(side), height + 6 * unit);
      ctx.scale(-side * unit, unit);
      ctx.rotate(Math.PI * .27);
      ctx.translate(0, (1 - shown) * 190 + kick * 16);
      // The cone stands on its tip and opens towards the middle of the screen.
      ctx.beginPath(); ctx.moveTo(-34, -112); ctx.lineTo(34, -112); ctx.lineTo(7, 0); ctx.lineTo(-7, 0); ctx.closePath();
      ctx.fillStyle = '#7b5cff'; ctx.fill();
      ctx.save(); ctx.clip();
      ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 12;
      for (let y = -150; y < 20; y += 34) { ctx.beginPath(); ctx.moveTo(-50, y); ctx.lineTo(50, y + 34); ctx.stroke(); }
      ctx.restore();
      ctx.fillStyle = '#4b2fd0';
      ctx.beginPath(); ctx.ellipse(0, -112, 34, 11, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
    return { duration, draw(ctx, t) {
      ctx.save();
      ctx.globalAlpha = 1 - ramp(t, duration - .7, duration);
      for (const piece of pieces) drawThrown(ctx, piece, t - piece.at);
      popper(ctx, -1, t);
      popper(ctx, 1, t);
      ctx.restore();
    } };
  }

  function balloons({ width, height, unit }) {
    const count = clamp(Math.round(width / 80), 8, 20), first = Math.floor(between(0, PALETTE.length));
    const list = times(count, i => {
      const r = between(40, 66) * unit, rise = between(3.3, 4.3);
      return { r, rise, x: (i + between(.2, .8)) / count * width, at: between(0, 1.5), heart: i % 3 === 1, color: PALETTE[(first + i * 3) % PALETTE.length],
        sway: between(.9, 1.5), phase: between(0, TAU), popAt: i % 4 === 2 ? rise * between(.55, .75) : Infinity,
        bits: times(16, () => ({ ...paper(unit * .8), x: 0, y: 0, reachX: between(-1, 1) * r * 2.4, reachY: between(-.6, 1) * r * 2.4, fall: 170 * unit, sway: between(2, 4) })) };
    }).sort((a, b) => a.r - b.r);
    const duration = Math.max(...list.map(balloon => balloon.at + balloon.rise));
    const place = (balloon, age) => [balloon.x + Math.sin(age * balloon.sway * 2 + balloon.phase) * 20 * unit,
      height + balloon.r * 1.4 - (height + balloon.r * 5.4) * (age / balloon.rise)];
    function drawBalloon(ctx, { r, color, heart, phase, sway }, age) {
      ctx.rotate(Math.cos(age * sway * 2 + phase) * .09);
      ctx.strokeStyle = 'rgba(90, 90, 120, .55)';
      ctx.lineWidth = 1.6 * unit;
      ctx.beginPath();
      for (let i = 0; i <= 12; i++) ctx.lineTo(Math.sin(i * .55 - age * 4 + phase) * i * .55 * unit, r * 1.16 + i * r * .16);
      ctx.stroke();
      ctx.fillStyle = color.dark;
      ctx.beginPath(); ctx.moveTo(0, r * 1.02); ctx.lineTo(-r * .13, r * 1.22); ctx.lineTo(r * .13, r * 1.22); ctx.closePath(); ctx.fill();
      const skin = ctx.createRadialGradient(-r * .35, -r * .45, r * .08, 0, 0, r * 1.25);
      skin.addColorStop(0, color.light);
      skin.addColorStop(.45, color.base);
      skin.addColorStop(1, color.dark);
      ctx.fillStyle = skin;
      if (heart) heartPath(ctx, r * 1.08);
      else {
        ctx.beginPath();
        ctx.moveTo(0, r * 1.08);
        ctx.bezierCurveTo(-r * .55, r * .92, -r * .92, r * .35, -r * .92, -r * .16);
        ctx.bezierCurveTo(-r * .92, -r * 1.36, r * .92, -r * 1.36, r * .92, -r * .16);
        ctx.bezierCurveTo(r * .92, r * .35, r * .55, r * .92, 0, r * 1.08);
        ctx.closePath();
      }
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, .55)';
      ctx.beginPath(); ctx.ellipse(-r * .42, -r * .45, r * .12, r * .24, .55, 0, TAU); ctx.fill();
    }
    return { duration, draw(ctx, t) {
      for (const balloon of list) {
        const age = t - balloon.at, popped = age - balloon.popAt;
        if (age <= 0 || age > balloon.rise || popped > 1.1) continue;
        ctx.save();
        ctx.translate(...place(balloon, Math.min(age, balloon.popAt)));
        if (popped > 0) {
          ctx.globalAlpha = 1 - ramp(popped, .6, 1.1);
          for (const bit of balloon.bits) drawThrown(ctx, bit, popped + .04);
        } else drawBalloon(ctx, balloon, age);
        ctx.restore();
      }
    } };
  }

  function stars({ width, height, unit }) {
    const BOUNCE = .2, count = clamp(Math.round(width / 36), 14, 40);
    const list = times(count, i => {
      const r = (i % 3 ? between(13, 22) : between(28, 42)) * unit, fall = between(.95, 1.3), drop = height + r * 1.2;
      return { r, fall, drop, smiling: i % 3 === 0, x: ((i * .618 + .1) % 1) * width, at: i / count * 2.2, drift: between(-1, 1) * 70 * unit,
        spin: between(-1, 1) * 2.2, tilt: between(-.4, .4), bits: times(9, k => ({ angle: Math.PI + (k + .5) / 9 * Math.PI, reach: between(1.3, 2.4) * r })) };
    }).sort((a, b) => a.r - b.r);
    // One fall, two hops, a moment on the ground, and the star pops away.
    const hop = star => 2 * star.fall * Math.sqrt(BOUNCE), REST = .45;
    const settle = star => star.fall + hop(star) * (1 + Math.sqrt(BOUNCE));
    const duration = Math.max(...list.map(star => star.at + settle(star) + REST));
    function place(star, age) {
      let lift, rest = age - star.fall;
      if (rest < 0) lift = star.drop * (1 - (age / star.fall) ** 2);
      else {
        let length = hop(star), top = star.drop * BOUNCE;
        if (rest > length) { rest -= length; length *= Math.sqrt(BOUNCE); top *= BOUNCE; }
        const p = Math.min(1, rest / length);
        lift = 4 * top * p * (1 - p);
      }
      return [star.x + star.drift * age, height - star.r * .85 - lift];
    }
    return { duration, draw(ctx, t) {
      for (const star of list) {
        const age = t - star.at, landed = age - star.fall, end = settle(star);
        if (age <= 0 || age > end + REST) continue;
        for (let i = 1; i <= 6; i++) {
          const past = age - i * .045;
          if (past <= 0 || landed > .25) break;
          const [x, y] = place(star, past);
          sparkle(ctx, x + Math.sin(i * 7 + star.x) * star.r * .55, y - star.r * .4, star.r * (.5 - i * .055), i % 2 ? '#ffc22e' : '#ff9f1c', .85 - i * .12);
        }
        if (landed > 0 && landed < .5) {
          const p = landed / .5;
          for (const { angle, reach } of star.bits) {
            sparkle(ctx, star.x + star.drift * star.fall + Math.cos(angle) * reach * (.4 + p), height - star.r * .3 + Math.sin(angle) * reach * (.3 + p), star.r * .32 * (1 - p), '#ffb21a', 1 - p);
          }
        }
        const [x, y] = place(star, age);
        // Squashes for a moment on landing.
        const squash = landed > 0 ? Math.exp(-landed * 14) * .28 : 0, size = 1 - ramp(age, end + REST - .22, end + REST);
        ctx.save();
        ctx.translate(x, y + star.r * squash * .8);
        ctx.scale(size * (1 + squash), size * (1 - squash));
        ctx.rotate(star.tilt + star.spin * Math.max(0, star.fall - age));
        const gold = ctx.createLinearGradient(0, -star.r, 0, star.r);
        gold.addColorStop(0, '#ffe980');
        gold.addColorStop(1, '#ffb114');
        ctx.lineJoin = 'round';
        starPath(ctx, star.r * .86);
        ctx.strokeStyle = '#ef9400'; ctx.lineWidth = star.r * .42; ctx.stroke();
        ctx.strokeStyle = gold; ctx.lineWidth = star.r * .26; ctx.stroke();
        ctx.fillStyle = gold; ctx.fill();
        if (star.smiling) face(ctx, star.r * .62);
        ctx.restore();
      }
    } };
  }

  function drawCup(ctx) {
    const gold = ctx.createLinearGradient(-75, 0, 75, 0);
    gold.addColorStop(0, '#f7a814'); gold.addColorStop(.3, '#ffe27a'); gold.addColorStop(.62, '#ffc938'); gold.addColorStop(1, '#e88f00');
    ctx.save();
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      for (const [color, lineWidth] of [['#e08a00', 19], ['#ffd04a', 11]]) {
        ctx.strokeStyle = color; ctx.lineWidth = lineWidth;
        ctx.beginPath(); ctx.moveTo(side * 66, -76); ctx.bezierCurveTo(side * 128, -88, side * 120, 2, side * 46, 14); ctx.stroke();
      }
    }
    ctx.fillStyle = '#e08a00'; ctx.beginPath(); ctx.moveTo(-13, 46); ctx.lineTo(13, 46); ctx.lineTo(26, 88); ctx.lineTo(-26, 88); ctx.closePath(); ctx.fill();
    ctx.fillStyle = gold;
    ctx.beginPath(); ctx.moveTo(-74, -92); ctx.lineTo(74, -92); ctx.bezierCurveTo(74, 8, 40, 56, 0, 58); ctx.bezierCurveTo(-40, 56, -74, 8, -74, -92); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, .5)';
    ctx.beginPath(); ctx.moveTo(-57, -72); ctx.quadraticCurveTo(-56, -18, -36, 14); ctx.quadraticCurveTo(-46, -22, -44, -72); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffdf73'; roundedRect(ctx, -84, -108, 168, 24, 12); ctx.fill();
    ctx.fillStyle = 'rgba(224, 138, 0, .45)'; ctx.fillRect(-73, -84, 146, 5);
    ctx.fillStyle = gold; roundedRect(ctx, -46, 82, 92, 16, 8); ctx.fill();
    ctx.fillStyle = '#5a39e0'; roundedRect(ctx, -60, 96, 120, 34, 9); ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, .16)'; roundedRect(ctx, -60, 96, 120, 11, 5); ctx.fill();
    ctx.translate(4, -30);
    face(ctx, 48);
    ctx.restore();
  }
  function drawPraise(ctx) {
    ctx.save();
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#c9285a';
      ctx.beginPath(); ctx.moveTo(side * 122, 14); ctx.lineTo(side * 184, 14); ctx.lineTo(side * 164, 43); ctx.lineTo(side * 184, 72); ctx.lineTo(side * 122, 72); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#8f1640';
      ctx.beginPath(); ctx.moveTo(side * 144, 58); ctx.lineTo(side * 122, 72); ctx.lineTo(side * 122, 58); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#ff4d79'; roundedRect(ctx, -144, 0, 288, 58, 7); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '800 33px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(PRAISE, 0, 31);
    ctx.restore();
  }
  function trophy(size) {
    const { width, height, unit } = size, duration = 5, x = width / 2, y = height * .45, scale = 1.3 * unit;
    const pieces = times(110, () => {
      const angle = between(-Math.PI * .96, -Math.PI * .04), reach = between(.35, 1) * 520 * unit;
      return { ...paper(unit), at: .5 + between(0, .08), x, y, reachX: Math.cos(angle) * reach * 1.25, reachY: -Math.sin(angle) * reach, fall: height * between(.2, .34), sway: between(1.5, 3.5) };
    });
    const glints = times(14, i => ({ angle: i / 14 * TAU + between(-.15, .15), reach: between(165, 260) * scale, r: between(9, 19) * scale, phase: between(0, TAU) }));
    return { duration, draw(ctx, t) {
      const shown = fadeInOut(t, duration, .35, .5), cup = popIn(ramp(t, .15, .65)) * (1 - ramp(t, duration - .4, duration) ** 2);
      veil(ctx, size, '#1d1052', shown * .84);
      ctx.save();
      ctx.translate(x, y);
      const reach = Math.max(width, height) * .62, light = ctx.createRadialGradient(0, 0, 0, 0, 0, reach);
      light.addColorStop(0, 'rgba(255, 221, 120, .75)');
      light.addColorStop(.35, 'rgba(255, 200, 80, .24)');
      light.addColorStop(1, 'rgba(255, 200, 80, 0)');
      ctx.globalAlpha = shown * ramp(t, .2, .8);
      ctx.fillStyle = light;
      ctx.save();
      ctx.rotate(t * .16);
      ctx.beginPath();
      for (let i = 0; i < 14; i++) {
        const angle = i / 14 * TAU;
        ctx.moveTo(0, 0); ctx.arc(0, 0, reach, angle, angle + TAU / 28); ctx.closePath();
      }
      ctx.fill();
      ctx.restore();
      ctx.beginPath(); ctx.arc(0, 0, reach, 0, TAU); ctx.globalAlpha *= .6; ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = 1 - ramp(t, duration - .7, duration);
      for (const piece of pieces) drawThrown(ctx, piece, t - piece.at);
      ctx.restore();
      for (const glint of glints) {
        const shine = Math.max(0, Math.sin(t * 3.4 + glint.phase));
        sparkle(ctx, x + Math.cos(glint.angle) * glint.reach, y + Math.sin(glint.angle) * glint.reach * .8, glint.r * shine, '#fff4c4', shown * shine);
      }
      if (cup > 0) {
        ctx.save();
        ctx.translate(x, y + Math.sin(t * 2.6) * 7 * unit);
        ctx.scale(cup * scale, cup * scale);
        ctx.save();
        ctx.rotate(Math.sin(t * 3.2) * .045);
        drawCup(ctx);
        ctx.restore();
        const praise = popIn(ramp(t, .75, 1.15));
        if (praise > 0) { ctx.translate(0, 142); ctx.scale(praise, praise); drawPraise(ctx); }
        ctx.restore();
      }
    } };
  }

  const scenes = { fireworks, confetti, balloons, stars, trophy };
  const api = {
    kinds: Object.keys(scenes),
    // Everything is drawn for an 800 px high window and scaled from there.
    createScene: (kind, width, height) => scenes[kind]({ width, height, unit: clamp(Math.min(width / 900, height / 800), .5, 1.35) }),
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ClassCelebrations = api;
})(typeof window !== 'undefined' ? window : globalThis);
