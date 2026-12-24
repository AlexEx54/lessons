(function initWordSpeech(root) {
  'use strict';
  // Says English words with the browser's own voice. Where the device has no English voice it keeps
  // silent: another language's voice would teach the word wrong.
  const LANGUAGES = ['en-GB', 'en-US'];
  const RATE = .9;
  const languageOf = voice => voice.lang.replace('_', '-');
  function englishVoice() {
    const voices = root.speechSynthesis.getVoices().filter(voice => /^en\b/i.test(languageOf(voice)));
    // A system may list joke voices next to the real ones; its default for the language is a real one.
    return voices.find(voice => voice.default) || LANGUAGES.map(language => voices.find(voice => languageOf(voice) === language)).find(Boolean)
      || voices[0] || null;
  }
  function utter(text, volume) {
    const voice = englishVoice();
    if (!voice) return false;
    const utterance = new root.SpeechSynthesisUtterance(text);
    Object.assign(utterance, { voice, lang: languageOf(voice), rate: RATE, volume });
    root.speechSynthesis.speak(utterance);
    return true;
  }
  const supported = () => Boolean(root.speechSynthesis && root.SpeechSynthesisUtterance);
  // Chrome loads the list of voices after the first request for it.
  if (supported()) root.speechSynthesis.getVoices();
  function stopSpeech() { if (supported()) root.speechSynthesis.cancel(); }
  // A new word interrupts the one before it.
  function speakWord(text) {
    if (!supported()) return;
    stopSpeech();
    utter(text, 1);
  }
  // A browser lets a page speak only after the person has pressed something on it, and Safari only if
  // the first word was said during the press itself, so the first press says a silent one.
  let unlocked = false;
  function unlockSpeech() {
    if (unlocked || !supported()) return;
    unlocked = root.speechSynthesis.speaking || utter(' ', 0);
  }
  const api = { speakWord, stopSpeech, unlockSpeech };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.WordSpeech = api;
})(typeof window !== 'undefined' ? window : globalThis);
