// Pull down at the top of a scroller to refresh it. The content follows the finger, with a ring turning in the
// gap above it, and stays a bit lower until the new content is there. A second tap on a tab or on the status
// bar plays the same without a finger (see top.js).

const PULL = 70;
const HOLD = 56;
const EASE = 200;
// So that a quick answer can be seen too.
const LEAST = 500;

const known = new WeakMap();
const listeners = new Set();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let busy = 0;

/** For an app that builds its pages again when data arrives: not while `busy`, and `onSettled` tells when it is over. */
export const refreshing = {
  get busy() { return busy > 0; },
  onSettled(f) { listeners.add(f); },
};

export const canRefresh = (scroller) => known.has(scroller);

/** Refreshes as if it was pulled. False when it cannot be refreshed. */
export function refreshNow(scroller) {
  if (!known.has(scroller)) return false;
  known.get(scroller)();
  return true;
}

/**
 * `run(clear)`: loads the new content, and returns a promise when that takes time. The app says itself what went
 *   wrong. `clear()` is for an app that empties the scroller meanwhile: it puts it back up, and the ring stays.
 * The scroller's parent has to be positioned or in a positioned element. `--ui-pull-top`, on the parent, is how
 * much of the scroller's top is behind a header.
 */
export function refreshable(scroller, run) {
  if (known.has(scroller)) return;
  let ring = null;
  let touch = null;
  let running = false;

  const move = (y, animate) => {
    scroller.style.transition = animate ? `transform ${EASE}ms ease-out` : 'none';
    scroller.style.transform = y ? `translateY(${y}px)` : '';
  };
  function begin() {
    if (ring) return;
    busy += 1;
    ring = document.createElement('i');
    ring.className = 'ui-pull';
    ring.style.top = `calc(var(--ui-pull-top, 0px) + ${scroller.offsetTop + (HOLD - 28) / 2}px)`;
    scroller.before(ring);
  }
  async function settle() {
    const old = ring;
    old.classList.remove('spin');
    old.style.opacity = '0';
    move(0, true);
    await wait(EASE + 20);
    old.remove();
    scroller.style.transition = '';
    ring = null;
    running = false;
    busy -= 1;
    if (!busy) for (const f of listeners) f();
  }
  async function start() {
    if (running) return;
    running = true;
    touch = null;
    begin();
    void ring.offsetWidth;
    ring.style.transform = '';
    ring.style.opacity = '1';
    ring.classList.add('spin');
    move(HOLD, true);
    try {
      await Promise.all([run(() => move(0, false)), wait(LEAST)]);
    } catch (e) { console.error(e); }
    settle();
  }
  known.set(scroller, start);

  scroller.addEventListener('touchstart', (e) => {
    if (running) return;
    // The end of the last pull never came.
    if (ring) { running = true; touch = null; settle(); return; }
    const t = e.touches[0];
    touch = e.touches.length === 1 && scroller.scrollTop <= 0 ? { x: t.clientX, y: t.clientY, at: 0, on: false } : null;
  }, { passive: true });

  scroller.addEventListener('touchmove', (e) => {
    if (!touch) return;
    const t = e.touches[0];
    const x = Math.abs(t.clientX - touch.x);
    const y = t.clientY - touch.y;
    if (!touch.on) {
      if (y <= 0 || x > y || scroller.scrollTop > 0) {
        if (x >= 10 || y <= -10 || scroller.scrollTop > 0) touch = null;
        return;
      }
      // Instead of the bounce of iOS.
      if (e.cancelable) e.preventDefault();
      if (y < 10) return;
      touch.on = true;
      begin();
    }
    if (e.cancelable) e.preventDefault();
    touch.at = Math.max(0, y - 10) * 0.5;
    const part = Math.min(1, touch.at / PULL);
    move(touch.at, false);
    ring.style.opacity = String(part);
    ring.style.transform = `rotate(${part * 300}deg)`;
  }, { passive: false });

  const end = (e) => {
    const mine = touch;
    touch = null;
    if (!mine?.on) return;
    if (e.type === 'touchend' && mine.at >= PULL) { start(); return; }
    running = true;
    settle();
  };
  scroller.addEventListener('touchend', end);
  scroller.addEventListener('touchcancel', end);
}
