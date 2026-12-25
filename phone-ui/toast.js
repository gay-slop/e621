// A short message over the page, above the tabs or the keyboard, with a button for undoing if needed.
// One at a time; it can be pushed away downwards.

let shown = null;

/**
 * `action`: the label of the button, `run` what it does. `time`: milliseconds on the screen.
 * Returns a function that takes the message away.
 */
export function toast(message, { action, run, time = action ? 7000 : 4000 } = {}) {
  shown?.close(true);
  const el = document.createElement('div');
  el.className = 'ui-toast';
  el.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = message;
  el.append(text);

  let timer;
  const mine = {
    close(now = false) {
      if (shown !== mine) return;
      shown = null;
      clearTimeout(timer);
      if (now) { el.remove(); return; }
      el.classList.add('gone');
      setTimeout(() => el.remove(), 250);
    },
  };
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action;
    button.addEventListener('click', () => { mine.close(); run?.(); });
    el.append(button);
  }

  const wait = () => { timer = setTimeout(mine.close, time); };
  let from = null;
  let pushed = 0;
  el.addEventListener('touchstart', (e) => {
    from = e.touches[0].clientY;
    pushed = 0;
    clearTimeout(timer);
    el.style.transition = 'none';
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (e.cancelable) e.preventDefault();
    pushed = Math.max(0, e.touches[0].clientY - from);
    el.style.transform = `translateY(${pushed}px)`;
  }, { passive: false });
  const release = () => {
    el.style.transition = '';
    el.style.transform = '';
    if (pushed > 20) mine.close();
    else wait();
  };
  el.addEventListener('touchend', release);
  el.addEventListener('touchcancel', release);

  document.body.append(el);
  shown = mine;
  wait();
  return () => mine.close();
}
