(function initGameSound(root) {
  'use strict';
  // Little game sounds and the mute button the games share.
  // Sounds are synthesized, so there are no files to load. A browser lets audio start only after
  // the person has pressed something on the page, so the context is made on the first press.
  const SVG = 'http://www.w3.org/2000/svg';
  let audio = null;
  function unlockAudio() {
    const Context = root.AudioContext || root.webkitAudioContext;
    if (!Context) return;
    audio ||= new Context();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  }
  // Each note: [frequency in Hz, start and length in seconds, volume, wave].
  function playNotes(notes) {
    if (!audio || audio.state !== 'running') return;
    const start = audio.currentTime;
    for (const [frequency, offset, length, volume, wave = 'triangle'] of notes) {
      const oscillator = audio.createOscillator(), gain = audio.createGain(), at = start + offset;
      oscillator.type = wave; oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.0001, at);
      gain.gain.exponentialRampToValueAtTime(volume, at + .01);
      gain.gain.exponentialRampToValueAtTime(.0001, at + length);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(at); oscillator.stop(at + length + .02);
    }
  }

  // The mute choice is this browser's, kept across lessons under `storageKey`.
  // The button gets `className`; its two icons get `${className}-on` and `${className}-off`,
  // and `aria-pressed` says whether the sound is on, so the game's stylesheet draws it.
  function createSoundToggle(doc, { className, storageKey, tunes }) {
    let on = true;
    try { on = root.localStorage?.getItem(storageKey) !== 'off'; } catch { /* private mode */ }
    const button = doc.createElement('button');
    button.type = 'button'; button.className = className; button.setAttribute('aria-label', 'Sound');
    button.append(icon(doc, `${className}-on`, 'M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11'),
      icon(doc, `${className}-off`, 'M16 9.5l5 5M21 9.5l-5 5'));
    const paint = () => button.setAttribute('aria-pressed', String(on));
    const play = name => { if (on) playNotes(tunes[name]); };
    button.addEventListener('click', () => {
      on = !on;
      try { if (on) root.localStorage?.removeItem(storageKey); else root.localStorage?.setItem(storageKey, 'off'); } catch { /* private mode */ }
      play('tick');
      paint();
    });
    paint();
    return { button, play, isOn: () => on };
  }
  function icon(doc, name, path) {
    const svg = doc.createElementNS(SVG, 'svg');
    for (const [key, value] of Object.entries({ class: name, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      'stroke-width': '2.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) {
      svg.setAttribute(key, value);
    }
    const speaker = doc.createElementNS(SVG, 'path'), mark = doc.createElementNS(SVG, 'path');
    speaker.setAttribute('d', 'M4 9.5h3.5L12 5.5v13l-4.5-4H4z'); speaker.setAttribute('fill', 'currentColor');
    mark.setAttribute('d', path);
    svg.append(speaker, mark);
    return svg;
  }

  const api = { unlockAudio, createSoundToggle };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.GameSound = api;
})(typeof window !== 'undefined' ? window : globalThis);
