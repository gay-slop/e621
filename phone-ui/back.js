// Going back like iOS: the page follows the finger from the left edge, the previous one moves along
// more slowly underneath, and letting go finishes or springs back depending on distance and speed.
// The history is the app's (see history.js) and so are the pages; this moves them.

const SLIDE = 320;
const EDGE = 28;
const PARALLAX = 30;

/** Whether something under the finger has its own use for a drag to the right. */
function dragsItself(target) {
  if (target.closest('input[type=range], select, audio, video, .ui-tabs, .ui-raised, [data-no-back]')) return true;
  const field = target.closest('input, textarea, [contenteditable]');
  if (field && field === document.activeElement) return true;
  for (let el = target; el; el = el.parentElement) if (el.scrollLeft > 0) return true;
  return false;
}

/**
 * `stage`: the element the pages fill.
 * `history`: a tabHistory. Its page is popped once it is decided that the page leaves.
 * `allowed()`: optional; false while going back must not work.
 * `begin()`: shows the previous page under this one and returns `{ over, under, fade }`, or null.
 *   `under` may be missing; `fade` is an optional element that disappears on the way.
 * `end(pages, went)`: the slide is over; removes or hides the page that is not needed.
 * `anywhere`: true, or a function of the touch, to let a swipe start anywhere and not only at the left edge.
 *   Things that are dragged sideways themselves keep their drags: sliders, the field being typed in, a row
 *   that is scrolled away from its start, the tabs, and whatever has the attribute `data-no-back`.
 * `starts(e)`: optional; false forbids a swipe that starts with this touch, also at the edge.
 */
export function backGesture({ stage, history, allowed = () => true, begin, end, anywhere = false, starts = () => true }) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const width = () => stage.clientWidth || innerWidth;
  const canGoBack = () => history.depth > 0 && allowed();
  // A slide under way or a page held by a finger.
  let moving = null;
  let swipe = null;

  function look({ under, fade }, x) {
    const part = x / width();
    return {
      over: { transform: `translateX(${x}px)` },
      under: under && { transform: `translateX(${(part - 1) * PARALLAX}%)`, filter: `brightness(${0.5 + part / 2})` },
      fade: fade && { opacity: String(1 - part) },
    };
  }

  function place(pages, x) {
    for (const [name, style] of Object.entries(look(pages, x))) if (style) Object.assign(pages[name].style, style);
  }

  function unplace({ over, under, fade }) {
    over.classList.remove('ui-over');
    for (const el of [over, under]) if (el) el.style.transform = el.style.filter = '';
    if (fade) fade.style.opacity = '';
  }

  /** Slides `over` from one place to another. `done` runs once, also when something interrupts. */
  function slide(pages, from, to, duration, done) {
    pages.over.classList.add('ui-over');
    const first = look(pages, from);
    const last = look(pages, to);
    place(pages, to);
    const timing = { duration: still.matches ? 0 : duration, easing: 'cubic-bezier(0.25, 0.8, 0.3, 1)' };
    const animations = Object.keys(first).filter((name) => first[name])
      .map((name) => pages[name].animate([first[name], last[name]], timing));
    const mine = {
      finish() {
        if (moving !== mine) return;
        moving = null;
        // First the app hides what left, so that it is never seen back in its place.
        done();
        for (const a of animations) a.cancel();
        unplace(pages);
      },
    };
    moving = mine;
    animations[0].onfinish = mine.finish;
    // The event can be late, or never come when the app is put away.
    setTimeout(mine.finish, timing.duration + 300);
  }

  const finish = () => moving?.finish();

  function uncover() {
    finish();
    if (!canGoBack()) return null;
    // Leaving a field saves it.
    document.activeElement?.blur();
    return begin() || null;
  }

  function leave(pages, from, duration) {
    history.pop();
    slide(pages, from, width(), duration, () => end(pages, true));
  }

  document.addEventListener('touchstart', (e) => {
    if (swipe?.pages) return;
    swipe = null;
    if (e.defaultPrevented || e.touches.length !== 1) return;
    const t = e.touches[0];
    const edge = t.clientX < EDGE;
    if (!edge && !(typeof anywhere === 'function' ? anywhere(e) : anywhere)) return;
    if ((!edge && dragsItself(e.target)) || starts(e) === false || !canGoBack()) return;
    swipe = { x: t.clientX, y: t.clientY, trail: [], edge };
    if (edge) e.stopPropagation();
  }, { capture: true, passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!swipe) return;
    const t = e.touches[0];
    const x = t.clientX - swipe.x;
    if (!swipe.pages) {
      const y = Math.abs(t.clientY - swipe.y);
      if (y > 10 && y > x) { swipe = null; return; }
      // To the left, or the page is already scrolling.
      if (x < -10 || (!swipe.edge && !e.cancelable)) { swipe = null; return; }
      if (swipe.edge) e.stopPropagation();
      if (x > y && e.cancelable) e.preventDefault();
      if (x < 8 || x <= y) return;
      const pages = uncover();
      if (!pages) { swipe = null; return; }
      swipe.pages = pages;
      swipe.start = x;
      pages.over.classList.add('ui-over');
      const mine = swipe;
      // Something else, such as a tab, takes over: this page stays.
      moving = { finish() {
        moving = null;
        if (swipe === mine) swipe = null;
        unplace(pages);
        end(pages, false);
      } };
    }
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    swipe.at = Math.min(width(), Math.max(0, x - swipe.start));
    swipe.trail = [...swipe.trail.filter((p) => e.timeStamp - p.time < 100), { x: swipe.at, time: e.timeStamp }];
    place(swipe.pages, swipe.at);
  }, { capture: true, passive: false });

  function release(e) {
    if (!swipe?.pages) { swipe = null; return; }
    e.stopPropagation();
    const { pages, at, trail } = swipe;
    swipe = null;
    moving = null;
    // Pixels per millisecond at the end; a finger that stopped has none.
    const recent = trail.filter((p) => e.timeStamp - p.time < 100);
    const time = recent.length > 1 ? recent.at(-1).time - recent[0].time : 0;
    const speed = time > 0 ? (recent.at(-1).x - recent[0].x) / time : 0;
    const leaves = e.type === 'touchend' && (speed > 0.3 || (speed > -0.3 && at > width() * 0.45));
    const rest = leaves ? width() - at : at;
    const duration = Math.min(SLIDE, Math.max(120, (rest / Math.max(Math.abs(speed), 0.8)) * 1.5));
    if (leaves) leave(pages, at, duration);
    else slide(pages, at, 0, duration, () => end(pages, false));
  }
  document.addEventListener('touchend', release, { capture: true, passive: true });
  document.addEventListener('touchcancel', release, { capture: true, passive: true });

  return {
    /** The same slide without a finger, for a back button. False when there is nothing to go back to. */
    back() {
      const pages = uncover();
      if (!pages) return false;
      leave(pages, 0, SLIDE);
      return true;
    },
    /** Slides a new page in over the old one. `done` hides or removes the old one. */
    enter(over, under, done = () => {}) {
      finish();
      slide({ over, under }, width(), 0, SLIDE, done);
    },
    /** Ends a slide at once, before the app changes pages in another way. */
    finish,
    get moving() { return !!moving; },
  };
}
