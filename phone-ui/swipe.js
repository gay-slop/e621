// A row of a list that is swiped to the left to delete or archive it. A short swipe uncovers a button, one across
// most of the row deletes it at once.
import { partDrags, trail } from './drags.js';

const OPEN = 84;
const TRASH = '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
const ARCHIVE = '<svg viewBox="0 0 24 24"><path d="M3.5 4.5h17v4h-17zM5 8.5V18a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V8.5M10 12.5h4"/></svg>';

const rows = new WeakMap();
let ready = false;
let drag = null;
let open = null;
let busy = 0;
let settled = () => {};

/** While `busy` the app must not redraw the list; `onSettled(f)` tells when it can again. */
export const swiping = {
  // A row that left the page in another way no longer counts.
  get busy() { return !!(drag?.on && drag.row.isConnected) || !!open?.isConnected || busy > 0; },
  onSettled(f) { settled = f; },
  /** Puts an uncovered button away, before the app leaves the page. */
  close() { if (open) close(open); },
};

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// Between the row and the button: none in a list of connected rows.
const gap = (row) => (row.parentElement?.classList.contains('ui-list') ? 0 : 8);
// The button is a part of the row to its right, as wide as the room that the row leaves.
function place(row, x) {
  row.uiAt = x;
  row.style.transform = x ? `translateX(${-x}px)` : '';
  row.uiDelete.style.width = `${Math.max(0, x - gap(row))}px`;
}

function button(row) {
  if (row.uiDelete) return;
  const el = document.createElement('button');
  el.type = 'button';
  const { label, archive } = rows.get(row);
  el.className = `ui-delete ${archive ? 'archive' : ''}`;
  el.setAttribute('aria-label', label);
  el.innerHTML = archive ? ARCHIVE : TRASH;
  el.addEventListener('click', (e) => { e.stopPropagation(); remove(row); });
  row.uiDelete = el;
  row.append(el);
}

/**
 * Moves a row to `x` pixels from its place, going on at the `speed` of the finger, like a spring. Not a
 * CSS transition: Safari would move the row and widen the button in different threads, and it shows.
 */
function glide(row, x, done = () => {}, speed = 0) {
  const from = row.uiAt || 0;
  const off = from - x;
  const stiff = 0.02;
  const began = performance.now();
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    row.uiMoving = false;
    place(row, x);
    done();
  };
  row.uiMoving = true;
  const step = () => {
    if (over) return;
    const t = performance.now() - began;
    const at = x + (off + (speed + stiff * off) * t) * Math.exp(-stiff * t);
    if (still() || t > 420 || (t > 60 && Math.abs(at - x) < 0.4)) { finish(); return; }
    place(row, Math.max(0, at));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  // Frames stop when the app is put away.
  setTimeout(finish, 700);
}

function close(row, speed = 0) {
  if (open === row) open = null;
  busy += 1;
  glide(row, 0, () => {
    row.uiDelete?.remove();
    row.uiDelete = null;
    busy -= 1;
    if (!swiping.busy) settled();
  }, speed);
}

function reset(row) {
  row.removeAttribute('style');
  row.uiAt = 0;
  row.uiDelete?.remove();
  row.uiDelete = null;
}

async function remove(row, speed = 0) {
  if (open === row) open = null;
  busy += 1;
  const { remove: work } = rows.get(row);
  await new Promise((r) => glide(row, row.offsetWidth + gap(row), r, speed));
  // The rows below move up.
  const height = row.offsetHeight;
  const style = getComputedStyle(row);
  const space = parseFloat(getComputedStyle(row.parentElement).rowGap) || 0;
  const now = { height: `${height}px`, marginTop: style.marginTop, marginBottom: style.marginBottom, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom };
  const none = { height: '0px', minHeight: '0px', marginTop: '0px', marginBottom: `${-space}px`, paddingTop: '0px', paddingBottom: '0px' };
  row.style.overflow = 'hidden';
  row.style.visibility = 'hidden';
  row.animate([{ ...now, minHeight: '0px' }, none], { duration: still() ? 0 : 200, easing: 'ease-out' });
  Object.assign(row.style, none);
  let gone = false;
  try { gone = await work() !== false; } catch { /* the app has said what went wrong */ }
  if (!gone) reset(row);
  busy -= 1;
  if (!swiping.busy) settled();
}

