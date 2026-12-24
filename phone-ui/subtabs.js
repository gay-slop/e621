// Tabs inside a tab, at the top of the page. A sideways swipe moves between their panels: both follow
// the finger, and so does the mark behind the names.
import { dragsItself, trail } from './drags.js';

const SLIDE = 300;

/**
 * `tabs`: `{ id, label }` in order. `current`: the one to start with.
 * `panel(id)`: builds a panel and returns `{ el, ready }`; `ready()` is optional and runs once it is in
 *   the document. A panel is built when it is about to be seen and dropped when it is gone.
 * `before()`: optional; the panel on the screen may be about to leave.
 * `changed(id)`: another panel was chosen; it may still be sliding in.
 * `settled()`: optional; a slide is over.
 * Whatever has the attribute `data-no-swipe` keeps its own drags.
 */
export function subTabs({ tabs, current, panel, before = () => {}, changed = () => {}, settled = () => {} }) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const el = document.createElement('div');
  el.className = 'ui-subs';
  const bar = document.createElement('div');
  bar.className = 'ui-subs-bar';
  const mark = document.createElement('i');
  mark.style.width = `calc((100% - 6px) / ${tabs.length})`;
  const stage = document.createElement('div');
  stage.className = 'ui-subs-stage';
  el.append(bar, stage);

  let index = Math.max(0, tabs.findIndex((t) => t.id === current));
  let shown = null;
  let moving = null;
  let swipe = null;
  const width = () => stage.clientWidth || innerWidth;

  const buttons = tabs.map(({ id, label }, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.sub = id;
    button.addEventListener('click', () => go(i));
    return button;
  });
  bar.append(mark, ...buttons);

  const markAt = (at) => ({ transform: `translateX(${at * 100}%)` });
  function name(i) {
    buttons.forEach((b, n) => b.setAttribute('aria-current', String(n === i)));
    // Going back by a swipe from the middle of the page is for the first one only.
    stage.toggleAttribute('data-no-back', index > 0);
  }

  function add(i) {
    const next = panel(tabs[i].id);
    next.el.classList.add('ui-subs-panel');
    stage.append(next.el);
    return next;
  }

  /** The two panels and the mark with the old panel `x` pixels from its place. */
  function look(next, side, x) {
    const part = -x / width();
    return [
      [shown.el, { transform: `translateX(${x}px)` }],
      [next.el, { transform: `translateX(${x + side * width()}px)` }],
      [mark, markAt(index + Math.max(-1, Math.min(1, part * (Math.abs(next.to - index) || 1))))],
    ];
  }
  const place = (styles) => { for (const [node, style] of styles) Object.assign(node.style, style); };

  function clear(node) { node.style.transform = ''; }

  /** Slides from where the panels are to the next one, or back. */
  function slide(next, side, from, went, duration) {
    const to = went ? -side * width() : 0;
    const first = look(next, side, from);
    const last = look(next, side, to);
    if (went) {
      last[2][1] = markAt(next.to);
      before();
      index = next.to;
      name(index);
      changed(tabs[index].id);
    }
    place(last);
    const timing = { duration: still.matches ? 0 : duration, easing: 'cubic-bezier(0.25, 0.8, 0.3, 1)' };
    const animations = first.map(([node, style], i) => node.animate([style, last[i][1]], timing));
    const mine = {
      finish() {
        if (moving !== mine) return;
        moving = null;
        (went ? shown : next).el.remove();
        if (went) shown = next;
        for (const a of animations) a.cancel();
        clear(shown.el);
        Object.assign(mark.style, markAt(index));
        name(index);
        settled();
      },
    };
    moving = mine;
    animations[0].onfinish = mine.finish;
    // The event can be late, or never come when the app is put away.
    setTimeout(mine.finish, timing.duration + 300);
  }

  const finish = () => moving?.finish();

  function go(i) {
    finish();
    if (i === index) return;
    document.activeElement?.blur();
    before();
    const side = Math.sign(i - index);
    const next = { ...add(i), to: i };
    next.el.style.transform = `translateX(${side * width()}px)`;
    next.ready?.();
    slide(next, side, 0, true, SLIDE);
  }

  stage.addEventListener('touchstart', (e) => {
    if (swipe?.on) return;
    const t = e.touches[0];
    swipe = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, target: e.target, trail: trail() } : null;
  }, { passive: true });

  stage.addEventListener('touchmove', (e) => {
    if (!swipe) return;
    const t = e.touches[0];
    const x = t.clientX - swipe.x;
    if (!swipe.on) {
      const y = Math.abs(t.clientY - swipe.y);
      if (e.touches.length > 1 || !e.cancelable || (y > 10 && y > Math.abs(x))) { swipe = null; return; }
      if (Math.abs(x) <= y) return;
      if (dragsItself(swipe.target, Math.sign(x), '[data-no-swipe]')) { swipe = null; return; }
      e.preventDefault();
      if (Math.abs(x) < 8) return;
      finish();
      document.activeElement?.blur();
      before();
      swipe.on = true;
      swipe.start = x;
      swipe.side = x < 0 ? 1 : -1;
      const to = index + swipe.side;
      swipe.next = tabs[to] ? { ...add(to), to } : null;
      if (swipe.next) {
        swipe.next.el.style.transform = `translateX(${swipe.side * width()}px)`;
        swipe.next.ready?.();
      }
      const { next } = swipe;
      const mine = swipe;
      // Something else takes over: this panel stays.
      moving = { finish() {
        moving = null;
        if (swipe === mine) swipe = null;
        next?.el.remove();
        clear(shown.el);
        Object.assign(mark.style, markAt(index));
        name(index);
      } };
    }
    if (e.cancelable) e.preventDefault();
    const { side, next } = swipe;
    // Only towards the panel that was picked; past the last one it resists.
    const moved = Math.max(0, -side * (x - swipe.start));
    swipe.at = -side * (next ? Math.min(width(), moved) : moved / 4);
    swipe.trail.add(swipe.at, e.timeStamp);
    if (next) {
      place(look(next, side, swipe.at));
      name(Math.abs(swipe.at) > width() / 2 ? next.to : index);
    } else {
      shown.el.style.transform = `translateX(${swipe.at}px)`;
    }
  }, { passive: false });

  function release(e) {
    if (!swipe?.on) { swipe = null; return; }
    const { side, next, at = 0, trail: path } = swipe;
    swipe = null;
    moving = null;
    if (!next) {
      const from = { transform: `translateX(${at}px)` };
      clear(shown.el);
      shown.el.animate([from, { transform: 'none' }], { duration: still.matches ? 0 : 200, easing: 'ease-out' });
      settled();
      return;
    }
    const speed = -side * path.speed(e.timeStamp);
    const done = Math.abs(at);
    const went = e.type === 'touchend' && (speed > 0.3 || (speed > -0.3 && done > width() * 0.45));
    const rest = went ? width() - done : done;
    slide(next, side, at, went, Math.min(SLIDE, Math.max(120, (rest / Math.max(Math.abs(speed), 0.8)) * 1.5)));
  }
  stage.addEventListener('touchend', release, { passive: true });
  stage.addEventListener('touchcancel', release, { passive: true });

  shown = add(index);
  Object.assign(mark.style, markAt(index));
  name(index);

  return {
    el,
    /** Call once `el` is in the document. */
    ready() { shown.ready?.(); },
    get current() { return tabs[index].id; },
    get moving() { return !!moving; },
    /** Shows a panel, sliding. */
    select(id) { go(tabs.findIndex((t) => t.id === id)); },
    /** Ends a slide at once, before the app redraws or leaves. */
    finish,
  };
}
