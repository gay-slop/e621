// A field that rises above the keyboard while the page behind it stays where it was.
// iOS scrolls the page only when the focused field would end up behind the keyboard,
// so the field is moved before it gets the focus, to where the last keyboard ended.

import { REST } from './top.js';

const known = () => `keyboard.${innerWidth > innerHeight ? 'wide' : 'tall'}`;
let raised = null;
let strict = false;
let ready = false;

/** Height of the keyboard on the screen, 0 when there is none. */
function covered() {
  const port = window.visualViewport;
  const height = port ? innerHeight - port.height : 0;
  return height > 120 ? height : 0;
}

function place() {
  if (!raised) return;
  const now = covered();
  if (now) localStorage.setItem(known(), String(Math.round(now)));
  const height = now || Number(localStorage.getItem(known())) || innerHeight * 0.45;
  raised.box.style.bottom = `${Math.round(height)}px`;
  // For what has to stay above the field.
  document.documentElement.style.setProperty('--ui-typing-height', `${Math.round(height) + raised.box.offsetHeight}px`);
  if (window.visualViewport?.offsetTop > 0 || window.scrollY > REST) window.scrollTo(0, REST);
}

function raise(box, loose) {
  if (raised?.box === box) return;
  lower();
  // Keeps the room the field had.
  const gap = document.createElement('div');
  gap.style.cssText = `height:${box.offsetHeight}px;margin:${getComputedStyle(box).margin};flex:none`;
  box.before(gap);
  box.classList.add('ui-raised');
  // Hides the tabs, which would show behind the keyboard.
  document.documentElement.classList.add('ui-typing');
  raised = { box, gap, loose };
  place();
  // With a keyboard that is not on the screen there is nothing to rise above.
  const mine = raised;
  setTimeout(() => { if (raised === mine && !covered()) lower(); }, 1200);
}

function lower() {
  if (!raised) return;
  raised.box.classList.remove('ui-raised');
  document.documentElement.classList.remove('ui-typing');
  raised.box.style.bottom = '';
  raised.gap.remove();
  raised = null;
}

const within = (el, { clientX: x, clientY: y }, room = 0) => {
  const r = el.getBoundingClientRect();
  return x >= r.left - room && x <= r.right + room && y >= r.top - room && y <= r.bottom + room;
};

// Touching anywhere else puts the field and the keyboard away. On the window, so that it comes
// before the listeners of the app and of the back gesture, which are on the document.
function listen() {
  if (ready) return;
  ready = true;
  window.visualViewport?.addEventListener('resize', place);
  // A touch outside a loose field: a tap goes through, a drag only closes the keyboard, because iOS
  // would slide the whole screen with it.
  let outside = null;
  window.addEventListener('touchstart', (e) => {
    outside = null;
    const field = document.activeElement;
    if (!field?.matches('input, textarea')) return;
    if (!raised && !strict) return;
    const inside = raised ? raised.box.contains(e.target) || within(raised.box, e.touches[0]) : e.target.closest('input, textarea, label, button, a');
    if (inside) return;
    if (raised?.loose) {
      outside = { field, x: e.touches[0].clientX, y: e.touches[0].clientY, dragged: false };
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    field.blur();
  }, { capture: true, passive: false });
  window.addEventListener('touchmove', (e) => {
    if (outside) {
      if (e.cancelable) e.preventDefault();
      const t = e.touches[0];
      if (!outside.dragged && Math.hypot(t.clientX - outside.x, t.clientY - outside.y) > 10) {
        outside.dragged = true;
        outside.field.blur();
      }
      return;
    }
    if (!raised?.box.contains(e.target)) return;
    const field = raised.box.querySelector('textarea');
    if ((!field || field.scrollHeight <= field.clientHeight) && e.cancelable) e.preventDefault();
  }, { capture: true, passive: false });
  window.addEventListener('touchend', () => {
    const touch = outside;
    outside = null;
    // After the click that this touch may make.
    if (touch && !touch.dragged) setTimeout(() => touch.field.blur(), 60);
  }, { capture: true, passive: true });
}

/**
 * A button next to a field, such as one that sends. `run` runs when the finger is lifted, also when it
 * moved a little, and the field keeps the focus: with a plain click iOS drops both now and then.
 */
export function press(button, run) {
  let held = false;
  button.addEventListener('touchstart', (e) => {
    held = !button.disabled && e.touches.length === 1;
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  button.addEventListener('touchend', (e) => {
    if (held && within(button, e.changedTouches[0], 24)) run();
    held = false;
  });
  button.addEventListener('touchcancel', () => { held = false; });
  // A mouse or a keyboard; after a touch there is no click.
  button.addEventListener('mousedown', (e) => e.preventDefault());
  button.addEventListener('click', run);
}

/** Makes a touch outside any focused field close the keyboard and do nothing more. */
export function closeOutside() {
  strict = true;
  listen();
}

/**
 * Makes `box`, which holds `field`, rise when the field is used.
 * `loose`: a tap elsewhere also does what it normally does, for results that show while typing.
 * `selectAll`: a tap selects what is written instead of going to its end.
 * Returns a function that opens the field; call it during a tap, or iOS shows no keyboard.
 */
export function rises(box, field, { loose = false, selectAll = false } = {}) {
  listen();
  const open = () => {
    raise(box, loose);
    field.focus({ preventScroll: true });
    field.setSelectionRange(selectAll ? 0 : field.value.length, field.value.length);
  };
  field.addEventListener('mousedown', (e) => {
    if (document.activeElement === field) return;
    e.preventDefault();
    open();
  });
  field.addEventListener('focus', () => raise(box, loose));
  field.addEventListener('blur', () => { if (raised?.box === box) lower(); });
  return open;
}
