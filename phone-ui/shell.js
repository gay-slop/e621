// Things every app on the iPhone's Home Screen needs: no zoom, and touches that land where they are drawn.

const isField = (el) => !!el?.matches?.('input, textarea, select, [contenteditable]');

/**
 * Call once at the start.
 * `rest`: where the page's own scroll rests, for an app that uses it to notice status bar taps.
 * `onRotate`: called when the phone starts to turn.
 */
export function shell({ rest = 0, onRotate = () => {} } = {}) {
  // iOS zooms on these even with user-scalable=no.
  for (const name of ['gesturestart', 'gesturechange', 'dblclick']) {
    document.addEventListener(name, (e) => e.preventDefault(), { passive: false });
  }

  // iOS can leave the page shifted after the phone turns or the keyboard closes, so taps land off target.
  // Only then: doing this on every scroll or resize fights the keyboard and makes the page shake.
  const settle = () => {
    if (window.scrollX || window.scrollY !== rest) window.scrollTo(0, rest);
    if (document.scrollingElement) document.scrollingElement.scrollTop = rest;
  };
  const turned = () => {
    onRotate();
    for (const delay of [0, 100, 300, 600, 1000]) setTimeout(settle, delay);
    // Makes iOS lay the page out again.
    setTimeout(() => {
      document.body.style.display = 'none';
      void document.body.offsetHeight;
      document.body.style.display = '';
      settle();
    }, 350);
  };
  window.addEventListener('orientationchange', turned);
  matchMedia('(orientation: portrait)').addEventListener('change', turned);
  document.addEventListener('focusout', () => setTimeout(() => {
    if (!isField(document.activeElement)) settle();
  }, 50));
}
