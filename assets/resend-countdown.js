'use strict';

window.startResendCountdown = function (button, seconds = 0, label = 'Отправить код ещё раз') {
  const deadline = Date.now() + seconds * 1000;
  function render() {
    const left = Math.ceil((deadline - Date.now()) / 1000);
    button.disabled = left > 0;
    button.textContent = left > 0 ? `Повторить через ${left} с` : label;
    if (left <= 0) window.clearInterval(timer);
  }
  const timer = window.setInterval(render, 1000);
  render();
  return timer;
};