function start(target, x, y) {
  const lost = drag?.on && drag.row;
  drag = null;
  if (open && !open.isConnected) open = null;
  // The end of the last swipe never came.
  if (lost?.isConnected) { close(lost); return; }
  if (open && !open.contains(target)) {
    // A touch elsewhere only puts the button away.
    close(open);
    drag = { swallow: true, x, y };
    return;
  }
  const row = target.closest?.('.ui-swipe');
  if (!row || !rows.has(row) || row.uiMoving) return;
  drag = { row, target, x, y, base: open === row ? OPEN : 0, trail: trail() };
}

function move(e, x, y) {
  if (!drag || drag.swallow) return;
  const dx = x - drag.x;
  if (!drag.on) {
    const dy = Math.abs(y - drag.y);
    if (!e.cancelable || (dy > 10 && dy > Math.abs(dx)) || (dx > 0 && !drag.base && Math.abs(dx) > dy)) {
      // Scrolling puts the button away.
      if (drag.base) close(drag.row);
      drag = null;
      return;
    }
    if (Math.abs(dx) <= dy) return;
    if (!drag.base && partDrags(drag.target, -1, '[data-no-swipe]')) { drag = null; return; }
    e.preventDefault();
    e.stopPropagation();
    if (Math.abs(dx) < 8) return;
    document.activeElement?.blur();
    drag.on = true;
    drag.start = dx;
    button(drag.row);
  }
  e.preventDefault();
  e.stopPropagation();
  const width = drag.row.offsetWidth;
  drag.at = Math.max(0, Math.min(width, drag.base - (dx - drag.start)));
  drag.trail.add(drag.at, e.timeStamp);
  place(drag.row, drag.at);
  drag.row.uiDelete.classList.toggle('full', drag.at > width * 0.55);
}

function end(e, cancelled) {
  const mine = drag;
  drag = null;
  if (!mine) return;
  // A tap on the button itself is left to it.
  if (!mine.on && mine.target?.closest('.ui-delete')) return;
  if (mine.swallow || mine.on || mine.base) swallowed = performance.now();
  if (!mine.on) {
    // A tap on a row whose button shows.
    if (mine.base) close(mine.row);
    return;
  }
  e.stopPropagation();
  const { row, at } = mine;
  const speed = mine.trail.speed(e.timeStamp);
  if (!cancelled && at > row.offsetWidth * 0.55) remove(row, speed);
  else if (!cancelled && speed > -0.3 && (at > OPEN * 0.5 || speed > 0.3)) {
    open = row;
    glide(row, OPEN, undefined, speed);
  } else close(row, speed);
}

// The click that follows a swipe, or a touch that only put a button away.
let swallowed = -1000;

function listen() {
  ready = true;
  const on = (name, f, passive = false) => document.addEventListener(name, f, { capture: true, passive });
  on('touchstart', (e) => {
    if (e.touches.length === 1) start(e.target, e.touches[0].clientX, e.touches[0].clientY);
    else if (!drag?.on) drag = null;
  }, true);
  on('touchmove', (e) => move(e, e.touches[0].clientX, e.touches[0].clientY));
  on('touchend', (e) => end(e, false), true);
  on('touchcancel', (e) => end(e, true), true);
  // The same with a mouse.
  let mouse = false;
  on('pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button === 0) { mouse = true; start(e.target, e.clientX, e.clientY); } }, true);
  on('pointermove', (e) => { if (mouse) move(e, e.clientX, e.clientY); });
  on('pointerup', (e) => { if (mouse) end(e, false); mouse = false; }, true);
  on('dragstart', (e) => { if (e.target.closest?.('.ui-swipe')) e.preventDefault(); });
  on('click', (e) => {
    if (performance.now() - swallowed > 400 || e.target.closest('.ui-toast')) return;
    e.preventDefault();
    e.stopPropagation();
  });
}

/**
 * Makes `row` deletable by a swipe. `remove()` does the work, once the row has gone from the screen; the
 * row comes back when it fails or returns false. `archive` shows an archive box
 * on a calm colour instead of a bin; `label` names the button. Not for a row that is a
 * button itself. A row that was deleted can be passed again to bring it back. Returns the row.
 */
export function deletable(row, remove, { archive = false, label = archive ? 'Archive' : 'Delete' } = {}) {
  if (!ready) listen();
  if (row.uiDelete) reset(row);
  row.classList.add('ui-swipe');
  rows.set(row, { remove, label, archive });
  return row;
}
