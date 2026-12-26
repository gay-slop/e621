// Back to the top of the page, and once there a refresh: for a second tap on the open tab, and for a tap on
// the status bar.

import { canRefresh, refreshNow } from './refresh.js';

/** Where the page's own scroll rests, see `statusBar`. */
export const REST = 1;

/** The scroller in the middle of the screen, or null. Something with the attribute `data-no-top` has no top to go to. */
function scrollerHere() {
  for (let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2); el && el !== document.body; el = el.parentElement) {
    if (el.matches('[data-no-top]')) return null;
    if (el.matches('textarea') || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    if (canRefresh(el) || el.scrollHeight > el.clientHeight + 1) return el;
  }
  return null;
}

/** Scrolls to the top, or refreshes when it is there already and can be. False when there was nothing to do. */
export function toTop(scroller = scrollerHere()) {
  if (!scroller) return false;
  if (scroller.scrollTop <= 4) return refreshNow(scroller);
  scroller.scrollTo({ top: 0, behavior: 'smooth' });
  return true;
}

/**
 * Calls `tapped` for a tap on the status bar. iOS tells only the page's own scroll about it, and the app never
 * scrolls the page. So the page can scroll by one pixel (see page.css) and rests there; a tap scrolls it to 0.
 * Scrolls made by a finger, the keyboard or a rotation are not taps.
 */
export function statusBar(tapped) {
  let touches = 0;
  let last = 0;
  let quiet = Date.now() + 1000;
  let timer;
  const hush = (ms) => { quiet = Math.max(quiet, Date.now() + ms); };
  const rest = () => window.scrollTo(0, REST);
  for (const type of ['touchstart', 'touchend', 'touchcancel']) {
    window.addEventListener(type, (e) => { touches = e.touches.length; last = Date.now(); }, { passive: true, capture: true });
  }
  document.addEventListener('focusout', () => hush(1000), true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    hush(1000);
    rest();
  });
  window.addEventListener('scroll', () => {
    if (window.scrollY > 0) return;
    clearTimeout(timer);
    timer = setTimeout(rest, 300);
    const now = Date.now();
    if (touches > 0 || now - last < 700 || now < quiet || document.activeElement?.matches('input, textarea')) return;
    tapped();
  }, { passive: true });
  requestAnimationFrame(rest);
  return { hush };
}
