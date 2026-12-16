export const $ = (sel, root = document) => root.querySelector(sel);

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

// Screens keep their header pinned and scroll only the content beneath it, so the
// header never moves, not even when the content bounces. --head tells the content
// how far down to start so it can still scroll under the translucent header.
const headObserver = new ResizeObserver((entries) => {
  for (const e of entries) {
    const holder = e.target.parentElement;
    if (holder && e.target.offsetHeight) holder.style.setProperty('--head', `${e.target.offsetHeight}px`);
  }
});

export function pinHeader(header) {
  headObserver.observe(header);
  return header;
}

export function screenParts(el, header, ...content) {
  let scroll = el.querySelector(':scope > .scroll');
  if (!scroll) scroll = h('div', { class: 'scroll' });
  scroll.replaceChildren(...content);
  el.replaceChildren(scroll, pinHeader(header), ...el.querySelectorAll(':scope > .ptr'));
  return scroll;
}

// Pull down at the top of a screen's content to refresh it. At the top, the app moves the
// content itself instead of the native bounce, so the spinner follows the finger exactly.
// onRefresh(clear) should call clear() to empty the screen, then load and show new content.
const PULL = 70;
const HOLD = 56;

export function pullToRefresh(screen, onRefresh) {
  const sc = scroller(screen);
  const ind = h('div', { class: 'ptr' });
  screen.append(ind);
  let t = null;
  let busy = false;
  const move = (y, animate) => {
    sc.style.transition = animate ? 'transform .2s ease-out' : 'none';
    sc.style.transform = y ? `translateY(${y}px)` : '';
  };
  const reset = () => {
    ind.style.opacity = '0';
    ind.style.transform = '';
    move(0, true);
  };
  sc.addEventListener('touchstart', (e) => {
    const p = e.touches[0];
    t = !busy && e.touches.length === 1 && sc.scrollTop <= 0 ? { x: p.clientX, y: p.clientY, off: 0, pulling: false } : null;
  }, { passive: true });
  sc.addEventListener('touchmove', (e) => {
    if (!t) return;
    const p = e.touches[0];
    const dx = p.clientX - t.x;
    const dy = p.clientY - t.y;
    if (!t.pulling) {
      if (dy <= 0 || Math.abs(dx) > dy || sc.scrollTop > 0) {
        if (Math.abs(dx) >= 10 || dy <= -10 || sc.scrollTop > 0) t = null;
        return;
      }
      if (e.cancelable) e.preventDefault();
      if (dy < 10) return;
      t.pulling = true;
    }
    if (e.cancelable) e.preventDefault();
    t.off = Math.max(0, dy - 10) * 0.5;
    const k = Math.min(1, t.off / PULL);
    move(t.off, false);
    ind.style.opacity = String(k);
    ind.style.transform = `rotate(${k * 300}deg)`;
  }, { passive: false });
  const end = async () => {
    if (!t) return;
    const pulled = t.pulling && t.off >= PULL;
    const wasPulling = t.pulling;
    t = null;
    if (!pulled) { if (wasPulling) reset(); return; }
    busy = true;
    ind.style.transform = '';
    ind.classList.add('spin');
    move(HOLD, true);
    try {
      await onRefresh(() => { move(0, false); });
    } finally {
      busy = false;
      ind.classList.remove('spin');
      reset();
    }
  };
  sc.addEventListener('touchend', end);
  sc.addEventListener('touchcancel', () => { if (t?.pulling) reset(); t = null; });
}

export const scroller = (el) => el?.querySelector(':scope > .scroll');

const PATHS = {
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  star: '<path d="M12 3.5l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.3-3-5.3 3 1.2-6-4.5-4.1 6-.7z"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z"/>',
  up: '<path d="M12 19V6M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v13M6 13l6 6 6-6"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  day: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  pause: '<rect x="6.5" y="5" width="3.5" height="14" rx="1"/><rect x="14" y="5" width="3.5" height="14" rx="1"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
  sort: '<path d="M7 4v16M3.5 16.5L7 20l3.5-3.5M14 6h7M14 11h5M14 16h3"/>',
};

export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = `icon ${cls}`;
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`;
  return span;
}

let toastTimer;
export function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

export function num(n) {
  n = Number(n) || 0;
  const a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${Math.round(n / 1e3)}k`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

export const pretty = (tag) => tag.replace(/_/g, ' ');

export function bytes(n) {
  if (!n) return '';
  if (n >= 1 << 20) return `${(n / (1 << 20)).toFixed(1)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

export function when(iso) {
  const d = new Date(iso);
  const s = (Date.now() - d) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function sheet(title, items) {
  const root = $('#sheet');
  root.innerHTML = '';
  root.hidden = false;
  const close = () => { root.hidden = true; };
  root.append(
    h('div', { class: 'sheet-bg', onclick: close }),
    h('div', { class: 'sheet-box' },
      title && h('div', { class: 'sheet-title' }, title),
      items.map((it) => h('button', {
        class: `sheet-item${it.danger ? ' danger' : ''}`,
        onclick: () => { close(); it.action(); },
      }, it.label)),
      h('button', { class: 'sheet-item cancel', onclick: close }, 'Cancel')),
  );
}
