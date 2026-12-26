// Things every app on the iPhone's Home Screen needs: no zoom, and touches that land where they are drawn.

import { REST, statusBar, toTop } from './top.js';

const isField = (el) => !!el?.matches?.('input, textarea, select, [contenteditable]');

/**
 * Call once at the start.
 * `onStatusBar`: a tap on the status bar. Scrolls what is on the screen to the top, and refreshes it when it is there.
 */
export function shell({ onStatusBar = () => toTop() } = {}) {
  const taps = statusBar(onStatusBar);
  // iOS zooms on these even with user-scalable=no.
  for (const name of ['gesturestart', 'gesturechange', 'dblclick']) {
    document.addEventListener(name, (e) => e.preventDefault(), { passive: false });
  }

  // iOS can leave the page shifted after the phone turns or the keyboard closes, so taps land off target.
  // Only then: doing this on every scroll or resize fights the keyboard and makes the page shake.
  const settle = () => {
    if (window.scrollX || window.scrollY !== REST) window.scrollTo(0, REST);
    if (document.scrollingElement) document.scrollingElement.scrollTop = REST;
  };
  const turned = () => {
    taps.hush(1500);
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
