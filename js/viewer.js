import { $, h, icon, num, pretty, when, sheet, toast } from './util.js';
import * as e621 from './e621.js';
import { store } from './state.js';
import { dtext, plain } from './dtext.js';
import { isVideo } from './feed.js';
import * as nav from './nav.js';

const CATEGORIES = ['contributor', 'copyright', 'character', 'species', 'general', 'meta', 'lore', 'invalid'];
const RATING = { s: 'Safe', q: 'Questionable', e: 'Explicit' };

const root = $('#viewer');
let cur = null; // { feed, i, slide }
let hooks = { search: () => {} };
let poolCache = new Map();

export function viewerHooks(h) { hooks = h; }
export const viewerOpen = () => cur !== null;
export function endPreview() { if (cur) cur.preview = false; }

// push=false reopens a post from an existing history entry (going back to it);
// scroll restores where the post was scrolled to.
// preview: opened underneath a screen that is being swiped back, before the history has
// gone back to it, so it must not touch the current history entry.
export function openViewer(feed, i, { push = true, scroll = 0, preview = false } = {}) {
  cur = { feed, i, slide: null, near: new Map(), preview };
  assigned.clear();
  playerCtl?.detach();
  playerCtl = null;
  root.innerHTML = '';
  root.hidden = false;
  document.body.classList.add('noscroll');
  cur.track = h('div', { class: 'track' });
  root.append(cur.track);
  cur.slide = slideFor(i);
  if (push) nav.push({ ...nav.state(), v: feed.posts[i].id });
  shown();
  if (scroll) cur.slide.scrollTop = scroll;
  autoFullScreen();
}

// A post opened by a link before its data has loaded: an empty post view with a spinner,
// replaced by the post once it arrives.
export function openPending(id, grid) {
  openViewer({ posts: [{ id, pending: true }], grid, pending: true }, 0, { push: false });
}

export const pendingPost = () => (cur?.feed.pending ? cur.feed.posts[0].id : null);

export const viewerScroll = () => (cur ? { id: cur.feed.posts[cur.i].id, top: cur.slide.scrollTop } : null);

export function closeViewer() {
  if (!cur) return;
  if (fs) exitFull({ animate: false, fromHistory: true });
  stopMedia(root);
  const cell = cur.feed.grid.querySelector(`[data-i="${cur.i}"]`);
  root.hidden = true;
  root.innerHTML = '';
  root.style.backgroundColor = '';
  hideCell(null);
  document.body.classList.remove('noscroll');
  const sc = cell?.closest('.scroll');
  if (sc) {
    const r = cell.getBoundingClientRect();
    if (r.top < 100 || r.bottom > innerHeight - 80) sc.scrollTop += r.top - innerHeight / 3;
  }
  cur = null;
}

function stopMedia(el) {
  el.querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
}

// Pausing a paused video still costs a call to iOS's media process, so only pause playing ones.
const pause = (v) => { if (!v.paused) v.pause(); };
const pauseMedia = (el) => el.querySelectorAll('video').forEach(pause);

// Videos always play with sound; the phone's volume decides how loud. If iOS refuses to
// start one with sound (playback not started by a touch), it stays paused, never muted.
function unmuted(v) {
  v.muted = false;
  v.defaultMuted = false;
  return v;
}

// Videos use the app's own controls: iOS's native ones turn a pinch into their own
// full-screen player, which cannot be zoomed. The bar hides after a moment of playback;
// a tap on the video shows it, a tap while it shows plays or pauses. A video moved into
// full screen gets a second bar there, which takes over until it is detached.
const HIDE_AFTER = 2500;

function videoControls(v) {
  const play = h('button', { class: 'vbtn', title: 'Play' });
  const seek = h('input', { type: 'range', class: 'vseek', min: 0, max: 1000, value: 0 });
  const time = h('span', { class: 'vtime' });
  const el = h('div', { class: 'vctl' }, play, seek, time);
  const fmt = (t) => {
    t = Math.max(0, Math.floor(t || 0));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };
  let seeking = false;
  let paused = null;
  let timer = null;
  const api = {
    el,
    shown: () => !el.classList.contains('off'),
    poke() {
      el.classList.remove('off');
      clearTimeout(timer);
      if (!v.paused) timer = setTimeout(() => el.classList.add('off'), HIDE_AFTER);
    },
  };
  const sync = () => {
    if (paused !== v.paused) {
      paused = v.paused;
      play.replaceChildren(icon(v.paused ? 'play' : 'pause'));
      api.poke();
    }
    if (!seeking && v.duration) seek.value = String(Math.round((v.currentTime / v.duration) * 1000));
    time.textContent = `${fmt(v.currentTime)} / ${fmt(v.duration)}`;
  };
  const events = ['play', 'pause', 'timeupdate', 'durationchange', 'loadedmetadata'];
  events.forEach((ev) => v.addEventListener(ev, sync));
  play.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePlay(v);
    api.poke();
  });
  seek.addEventListener('input', () => {
    seeking = true;
    if (v.duration) v.currentTime = (seek.value / 1000) * v.duration;
    api.poke();
  });
  seek.addEventListener('change', () => { seeking = false; });
  const prev = v.ctl;
  v.ctl = api;
  api.detach = () => {
    clearTimeout(timer);
    events.forEach((ev) => v.removeEventListener(ev, sync));
    v.ctl = prev;
    prev?.poke();
  };
  sync();
  return api;
}

const togglePlay = (v) => (v.paused ? playVideo(v) : v.pause());

// A small set of video players, one each for the open post and its neighbours. iOS only lets
// a video start with sound when a tap starts it, and remembers that per video element, so
// players are reused instead of created per post and unlocked by taps (see unlockPlayers). The neighbours' players load just the
// start of their video, so swiping to a video starts it straight away.
const POOL = 4;
const players = [];
const assigned = new Map(); // post index -> its player
let playerCtl = null;

function newPlayer() {
  const v = makeVideo({ preload: 'metadata' });
  v.addEventListener('playing', () => { if (!v.muted) v.dataset.unlocked = '1'; });
  players.push(v);
  return v;
}

// A tap (click) always counts as permission for iOS, so each idle player is played and
// paused once inside a tap; swipes are left alone, as video calls there make them stutter.
function unlockPlayers() {
  while (players.length < POOL) newPlayer();
  for (const v of players) {
    if (v.dataset.unlocked || !v.paused || (cur && assigned.get(cur.i) === v)) continue;
    v.dataset.unlocked = '1';
    v.muted = false;
    v.play()?.catch(() => {});
    v.pause();
  }
}
document.addEventListener('click', unlockPlayers, { capture: true });

// Puts players in the open post and (once its media has loaded, withNeighbours) the
// posts either side, frees the others, and gives the open post's player the control bar.
function arrangePlayers(withNeighbours) {
  const borrowed = zoom?.borrowed?.el;
  const want = [cur.i, cur.i + 1, cur.i - 1]
    .filter((j) => cur.feed.posts[j] && !cur.feed.pending && isVideo(cur.feed.posts[j]) && cur.near.has(j));
  const release = (j, v) => {
    pause(v);
    v.remove();
    assigned.delete(j);
  };
  for (const [j, v] of assigned) {
    if (v === borrowed) continue;
    if (Math.abs(j - cur.i) > 2 || v.closest('.slide') !== cur.near.get(j)) release(j, v);
  }
  for (const j of want) {
    let v = assigned.get(j);
    if (!v && j !== cur.i && !withNeighbours) continue;
    if (!v) {
      const used = new Set(assigned.values());
      v = players.find((x) => !used.has(x));
      if (!v && players.length < POOL) v = newPlayer();
      if (!v) {
        // Every player is in use: take the one on the post farthest away.
        const [fj, fv] = [...assigned].filter(([, x]) => x !== borrowed)
          .sort((a, b) => Math.abs(b[0] - cur.i) - Math.abs(a[0] - cur.i))[0];
        release(fj, fv);
        v = fv;
      }
      assigned.set(j, v);
    }
    if (v === borrowed) continue;
    const box = cur.near.get(j).querySelector('.media.vbox');
    if (v.parentElement !== box) {
      pause(v);
      for (const k of ['width', 'height', 'transform', 'transition']) v.style[k] = '';
      box.prepend(v);
    }
    const p = cur.feed.posts[j];
    v.preload = j === cur.i ? 'auto' : 'metadata';
    if (v.getAttribute('src') !== videoSrc(p)) {
      v.poster = p.files.sample.webp || p.files.sample.jpg;
      v.src = videoSrc(p);
    }
  }
  const v = assigned.get(cur.i) || null;
  if (playerCtl?.video !== v) {
    playerCtl?.detach();
    playerCtl?.el.remove();
    playerCtl = null;
    if (v && v !== borrowed) {
      playerCtl = videoControls(v);
      playerCtl.video = v;
      v.parentElement.append(playerCtl.el);
    }
  }
  return v;
}

// Only the open post's video (or the one in full screen) may play; any other that starts,
// for instance one resuming by itself after a pending seek, is paused again.
const playAllowed = (v) => zoom?.el === v || (cur && assigned.get(cur.i) === v);

function makeVideo(attrs) {
  const v = unmuted(h('video', {
    playsinline: true, 'webkit-playsinline': true, disablepictureinpicture: true, loop: true, ...attrs,
  }));
  v.addEventListener('play', () => { if (!playAllowed(v)) v.pause(); });
  v.addEventListener('click', (e) => videoTap(e, () => {
    if (v.ctl && !v.ctl.shown()) v.ctl.poke();
    else {
      togglePlay(v);
      v.ctl?.poke();
    }
  }, (ev) => {
    if (fs?.el === v) fsDoubleTap(ev.clientX, ev.clientY);
    else if (zoom?.el === v) zoomDoubleTap(ev.clientX, ev.clientY);
  }));
  return v;
}

// A tap on a video waits a moment to tell a single tap (play/pause, show the bar) from a double
// tap (zoom in full screen), so a double tap changes neither playback nor the bar.
const TAP_WAIT = 260;
let pendingTap = null;

function videoTap(e, single, double) {
  if (pendingTap) {
    clearTimeout(pendingTap);
    pendingTap = null;
    double(e);
    return;
  }
  pendingTap = setTimeout(() => { pendingTap = null; single(); }, TAP_WAIT);
}

function playVideo(v) {
  if (!v) return;
  v.muted = false;
  v.play().catch(() => {});
}

// The posts either side of the open one are built in advance, just off screen, so their
// media is already loading and they slide in with the finger.
const offset = (j) => `translateX(${(j - cur.i) * innerWidth}px)`;

function slideFor(j) {
  let s = cur.near.get(j);
  if (!s) {
    s = buildSlide(cur.feed.posts[j]);
    s.style.transform = offset(j);
    cur.track.append(s);
    cur.near.set(j, s);
  }
  return s;
}

function prepareNeighbors() {
  for (const j of [cur.i + 1, cur.i - 1]) {
    if (j >= 0 && j < cur.feed.posts.length) slideFor(j);
  }
  for (const [j, s] of cur.near) {
    if (Math.abs(j - cur.i) > 2) {
      stopMedia(s);
      s.remove();
      cur.near.delete(j);
    }
  }
}

// The open post's cell in the grid is hidden, so the grid showing through while the post
// is swiped away has no second copy of its media.
let hiddenCell = null;

function hideCell(cell) {
  if (hiddenCell === cell) return;
  if (hiddenCell) hiddenCell.style.visibility = '';
  hiddenCell = cell;
  if (cell) cell.style.visibility = 'hidden';
}

function shown({ later = false } = {}) {
  const { feed, i, slide } = cur;
  const p = feed.posts[i];
  hideCell(feed.grid.querySelector(`[data-i="${i}"]`));
  if (!cur.preview) nav.replace({ ...nav.state(), v: p.id });
  slide.scrollTop = 0;
  activate(slide, true);
  const v = arrangePlayers(false);
  if (fs?.slide === slide) fsAdopt();
  if (v && store.settings.autoplay && !zoom) playVideo(v);
  if (later) setTimeout(() => { if (cur?.slide === slide) settle(); }, SLIDE_MS);
  else settle();
}

function settle() {
  const { feed, i, slide } = cur;
  if (feed.pending) return;
  const p = feed.posts[i];
  if (!slide.dataset.extras) {
    slide.dataset.extras = '1';
    loadExtras(slide, p);
  }
  prepareNeighbors();
  arrangePlayers(false);
  mediaReady(slide).then(() => {
    if (cur?.slide !== slide) return;
    for (const j of [i + 1, i - 1]) {
      const s = cur.near.get(j);
      if (s) activate(s, false);
    }
    arrangePlayers(true);
    const after = feed.posts[i + 2];
    if (after && !isVideo(after)) new Image().src = mainImage(after);
  });
  if (i >= feed.posts.length - 6) {
    feed.more().then(() => {
      if (cur?.slide !== slide) return;
      prepareNeighbors();
      mediaReady(slide).then(() => {
        if (cur?.slide !== slide) return;
        cur.near.forEach((s) => activate(s, false));
        arrangePlayers(true);
      });
    });
  }
}

// Media in a slide only starts downloading once activated: the open post right away and
// with high priority, its neighbours only after the open post's media has loaded. Videos
// keep preload=metadata, so a neighbour fetches just the beginning of its file.
function activate(slide, current) {
  for (const el of slide.querySelectorAll('[data-src]')) {
    if (current && el.tagName === 'IMG') el.setAttribute('fetchpriority', 'high');
    if (el.dataset.poster) {
      el.poster = el.dataset.poster;
      delete el.dataset.poster;
    }
    el.src = el.dataset.src;
    delete el.dataset.src;
  }
}

function mediaReady(slide) {
  const el = slide.querySelector('.media img, .media video');
  if (!el) return Promise.resolve();
  if (el.tagName === 'IMG' ? el.complete && el.naturalWidth > 0 : el.readyState >= 1) return Promise.resolve();
  const events = el.tagName === 'IMG' ? ['load', 'error'] : ['loadedmetadata', 'error'];
  return new Promise((resolve) => {
    events.forEach((ev) => el.addEventListener(ev, resolve, { once: true }));
    setTimeout(resolve, 15000);
  });
}

function place(dx, animate) {
  for (const [j, s] of cur.near) {
    s.style.transition = animate ? 'transform .2s ease-out' : 'none';
    s.style.transform = `translateX(${(j - cur.i) * innerWidth + dx}px)`;
  }
}

// A swipe only animates: switching videos, the history and loading wait until the slide
// has finished (SLIDE_MS), so nothing can make the animation stutter. With quick repeated
// swipes only the last one does that work. now: switch at once, with no slide animation
// (full screen, which shows the new post itself).
const SLIDE_MS = 230;

// A playing video that slides away makes the swipe stutter, so it is paused as soon as a
// sideways drag starts (while barely moved) and resumed if the swipe snaps back.
function holdVideo(v) {
  if (!v || v.paused) return null;
  v.pause();
  return v;
}

function resumeHeld(v) {
  if (v) setTimeout(() => { if (playAllowed(v) && v.paused) playVideo(v); }, SLIDE_MS);
}

// Straight to another post of the list, without the sideways slide.
function jump(j) {
  if (!cur || j === cur.i || j < 0 || j >= cur.feed.posts.length) return;
  slideFor(j);
  const old = cur.slide;
  cur.i = j;
  cur.slide = cur.near.get(j);
  place(0, false);
  pauseMedia(old);
  shown();
}

function go(dir, { now = false } = {}) {
  if (!cur) return false;
  const ni = cur.i + dir;
  if (ni < 0 || ni >= cur.feed.posts.length) return false;
  slideFor(ni);
  const old = cur.slide;
  cur.i = ni;
  cur.slide = cur.near.get(ni);
  place(0, !now);
  if (now) {
    pauseMedia(old);
    shown({ later: true });
    return true;
  }
  const slide = cur.slide;
  setTimeout(() => {
    if (cur?.slide !== slide) return;
    const keep = assigned.get(cur.i);
    root.querySelectorAll('video').forEach((v) => { if (v !== keep) pause(v); });
    shown();
  }, SLIDE_MS);
  return true;
}

// Horizontal swipes anywhere on the viewer move to the previous or next post;
// vertical movement is left to native scrolling.
let touch = null;
// Pinching the media in the post view scales it under the fingers; letting go zoomed in
// opens full screen with the media where it was left (see zoomFrom).
let pinch = null;

function startPinch(e) {
  const el = cur.slide.querySelector('.media img, .media video');
  if (!el || cur.slide.querySelector('.media .swf')) return;
  const [a, b] = e.touches;
  place(0, false);
  cur.slide.style.transform = '';
  pinch = { el, r: el.getBoundingClientRect(), d: dist(a, b), m: mid(a, b), k: 1, tx: 0, ty: 0 };
  Object.assign(el.style, { transition: 'none', transformOrigin: '0 0', position: 'relative', zIndex: '5', willChange: 'transform' });
}

function movePinch(e) {
  const [a, b] = e.touches;
  // Only zooming in: shrinking the media is not possible outside full screen.
  const k = Math.max(1, Math.min(8, dist(a, b) / pinch.d));
  const [mx, my] = mid(a, b);
  pinch.k = k;
  pinch.tx = mx - pinch.r.left - (pinch.m[0] - pinch.r.left) * k;
  pinch.ty = my - pinch.r.top - (pinch.m[1] - pinch.r.top) * k;
  pinch.el.style.transform = `translate(${pinch.tx}px, ${pinch.ty}px) scale(${k})`;
}

function endPinch() {
  const { el, r, k, tx, ty } = pinch;
  pinch = null;
  const clear = () => Object.assign(el.style, { transform: '', transition: '', transformOrigin: '', position: '', zIndex: '', willChange: '' });
  if (k <= 1.05) {
    el.style.transition = 'transform .2s ease-out';
    el.style.transform = '';
    setTimeout(clear, 220);
    return;
  }
  const p = cur.feed.posts[cur.i];
  const W = p.files.original.width || 1;
  const H = p.files.original.height || 1;
  const fit = Math.min(r.width / W, r.height / H);
  const from = {
    left: r.left + tx + ((r.width - W * fit) / 2) * k,
    top: r.top + ty + ((r.height - H * fit) / 2) * k,
    width: W * fit * k,
  };
  clear();
  if (landscape.matches) openZoom(p, el.tagName === 'IMG' ? el.currentSrc || el.src : undefined, false, from);
  else enterFull({ from });
}

root.addEventListener('touchstart', (e) => {
  if (fs) { touch = null; fsTouchStart(e); return; }
  if (cur && e.touches.length === 2 && !pinch && !zoom && !e.target.closest('.vctl')) { touch = null; startPinch(e); return; }
  if (!cur || e.touches.length !== 1) { touch = null; return; }
  const t = e.touches[0];
  const video = e.target.closest('video');
  if (e.target.closest('.vctl')) { touch = null; return; }
  touch = {
    x: t.clientX, y: t.clientY, t: Date.now(), axis: null, dx: 0, dy: 0,
    atTop: cur.slide.scrollTop <= 0, onMedia: !!e.target.closest('.media'),
  };
  for (const s of cur.near.values()) s.style.transition = 'none';
}, { passive: true });

root.addEventListener('touchmove', (e) => {
  if (fs) { fsTouchMove(e); return; }
  if (pinch) {
    if (e.cancelable) e.preventDefault();
    if (e.touches.length >= 2) movePinch(e);
    return;
  }
  if (!touch || !cur) return;
  const t = e.touches[0];
  const dx = t.clientX - touch.x;
  const dy = t.clientY - touch.y;
  if (!touch.axis) {
    const pullingDown = touch.atTop && dy > 0 && dy > Math.abs(dx);
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
      if ((Math.abs(dx) > Math.abs(dy) || pullingDown) && e.cancelable) e.preventDefault();
      return;
    }
    if (Math.abs(dx) > Math.abs(dy) * 1.1) {
      touch.axis = 'x';
      touch.held = holdVideo(cur.slide.querySelector('.media video'));
    } else touch.axis = pullingDown ? 'down' : 'y';
  }
  // Pulling down at the top: from the media it closes the post, from the post's body it
  // opens the media full screen (like the YouTube app).
  if (touch.axis === 'down') {
    if (e.cancelable) e.preventDefault();
    touch.dy = Math.max(0, dy);
    if (touch.onMedia) {
      cur.slide.style.transform = `translateY(${touch.dy}px) scale(${1 - Math.min(0.12, touch.dy / 2500)})`;
      root.style.backgroundColor = `rgba(0, 0, 0, ${Math.max(0, 1 - touch.dy / 350)})`;
    } else {
      if (!expand && !beginExpand()) { touch.axis = 'y'; return; }
      setExpand(touch.dy);
    }
    return;
  }
  if (touch.axis !== 'x') return;
  if (e.cancelable) e.preventDefault();
  const blocked = (dx > 0 && cur.i === 0) || (dx < 0 && cur.i >= cur.feed.posts.length - 1);
  touch.dx = dx;
  place(blocked ? dx / 4 : dx, false);
}, { passive: false });

const endTouch = (e) => {
  if (fs) { fsTouchEnd(e); return; }
  if (pinch) {
    if (e.touches.length < 2) endPinch();
    return;
  }
  if (!touch || !cur) return;
  const { axis, dx, dy, t, held, onMedia } = touch;
  touch = null;
  if (axis === 'down' && !onMedia) {
    if (expand) endExpand(dy >= 20);
    return;
  }
  if (axis === 'down') {
    const fast = dy / (Date.now() - t) > 0.5 && dy > 40;
    if (dy > 120 || fast) {
      cur.slide.style.transition = 'transform .18s ease-in, opacity .18s ease-in';
      cur.slide.style.transform = `translateY(${innerHeight}px)`;
      cur.slide.style.opacity = '0';
      setTimeout(() => nav.back(), 170);
    } else {
      cur.slide.style.transition = 'transform .18s ease-out';
      cur.slide.style.transform = '';
      root.style.backgroundColor = '';
    }
    return;
  }
  if (axis !== 'x') return;
  const fast = Math.abs(dx) / (Date.now() - t) > 0.45 && Math.abs(dx) > 30;
  if ((Math.abs(dx) > innerWidth * 0.22 || fast) && go(dx < 0 ? 1 : -1)) return;
  place(0, true);
  resumeHeld(held);
};
root.addEventListener('touchend', endTouch);
root.addEventListener('touchcancel', endTouch);

document.addEventListener('keydown', (e) => {
  if (!cur || !$('#zoom').hidden || e.target.matches('input, textarea')) return;
  if (e.key === 'ArrowRight') go(1);
  else if (e.key === 'ArrowLeft') go(-1);
  else if (e.key === 'Escape') nav.back();
});

root.addEventListener('click', (e) => {
  const a = e.target.closest('[data-search]');
  if (a) {
    e.preventDefault();
    hooks.search(a.dataset.search);
    return;
  }
  const sp = e.target.closest('.spoiler');
  if (sp) sp.classList.toggle('open');
});

export function mainImage(p) {
  const f = p.files;
  if (f.meta.ext === 'gif') return f.original.url;
  if (store.settings.full === 'original' && f.meta.ext !== 'swf') return f.original.url;
  return f.sample.webp || f.sample.jpg || f.original.url;
}

function videoSrc(p) {
  const v = p.files.video;
  const q = store.settings.video;
  if (v && typeof v === 'object') {
    const s = v.samples || {};
    if (q !== 'original') {
      const pick = s[q] || s['720p'] || s['480p'];
      if (pick?.url) return pick.url;
    }
    if (v.variants?.mp4?.url) return v.variants.mp4.url;
    if (v.original?.url) return v.original.url;
  }
  return p.files.original.url;
}

export function postTitle(p) {
  const head = (p.description || '').match(/^\s*h[1-6]\.\s*(.+)$/m);
  if (head && plain(head[1])) return plain(head[1]).slice(0, 140);
  const ch = p.tags.character || [];
  if (ch.length) return ch.slice(0, 3).map(pretty).join(', ') + (ch.length > 3 ? ', …' : '');
  return `Post #${p.id}`;
}

function media(p) {
  const f = p.files;
  const box = h('div', { class: 'media' });
  if (isVideo(p)) {
    box.classList.add('vbox');
    box.append(h('img', { class: 'vposter', 'data-src': f.sample.webp || f.sample.jpg, alt: '' }));
  } else if (f.meta.ext === 'swf') {
    box.append(h('img', { 'data-src': f.preview.webp || f.preview.jpg, alt: '' }),
      h('a', { class: 'swf', href: f.original.url, target: '_blank', rel: 'noopener noreferrer' }, 'Flash (.swf)'));
  } else {
    const img = h('img', { 'data-src': mainImage(p), alt: '', decoding: 'async', fetchpriority: 'low' });
    img.addEventListener('click', () => {
      if (fs) return;
      if (landscape.matches) openZoom(p, img.currentSrc || img.src);
      else enterFull({ grow: true });
    });
    box.append(img);
  }
  return box;
}

function bar(p) {
  return h('div', { class: 'title-actions' },
    h('button', { class: 'ibtn', onclick: () => moreSheet(p), title: 'More' }, icon('more')));
}

// Score with the vote buttons around it, and the favorite button with the favorite count.
function reactions(p) {
  const s = p.stats;
  const score = h('b', null, num(s.score.total));
  const vote = (value) => async () => {
    try {
      const r = await e621.vote(p.id, value);
      s.vote = r.our_score ?? (s.vote === value ? 0 : value);
      if (typeof r.score === 'number') s.score.total = r.score;
      up.classList.toggle('on', s.vote > 0);
      down.classList.toggle('on', s.vote < 0);
      score.textContent = num(s.score.total);
    } catch (e) { toast(e.message); }
  };
  const up = h('button', { class: `rbtn${s.vote > 0 ? ' on' : ''}`, onclick: vote(1), title: 'Upvote' }, icon('up', 'sm'));
  const down = h('button', { class: `rbtn${s.vote < 0 ? ' on' : ''}`, onclick: vote(-1), title: 'Downvote' }, icon('down', 'sm'));
  const favCount = h('b', null, num(s.fav_count));
  const fav = h('button', { class: `pill fav-pill${s.is_favorited ? ' on' : ''}`, title: 'Favorite' }, icon('heart', 'sm'), favCount);
  fav.onclick = async () => {
    const on = !s.is_favorited;
    try {
      await e621.favorite(p.id, on);
      s.is_favorited = on;
      s.fav_count += on ? 1 : -1;
      fav.classList.toggle('on', on);
      favCount.textContent = num(s.fav_count);
    } catch (e) { toast(e.message); }
  };
  return [h('span', { class: 'pill vote-pill' }, up, score, down), fav];
}

function moreSheet(p) {
  const url = `https://e621.net/posts/${p.id}`;
  sheet(`Post #${p.id}`, [
    { label: 'Open on e621', action: () => window.open(url, '_blank', 'noopener') },
    { label: 'Open original file', action: () => window.open(p.files.original.url, '_blank', 'noopener') },
    { label: 'Copy link', action: () => navigator.clipboard.writeText(url).then(() => toast('Link copied'), () => toast(url)) },
  ]);
}

function tagList(p) {
  const wrap = h('div', { class: 'tags' });
  for (const cat of CATEGORIES) {
    const list = p.tags[cat] || [];
    if (!list.length) continue;
    wrap.append(h('div', { class: 'tag-group' },
      h('h3', null, cat),
      h('div', { class: 'tag-chips' }, list.map((t) => h('button', { class: `tag c-${cat}`, onclick: () => hooks.search(t) }, pretty(t))))));
  }
  return wrap;
}

function stats(p) {
  return h('div', { class: 'stats' },
    reactions(p),
    h('span', { class: `rating r-${p.rating}` }, RATING[p.rating] || p.rating),
    h('span', { class: 'stat muted' }, when(p.created_at)));
}

function relations(p) {
  const chips = [];
  const r = p.relationships || {};
  if (r.parent_id) chips.push(h('a', { href: '#', class: 'chip', 'data-search': `id:${r.parent_id}` }, `Parent #${r.parent_id}`));
  if (r.children?.length === 1) chips.push(h('a', { href: '#', class: 'chip', 'data-search': `id:${r.children[0]}` }, `Child #${r.children[0]}`));
  else if (r.children?.length) chips.push(h('a', { href: '#', class: 'chip', 'data-search': `parent:${p.id} order:id_asc` }, `Children (${r.children.length})`));
  for (const id of p.pools || []) chips.push(h('a', { href: '#', class: 'chip pool', 'data-pool': id, 'data-search': `pool:${id} order:id_asc` }, `Pool #${id}`));
  return chips.length ? h('div', { class: 'chips' }, chips) : null;
}

function sources(p) {
  const list = (p.sources || []).filter((s) => !s.startsWith('-'));
  if (!list.length) return null;
  return h('details', { class: 'sources' }, h('summary', null, `Sources (${list.length})`),
    list.map((s) => (/^https?:\/\//.test(s)
      ? h('a', { href: s, target: '_blank', rel: 'noopener noreferrer' }, s.replace(/^https?:\/\/(www\.)?/, ''))
      : h('span', null, s))));
}

function buildSlide(p) {
  if (p.pending) return h('div', { class: 'slide', 'data-id': p.id }, h('div', { class: 'media pending' }, h('div', { class: 'spinner' })));
  const artists = (p.tags.artist || []).filter((a) => !['sound_warning', 'conditional_dnp', 'unknown_artist', 'epilepsy_warning'].includes(a));
  const desc = p.description?.trim();
  return h('div', { class: 'slide', 'data-id': p.id },
    media(p),
    h('div', { class: 'info' },
      h('div', { class: 'title-row' }, h('h1', { class: 'title' }, postTitle(p)), bar(p)),
      artists.length ? h('div', { class: 'byline' }, 'by ', artists.map((a, k) => [k ? ', ' : '',
        h('a', { href: '#', 'data-search': a, class: 'c-artist' }, pretty(a))])) : null,
      stats(p),
      relations(p),
      desc ? h('div', { class: 'desc dtext', html: dtext(desc) }) : null,
      sources(p),
      tagList(p),
      h('section', { class: 'comments' },
        h('h2', null, `Comments (${p.stats.comment_count})`),
        h('div', { class: 'comment-list' }))));
}

async function loadExtras(slide, p) {
  const pools = slide.querySelectorAll('[data-pool]');
  if (pools.length) {
    const ids = [...pools].map((el) => el.dataset.pool).filter((id) => !poolCache.has(id));
    if (ids.length) {
      try {
        for (const pool of await e621.pools(ids)) poolCache.set(String(pool.id), pool);
      } catch { /* chips keep their ids */ }
    }
    pools.forEach((el) => {
      const pool = poolCache.get(el.dataset.pool);
      if (pool) el.textContent = `${pretty(pool.name)} (${pool.post_count})`;
    });
  }
  if (p.stats.comment_count > 0) loadComments(slide, p, 1);
}

async function loadComments(slide, p, page) {
  const list = slide.querySelector('.comment-list');
  const spin = h('div', { class: 'spinner' });
  list.append(spin);
  try {
    const comments = await e621.comments(p.id, page);
    spin.remove();
    for (const c of comments) {
      if (c.is_hidden) continue;
      list.append(h('article', { class: 'comment' },
        h('header', null,
          h('b', null, c.creator_name),
          h('span', { class: 'muted' }, ` · ${when(c.created_at)}`),
          h('span', { class: `cscore ${c.score > 0 ? 'pos' : c.score < 0 ? 'neg' : ''}` }, c.score > 0 ? `+${c.score}` : c.score)),
        h('div', { class: 'dtext', html: dtext(c.body) })));
    }
    if (comments.length >= 50) {
      const more = h('button', { class: 'btn', onclick: () => { more.remove(); loadComments(slide, p, page + 1); } }, 'More comments');
      list.append(more);
    }
  } catch (e) {
    spin.remove();
    list.append(h('button', { class: 'btn', onclick: (ev) => { ev.target.remove(); loadComments(slide, p, page); } }, icon('refresh'), 'Retry'));
  }
}

// Portrait full screen is a state of the post view, not a separate view: the post's own media
// area grows to the screen height and its own image or video is zoomed and panned in place.
// (Landscape full screen is the separate view further down.) In this state: pinch to zoom and
// drag to pan; pinch out below the fitted size to return to the post; swipe up to shrink back
// with the finger; swipe down to drag the media and let it spring back into the post; swipe
// sideways for the next post, which opens in the same state.
let fs = null; // { p, slide, box, el, side, bw, bh, w, h, s, x, y, lastTap }
let ft = null; // the touch being followed in this state

// Full screen on a page of a pool (portrait and landscape): the full-screen media is a strip
// holding the pages next to it in the list (same pool, still images), stacked at the same width.
// Only the open page shows until zoomed in; zoomed in, the strip pans like one long image, from
// page to page, and sideways swipes don't change post. Zooming back out settles on the page in
// the middle of the screen, which becomes the open post.
// The view (fs or zoom) holds pg: { pool, el, i, a, b, w, tops: Map j → top, hs: Map j → height,
// imgs: Map j → img }; its w and h are the strip's size and its transform moves the whole strip.
const stillImage = (p) => !isVideo(p) && p.files.meta.ext !== 'swf';
const stripPage = (j, pool) => {
  const p = cur.feed.posts[j];
  return !!p && !p.pending && (p.pools || []).includes(pool) && stillImage(p);
};

function poolRun(i) {
  const p = cur.feed.posts[i];
  if (!p || cur.feed.pending || !stillImage(p)) return null;
  return (p.pools || []).find((id) => stripPage(i - 1, id) || stripPage(i + 1, id)) ?? null;
}

// The view's w and h are the open page's fitted size when this is called.
function makePages(V, i, pool, img) {
  const el = h('div', { class: 'strip' });
  img.classList.add('cur');
  el.append(img);
  V.pg = { pool, el, i, a: i, b: i, w: V.w, tops: new Map([[i, 0]]), hs: new Map([[i, V.h]]), imgs: new Map([[i, img]]) };
  pagesLayout(V);
  return el;
}

function pagesLayout(V) {
  const pg = V.pg;
  const top0 = pg.tops.get(pg.a);
  let total = 0;
  for (let j = pg.a; j <= pg.b; j++) {
    const img = pg.imgs.get(j);
    if (img) Object.assign(img.style, { top: `${pg.tops.get(j) - top0}px`, width: `${pg.w}px`, height: `${pg.hs.get(j)}px` });
    total += pg.hs.get(j);
  }
  pg.el.style.width = `${pg.w}px`;
  pg.el.style.height = `${total}px`;
  V.w = pg.w;
  V.h = total;
}

const pageTop = (pg, j = pg.i) => pg.tops.get(j) - pg.tops.get(pg.a);

// Same rule as before for a single media: a dimension smaller than the area is centred, a larger
// one may not leave a gap at either edge. A strip not zoomed in is held on its open page; while
// pinching (free) or zoomed in, the whole strip counts.
function clampView(V, free = false) {
  const sw = V.w * V.s;
  V.x = sw <= V.bw ? (V.bw - sw) / 2 : Math.min(0, Math.max(V.bw - sw, V.x));
  let top = 0;
  let hh = V.h;
  if (V.pg && !free && V.s <= 1.01) {
    top = pageTop(V.pg);
    hh = V.pg.hs.get(V.pg.i);
  }
  const sh = hh * V.s;
  const ty = top * V.s;
  V.y = sh <= V.bh ? (V.bh - sh) / 2 - ty : Math.min(-ty, Math.max(V.bh - sh - ty, V.y));
}

// Adds pages while the screen comes within two screens of either end of the strip, and loads
// the images near the screen (the sample first, then the original). onShift gets the height
// added above, which moves the strip's origin.
function pagesExtend(V, onShift) {
  const pg = V.pg;
  const zoomed = V.s > 1.01;
  pg.el.classList.toggle('zoomed', zoomed);
  const margin = (2 * V.bh) / V.s;
  const viewTop = -V.y / V.s + pg.tops.get(pg.a);
  const viewBottom = viewTop + V.bh / V.s;
  let changed = false;
  while (zoomed && viewTop - margin < pg.tops.get(pg.a) && stripPage(pg.a - 1, pg.pool)) {
    const j = pg.a - 1;
    const p = cur.feed.posts[j];
    const hgt = pg.w * (p.files.original.height || 1) / (p.files.original.width || 1);
    pg.tops.set(j, pg.tops.get(pg.a) - hgt);
    pg.hs.set(j, hgt);
    pg.a = j;
    V.y -= hgt * V.s;
    onShift?.(hgt);
    changed = true;
  }
  const bottom = () => pg.tops.get(pg.b) + pg.hs.get(pg.b);
  while (zoomed && viewBottom + margin > bottom() && stripPage(pg.b + 1, pg.pool)) {
    const j = pg.b + 1;
    const p = cur.feed.posts[j];
    pg.tops.set(j, bottom());
    pg.hs.set(j, pg.w * (p.files.original.height || 1) / (p.files.original.width || 1));
    pg.b = j;
    changed = true;
  }
  if (zoomed && viewBottom + margin > bottom() && pg.b === cur.feed.posts.length - 1 && !cur.feed.done) {
    const f = cur.feed;
    f.more().then(() => {
      if (cur?.feed !== f || V.pg !== pg) return;
      if (V === fs) fsApply();
      else if (V === zoom) applyZoom();
    });
  }
  for (let j = pg.a; j <= pg.b; j++) {
    if (pg.imgs.has(j)) continue;
    const img = h('img', { alt: '', decoding: 'async', draggable: 'false' });
    pg.imgs.set(j, img);
    pg.el.append(img);
    changed = true;
  }
  for (const [j, img] of pg.imgs) {
    if (img.getAttribute('src')) continue;
    const t = pg.tops.get(j);
    if (t > viewBottom + margin || t + pg.hs.get(j) < viewTop - margin) continue;
    const p = cur.feed.posts[j];
    img.src = mainImage(p);
    if (p.files.meta.ext !== 'gif') {
      const full = new Image();
      full.onload = () => { img.src = full.src; };
      full.src = p.files.original.url;
    }
  }
  if (changed) pagesLayout(V);
}

// The page in the middle of the screen.
function pagesCentre(V) {
  const pg = V.pg;
  const y = (V.bh / 2 - V.y) / V.s + pg.tops.get(pg.a);
  for (let j = pg.a; j <= pg.b; j++) {
    if (y < pg.tops.get(j) + pg.hs.get(j)) return j;
  }
  return pg.b;
}

// Where the strip goes for page j to show fitted and centred.
function pageFit(V, j) {
  const pg = V.pg;
  const hj = pg.hs.get(j);
  const s = Math.min(V.bw / pg.w, V.bh / hj);
  return { s, x: (V.bw - pg.w * s) / 2, y: (V.bh - hj * s) / 2 - pageTop(pg, j) * s };
}

// Page j, shown fitted, becomes the open page: the strip is resized so that its scale is 1 again,
// which leaves it looking the same.
function pagesRebase(V, j) {
  const pg = V.pg;
  const k = V.s;
  pg.w *= k;
  for (const m of [pg.tops, pg.hs]) for (const [key, v] of m) m.set(key, v * k);
  pg.imgs.get(pg.i)?.classList.remove('cur');
  pg.imgs.get(j)?.classList.add('cur');
  pg.i = j;
  V.s = 1;
  pagesLayout(V);
}

// A pan released while moving keeps going and slows down (any zoomed media, in a strip or not).
let fling = null;

function stopFling() {
  if (fling) cancelAnimationFrame(fling.raf);
  fling = null;
}

function trackPan(t, x, y) {
  t.vs = t.vs || [];
  t.vs.push([performance.now(), x, y]);
  if (t.vs.length > 5) t.vs.shift();
}

function startFling(V, t, apply) {
  stopFling();
  const vs = t.vs || [];
  if (vs.length < 2) return;
  const [t0, x0, y0] = vs[0];
  const [t1, x1, y1] = vs[vs.length - 1];
  if (performance.now() - t1 > 80 || t1 <= t0) return;
  let vx = (x1 - x0) / (t1 - t0);
  let vy = (y1 - y0) / (t1 - t0);
  if (Math.hypot(vx, vy) < 0.3) return;
  let last = performance.now();
  const step = (now) => {
    if (fling?.V !== V || (V !== fs && V !== zoom)) { fling = null; return; }
    const dt = Math.min(32, now - last);
    last = now;
    V.x += vx * dt;
    V.y += vy * dt;
    const { x, y } = V;
    clampView(V);
    if (V.x !== x) vx = 0;
    if (V.y !== y) vy = 0;
    apply();
    const k = Math.pow(0.995, dt);
    vx *= k;
    vy *= k;
    if (Math.hypot(vx, vy) < 0.02) { fling = null; return; }
    fling.raf = requestAnimationFrame(step);
  };
  fling = { V, raf: requestAnimationFrame(step) };
}

// Whether a zoomed media can't pan any further left (atLeft) or right (atRight).
const panEdges = (x, w, s, width) => ({ atLeft: s <= 1.01 || x >= -0.5, atRight: s <= 1.01 || x <= width - w * s + 0.5 });

export const fullOpen = () => fs !== null;

function fsMedia(box) {
  return box.querySelector(':scope > video') || box.querySelector(':scope > img:not(.vposter)') || box.querySelector(':scope > img');
}

// Opening full screen by tapping the image: the area grows over this long, while a scrolled
// post scrolls back to the top in the same motion.
const GROW_MS = 240;

function scrollToTop(slide, from) {
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / GROW_MS);
    slide.scrollTop = from * (1 - k) * (1 - k);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function enterFull({ from = null, grow = false, push = true } = {}) {
  if (!cur || fs) return false;
  const slide = cur.slide;
  const box = slide.querySelector('.media');
  if (!box || box.querySelector('.swf') || !fsMedia(box)) return false;
  const scrolled = slide.scrollTop;
  if (grow && scrolled > 0) scrollToTop(slide, scrolled);
  else slide.scrollTop = 0;
  slide.classList.add('full');
  const side = slide.clientWidth;
  fs = { p: cur.feed.posts[cur.i], slide, box, el: fsMedia(box), side, s: 1, x: 0, y: 0, lastTap: 0 };
  const f = fs;
  const done = () => {
    if (fs !== f) return;
    box.style.transition = '';
    box.classList.add('full');
    fsLayout();
    if (from) fsFrom(from);
    fsSharpen();
  };
  if (grow) {
    // The square's height comes from its aspect ratio, which cannot be animated: start from
    // its current height in pixels.
    box.style.transition = 'none';
    box.style.height = `${box.offsetHeight}px`;
    box.getBoundingClientRect();
    box.style.transition = `height ${GROW_MS}ms ease-out`;
    box.style.height = `${slide.clientHeight}px`;
    setTimeout(done, GROW_MS);
  } else {
    box.style.transition = 'none';
    box.style.height = `${slide.clientHeight}px`;
    done();
  }
  if (push) nav.push({ ...nav.state(), z: 'f' });
  return true;
}

// The media laid out to fit the full-height area, at scale 1, centred; on a pool page, in a strip
// with the pages next to it (see makePages).
function fsLayout() {
  fsDropPages(fs);
  const { p, box } = fs;
  fs.el = fsMedia(box);
  const W = p.files.original.width || 1;
  const H = p.files.original.height || 1;
  const bw = box.clientWidth;
  const bh = box.clientHeight;
  const fit = Math.min(bw / W, bh / H);
  Object.assign(fs, { bw, bh, w: W * fit, h: H * fit, s: 1, x: (bw - W * fit) / 2, y: (bh - H * fit) / 2 });
  const pool = fs.el.tagName === 'IMG' && !fs.el.classList.contains('vposter') ? poolRun(cur.i) : null;
  if (pool != null) {
    fs.orig = fs.el;
    fs.orig.style.visibility = 'hidden';
    fs.el = makePages(fs, cur.i, pool, h('img', { alt: '', src: fs.orig.currentSrc || fs.orig.src, draggable: 'false' }));
    box.append(fs.el);
  } else {
    fs.el.style.width = `${fs.w}px`;
    fs.el.style.height = `${fs.h}px`;
  }
  fsApply();
}

function fsDropPages(f) {
  if (!f.pg) return;
  const { el } = f.pg;
  if (ft) {
    // iOS sends the rest of a touch to the element it started on, and it only reaches the
    // viewer while that element is in the page: the strip stays, hidden, until the finger lifts.
    el.style.display = 'none';
    for (const type of ['touchend', 'touchcancel']) f.box.addEventListener(type, () => el.remove(), { once: true });
  } else el.remove();
  f.orig.style.visibility = '';
  f.el = f.orig;
  f.pg = null;
}

const fsShift = (hgt) => { if (ft) ft.y -= hgt * (ft.pinch ? ft.s : fs.s); };

function fsApply(dy = 0) {
  if (fs.pg && !dy) pagesExtend(fs, fsShift);
  fs.el.style.transform = `translate(${fs.x}px, ${fs.y + dy}px) scale(${fs.s})`;
}

function fsLocal(x, y) {
  const r = fs.box.getBoundingClientRect();
  return [x - r.left, y - r.top];
}

// Puts the media where a pinch in the post left it (on-screen rect), then fixes black borders.
function fsFrom({ left, top, width }) {
  const s = width / (fs.pg ? fs.pg.w : fs.w);
  if (s <= 1) return;
  const [x, y] = fsLocal(left, top);
  Object.assign(fs, { s, x, y: y - (fs.pg ? pageTop(fs.pg) * s : 0) });
  clampView(fs);
  fsApply();
}

function fsAnimate(on) {
  fs.el.style.transition = on ? `transform ${AREA_MS}ms ease-out` : '';
}

// Still images switch to the original file for zooming.
function fsSharpen() {
  const { p } = fs;
  const el = fs.pg ? fs.pg.imgs.get(fs.pg.i) : fs.el;
  if (el.tagName !== 'IMG' || el.classList.contains('vposter') || ['gif', 'swf'].includes(p.files.meta.ext)) return;
  if (el.src === p.files.original.url) return;
  const full = new Image();
  full.onload = () => { el.src = full.src; };
  full.src = p.files.original.url;
}

// The open post's video player arrived after the state was entered: lay it out instead.
function fsAdopt() {
  if (fs && !fs.pg && fsMedia(fs.box) !== fs.el) fsLayout();
}

function fsClear(f, keepHeight = false) {
  fsDropPages(f);
  Object.assign(f.el.style, { width: '', height: '', transform: '', transition: '' });
  f.box.classList.remove('full');
  f.box.style.transition = '';
  if (!keepHeight) {
    f.box.style.height = '';
    f.slide.classList.remove('full');
  }
}

// Zooming out: back to the open page fitted, or, in a strip, to the page in the middle of the
// screen, which then becomes the open post.
function fsSettle() {
  fsAnimate(true);
  if (!fs.pg) {
    fs.s = 1;
    clampView(fs);
    fsApply();
    return;
  }
  const j = pagesCentre(fs);
  Object.assign(fs, pageFit(fs, j));
  fsApply();
  const f = fs;
  setTimeout(() => {
    if (fs !== f || !f.pg || ft) return;
    fsAnimate(false);
    if (j !== f.pg.i) fsSwitch(j);
  }, AREA_MS + 10);
}

// The strip moves into post j's own media area, which becomes the open post.
function fsSwitch(j) {
  const f = fs;
  pagesRebase(f, j);
  const old = { slide: f.slide, box: f.box, orig: f.orig };
  jump(j);
  const slide = cur.slide;
  const box = slide.querySelector('.media');
  const orig = fsMedia(box);
  slide.scrollTop = 0;
  slide.classList.add('full');
  box.style.transition = 'none';
  box.style.height = `${slide.clientHeight}px`;
  box.classList.add('full');
  if (orig) orig.style.visibility = 'hidden';
  box.append(f.pg.el);
  old.orig.style.visibility = '';
  fsClear({ ...old, el: old.orig });
  Object.assign(f, { p: cur.feed.posts[j], slide, box, orig, side: slide.clientWidth });
  fsApply();
}

// Back to the post view: the media goes to its place in the square as the area shrinks.
function exitFull({ animate = true, fromHistory = false } = {}) {
  const f = fs;
  if (!f) return;
  stopFling();
  fs = null;
  ft = null;
  if (animate) {
    const W = f.p.files.original.width || 1;
    const H = f.p.files.original.height || 1;
    const fit = Math.min(f.side / W, f.side / H);
    const k = (W * fit) / (f.pg ? f.pg.w : f.w);
    const top = f.pg ? pageTop(f.pg) * k : 0;
    f.pg?.el.classList.remove('zoomed');
    f.el.style.transition = `transform ${AREA_MS}ms ease-out`;
    f.el.style.transform = `translate(${(f.side - W * fit) / 2}px, ${(f.side - H * fit) / 2 - top}px) scale(${k})`;
    f.box.style.transition = `height ${AREA_MS}ms ease-out`;
    f.box.style.height = `${f.side}px`;
    setTimeout(() => fsClear(f), AREA_MS + 10);
  } else fsClear(f);
  if (!fromHistory && nav.state()?.z === 'f') nav.back();
}

// The neighbouring posts show at full height while a sideways swipe drags them in.
function fsNeighbours(on) {
  for (const j of [cur.i - 1, cur.i + 1]) {
    const s = cur.near.get(j);
    const box = s?.querySelector('.media');
    if (!box) continue;
    const el = fsMedia(box);
    if (on) {
      s.scrollTop = 0;
      s.classList.add('full');
      box.style.height = `${s.clientHeight}px`;
    } else {
      s.classList.remove('full');
      box.classList.remove('full');
      box.style.height = '';
      if (el) Object.assign(el.style, { width: '', height: '', transform: '' });
    }
  }
}

function fsNeighbourOff(j) {
  const s = cur.near.get(j);
  const box = s?.querySelector('.media');
  if (!box) return;
  s.classList.remove('full');
  box.classList.remove('full');
  box.style.height = '';
  const el = fsMedia(box);
  if (el) Object.assign(el.style, { width: '', height: '', transform: '' });
}

function fsNav(dir) {
  const old = fs;
  const ni = cur.i + dir;
  if (ni < 0 || ni >= cur.feed.posts.length) return false;
  fs = null;
  for (const j of [cur.i - 1, cur.i + 1]) if (j !== ni) fsNeighbourOff(j);
  const next = cur.near.get(ni);
  next.scrollTop = 0;
  next.classList.add('full');
  next.querySelector('.media').style.height = `${next.clientHeight}px`;
  go(dir);
  enterFull({ push: false });
  setTimeout(() => { if (old.slide !== cur?.slide) fsClear(old); }, SLIDE_MS + 20);
  return true;
}

// While a zoom or pan gesture runs, the media gets its own layer; once it settles it goes back
// to normal drawing. iOS can otherwise leave stale strips of the enlarged media on screen after
// zooming back out, and the switch back makes it redraw the area cleanly (and keeps the media
// sharp). Animated GIFs keep their layer all the time (see zoomShow).
let settleTimer = null;

function holdLayer(el, isGif) {
  clearTimeout(settleTimer);
  if (!isGif) el.style.willChange = 'transform';
}

function releaseLayer(el, isGif) {
  clearTimeout(settleTimer);
  if (isGif) return;
  settleTimer = setTimeout(() => {
    el.style.willChange = '';
    el.getBoundingClientRect();
  }, AREA_MS + 60);
}

const isGif = (p) => p.files.meta.ext === 'gif';

function fsTouchStart(e) {
  stopFling();
  holdLayer(fs.el, isGif(fs.p));
  const ts = e.touches;
  if (ts.length === 2) {
    const [mx, my] = fsLocal(...mid(ts[0], ts[1]));
    ft = { pinch: true, d: dist(ts[0], ts[1]), m: [mx, my], s: fs.s, x: fs.x, y: fs.y };
    fsAnimate(false);
  } else if (ts.length === 1) {
    if (e.target.closest('.vctl')) { ft = null; return; }
    ft = {
      pinch: false, sx: ts[0].clientX, sy: ts[0].clientY, x: fs.x, y: fs.y, t: Date.now(), moved: false, axis: null, dx: 0, dy: 0,
      ...(fs.pg && fs.s > 1.01 ? { atLeft: false, atRight: false } : panEdges(fs.x, fs.w, fs.s, fs.bw)),
    };
    fsAnimate(false);
    for (const s of cur.near.values()) s.style.transition = 'none';
  }
}

function fsTouchMove(e) {
  if (!ft) return;
  if (e.cancelable) e.preventDefault();
  const ts = e.touches;
  if (ft.pinch && ts.length >= 2) {
    const s = Math.min(8, Math.max(0.4, ft.s * dist(ts[0], ts[1]) / ft.d));
    const [mx, my] = fsLocal(...mid(ts[0], ts[1]));
    const lx = (ft.m[0] - ft.x) / ft.s;
    const ly = (ft.m[1] - ft.y) / ft.s;
    Object.assign(fs, { s, x: mx - lx * s, y: my - ly * s });
    if (s >= 1) clampView(fs, true);
    fsApply();
    return;
  }
  if (ft.pinch || ts.length !== 1) return;
  const dx = ts[0].clientX - ft.sx;
  const dy = ts[0].clientY - ft.sy;
  if (Math.abs(dx) + Math.abs(dy) > 6) ft.moved = true;
  if (fs.s > 1.01 && ft.axis !== 'x') {
    if (!ft.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      const pastEdge = Math.abs(dx) > Math.abs(dy) && ((dx > 0 && ft.atLeft) || (dx < 0 && ft.atRight));
      ft.axis = pastEdge ? 'x' : 'pan';
      if (pastEdge) {
        ft.held = holdVideo(fs.el.tagName === 'VIDEO' ? fs.el : null);
        fsNeighbours(true);
      }
    }
    if (ft.axis === 'pan') {
      fs.x = ft.x + dx;
      fs.y = ft.y + dy;
      clampView(fs);
      fsApply();
      trackPan(ft, ts[0].clientX, ts[0].clientY);
      return;
    }
  }
  if (!ft.axis) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      ft.axis = 'x';
      ft.held = holdVideo(fs.el.tagName === 'VIDEO' ? fs.el : null);
      fsNeighbours(true);
    } else if (dy < 0) {
      // Swipe up: the media goes back to filling the area, which then follows the finger.
      ft.axis = 'up';
      fsClear(fs, true);
    } else ft.axis = 'down';
  }
  if (ft.axis === 'x') {
    const blocked = (dx > 0 && cur.i === 0) || (dx < 0 && cur.i >= cur.feed.posts.length - 1);
    ft.dx = dx;
    place(blocked ? dx / 4 : dx, false);
  } else if (ft.axis === 'up') {
    ft.dy = dy;
    fs.box.style.height = `${Math.max(fs.side, Math.min(fs.slide.clientHeight, fs.slide.clientHeight + dy))}px`;
  } else {
    ft.dy = dy;
    fsApply(Math.max(0, dy));
  }
}

// Once the last finger of a pinch lifts: zoomed out well below the fitted size returns to the
// post, slightly below springs back to the fitted size.
function fsPinchDone() {
  if (fs.s < 0.8) { exitFull(); return; }
  if (fs.s <= 1.01) { fsSettle(); return; }
  clampView(fs);
  fsAnimate(true);
  fsApply();
}

function fsTouchEnd(e) {
  if (fs && e.touches.length === 0) releaseLayer(fs.el, isGif(fs.p));
  if (!ft) return;
  const was = ft;
  if (was.pinch) {
    if (e.touches.length === 1) {
      const t = e.touches[0];
      ft = { pinch: false, afterPinch: true, sx: t.clientX, sy: t.clientY, x: fs.x, y: fs.y, t: Date.now(), moved: true, axis: null, dx: 0, dy: 0 };
      return;
    }
    ft = null;
    fsPinchDone();
    return;
  }
  ft = null;
  if (was.afterPinch && !was.axis) { fsPinchDone(); return; }
  if (was.axis === 'pan') {
    startFling(fs, was, () => fsApply());
    return;
  }
  if (was.axis === 'x') {
    const fast = Math.abs(was.dx) / (Date.now() - was.t) > 0.45 && Math.abs(was.dx) > 30;
    if ((Math.abs(was.dx) > innerWidth * 0.22 || fast) && fsNav(was.dx < 0 ? 1 : -1)) return;
    place(0, true);
    setTimeout(() => { if (fs && ft === null) fsNeighbours(false); }, SLIDE_MS);
    resumeHeld(was.held);
    return;
  }
  if (was.axis === 'up') {
    const f = fs;
    f.box.style.transition = `height ${AREA_MS}ms ease-out`;
    if (-was.dy >= 20) {
      fs = null;
      f.box.style.height = `${f.side}px`;
      setTimeout(() => fsClear(f), AREA_MS + 10);
      if (nav.state()?.z === 'f') nav.back();
    } else {
      f.box.style.height = `${f.slide.clientHeight}px`;
      setTimeout(() => {
        if (fs !== f) return;
        f.box.style.transition = '';
        f.box.classList.add('full');
        fsLayout();
      }, AREA_MS + 10);
    }
    return;
  }
  if (was.axis === 'down') {
    if (was.dy > 110) exitFull();
    else {
      fsAnimate(true);
      fsApply();
    }
    return;
  }
  if (!was.moved && Date.now() - was.t < 300 && (fs.pg || fs.el.tagName === 'IMG')) {
    const t = e.changedTouches[0];
    if (Date.now() - fs.lastTap < 320) {
      fs.lastTap = 0;
      fsDoubleTap(t.clientX, t.clientY);
      return;
    }
    fs.lastTap = Date.now();
  }
}

// Double tap in full screen: zoom to DOUBLE_TAP_ZOOM at that point, or back to fit if zoomed.
function fsDoubleTap(x, y) {
  if (fs.s > 1.01) { fsSettle(); return; }
  const [px, py] = fsLocal(x, y);
  const lx = (px - fs.x) / fs.s;
  const ly = (py - fs.y) / fs.s;
  Object.assign(fs, { s: DOUBLE_TAP_ZOOM, x: px - lx * DOUBLE_TAP_ZOOM, y: py - ly * DOUBLE_TAP_ZOOM });
  clampView(fs);
  fsAnimate(true);
  fsApply();
}

// Landscape full-screen view: pinch-zoom on images; when not zoomed, sideways swipes browse
// the same list as the post view and a downward swipe closes it.
const zoomRoot = $('#zoom');
let zoom = null;

export const zoomOpen = () => zoom !== null || fs !== null;

// Keeps full screen in step with a history entry: landscape full screen ('o') or the post's
// full-screen state ('f') closes when the entry no longer has it.
export function syncZoom(state) {
  if (zoom && state?.z !== 'o') closeZoom();
  if (fs && state?.z !== 'f') exitFull({ fromHistory: true });
}

function openZoom(p, placeholder, auto = false, from = null) {
  zoomRoot.hidden = false;
  nav.push({ ...nav.state(), z: 'o' });
  zoomShow(p, placeholder, auto);
  if (from) zoomFrom(from);
}

// How long the media area takes to finish growing or shrinking after the finger lifts.
const AREA_MS = 160;

// A double tap in full screen zooms to exactly this, or resets the zoom when already zoomed.
const DOUBLE_TAP_ZOOM = 2;

// Pulling down on the post's body opens its media full screen like the YouTube app: the
// square media area grows with the finger, pushing the post's text down, while the media stays
// centred in it with growing black bars. On release it grows to the full screen height and
// full screen takes over where the media already is; a tiny pull shrinks back instead.
let expand = null;

function beginExpand() {
  const p = cur.feed.posts[cur.i];
  const box = cur.slide.querySelector('.media');
  if (!box || p.files.meta.ext === 'swf') return false;
  expand = { box, side: box.offsetHeight, full: cur.slide.clientHeight, slide: cur.slide };
  box.style.transition = 'none';
  return true;
}

function setExpand(dy) {
  const { box, side, full } = expand;
  expand.dy = dy;
  box.style.height = `${Math.max(side, Math.min(full, side + dy))}px`;
}

function endExpand(commit) {
  const { box, side, full, slide } = expand;
  expand = null;
  box.style.transition = `height ${AREA_MS}ms ease-out`;
  box.style.height = `${commit ? full : side}px`;
  setTimeout(() => {
    box.style.transition = '';
    if (commit && cur?.slide === slide && enterFull()) return;
    box.style.height = '';
  }, AREA_MS + 10);
}

// Puts the full-screen media exactly where a pinch in the post view left it; only a
// dimension that would show black borders is then adjusted (centred if smaller than the
// screen, pushed to the edge if a gap is left).
function zoomFrom({ left, top, width }) {
  const s = width / (zoom.pg ? zoom.pg.w : zoom.w);
  if (s <= 1) return;
  Object.assign(zoom, { s, x: left, y: top - (zoom.pg ? pageTop(zoom.pg) * s : 0) });
  clampView(zoom);
  applyZoom();
}

// Full screen shows the open post's own video element, moved over and back, so playback
// carries on uninterrupted and iOS has no new video to refuse to start with sound.
function returnBorrowed(keepPlaying) {
  const b = zoom?.borrowed;
  if (!b) return;
  zoom.borrowed = null;
  if (!keepPlaying) pause(b.el);
  for (const k of ['width', 'height', 'transform', 'transition']) b.el.style[k] = '';
  b.box.prepend(b.el);
}

function zoomShow(p, placeholder, auto = zoom?.auto ?? false, { play = true } = {}) {
  zoom?.ctl?.detach();
  if (zoom?.home) zoom.home.style.visibility = '';
  returnBorrowed(false);
  stopMedia(zoomRoot);
  zoomRoot.innerHTML = '';
  const f = p.files;
  let el;
  let borrowed = null;
  if (isVideo(p)) {
    const own = cur?.feed.posts[cur.i] === p ? cur.slide.querySelector('.media video') : null;
    if (own?.getAttribute('src')) {
      el = own;
      borrowed = { el: own, box: own.parentElement };
    } else {
      el = makeVideo({ src: videoSrc(p), poster: f.sample.webp || f.sample.jpg, preload: 'auto' });
    }
  } else {
    el = h('img', { src: placeholder || mainImage(p), alt: '', draggable: 'false' });
    // Animated GIFs are scaled as a finished layer; redrawing every frame enlarged lags.
    if (f.meta.ext === 'gif') el.style.willChange = 'transform';
    if (!['gif', 'swf'].includes(f.meta.ext)) {
      const full = new Image();
      full.onload = () => { if (el.isConnected) el.src = full.src; };
      full.src = f.original.url;
    }
  }
  zoomRoot.append(el);
  const ctl = isVideo(p) ? videoControls(el) : null;
  if (ctl) zoomRoot.append(ctl.el);
  const home = cur?.feed.posts[cur.i] === p ? cur.slide.querySelector('.media') : null;
  if (home) home.style.visibility = 'hidden';
  zoom = { p, el, img: el, video: isVideo(p), s: 1, lastTap: 0, auto, borrowed, ctl, home };
  zoomLayout();
  if (play && zoom.video && store.settings.autoplay) playVideo(el);
}

function zoomLayout() {
  if (!zoom) return;
  stopFling();
  if (zoom.pg) {
    zoom.img.classList.remove('cur');
    zoomRoot.append(zoom.img);
    zoom.pg.el.remove();
    zoom.pg = null;
    zoom.el = zoom.img;
    zoom.el.style.top = '';
  }
  const W = zoom.p.files.original.width || 1;
  const H = zoom.p.files.original.height || 1;
  const bw = innerWidth;
  const bh = innerHeight;
  const fit = Math.min(bw / W, bh / H);
  Object.assign(zoom, { bw, bh, w: W * fit, h: H * fit, s: 1, x: (bw - W * fit) / 2, y: (bh - H * fit) / 2 });
  const pool = !zoom.video && cur?.feed.posts[cur.i] === zoom.p ? poolRun(cur.i) : null;
  if (pool != null) {
    zoom.el = makePages(zoom, cur.i, pool, zoom.img);
    zoomRoot.append(zoom.el);
  } else {
    zoom.el.style.width = `${zoom.w}px`;
    zoom.el.style.height = `${zoom.h}px`;
  }
  applyZoom();
}

export function closeZoom() {
  if (fs && !zoom) { exitFull({ animate: false, fromHistory: true }); return; }
  zoomRoot.style.opacity = '';
  zoomRoot.style.pointerEvents = '';
  if (zoom?.home) zoom.home.style.visibility = '';
  zoom?.ctl?.detach();
  const wasAuto = zoom?.auto;
  const hadBorrowed = !!zoom?.borrowed;
  returnBorrowed(true);
  stopMedia(zoomRoot);
  zoom = null;
  if (fs) fsLayout();
  if (wasAuto && !hadBorrowed && cur && store.settings.autoplay) playVideo(cur.slide.querySelector('video'));
  zoomRoot.hidden = true;
  zoomRoot.innerHTML = '';
}

function zoomTransition(t) {
  zoom.el.style.transition = t;
  if (zoom.ctl) zoom.ctl.el.style.transition = t ? `${t}, opacity .3s` : '';
}

function zoomNav(dir) {
  const ni = cur.i + dir;
  if (ni < 0 || ni >= cur.feed.posts.length) return false;
  zoom.ctl?.detach();
  zoom.ctl = null;
  returnBorrowed(false);
  go(dir, { now: true });
  zoomShow(cur.feed.posts[cur.i], undefined, undefined, { play: false });
  const el = zoom.el;
  zoomTransition('none');
  applyZoom(0, dir * innerWidth);
  el.getBoundingClientRect();
  zoomTransition('transform .2s ease-out');
  applyZoom();
  setTimeout(() => {
    if (zoom?.el !== el) return;
    zoomTransition('');
    if (zoom.video && store.settings.autoplay) playVideo(el);
  }, SLIDE_MS);
  return true;
}

function zoomDoubleTap(x, y) {
  if (zoom.s > 1.01) { zoomSettle(); return; }
  zoomTransition('transform .2s ease-out');
  zoomAt(x, y, DOUBLE_TAP_ZOOM);
  applyZoom();
  setTimeout(() => { if (zoom) zoomTransition(''); }, 220);
}

// Zooming out, as in portrait (fsSettle).
function zoomSettle() {
  const z = zoom;
  zoomTransition('transform .2s ease-out');
  if (!z.pg) {
    z.s = 1;
    clampView(z);
    applyZoom();
    setTimeout(() => { if (zoom === z) zoomTransition(''); }, 220);
    return;
  }
  const j = pagesCentre(z);
  Object.assign(z, pageFit(z, j));
  applyZoom();
  setTimeout(() => {
    if (zoom !== z || !z.pg || zt) return;
    zoomTransition('');
    if (j === z.pg.i) return;
    pagesRebase(z, j);
    if (z.home) z.home.style.visibility = '';
    jump(j);
    z.p = cur.feed.posts[j];
    z.img = z.pg.imgs.get(j);
    z.home = cur.slide.querySelector('.media');
    if (z.home) z.home.style.visibility = 'hidden';
    applyZoom();
  }, 220);
}

const clampZoom = (free = false) => clampView(zoom, free);

// The video's control bar moves with the media while it is dragged or slides in.
function applyZoom(dragY = 0, dragX = 0) {
  const z = zoom;
  if (z.pg && !dragX && !dragY) pagesExtend(z, (hgt) => { if (zt) zt.y -= hgt * (zt.pinch ? zt.s : z.s); });
  z.el.style.transform = `translate(${z.x + dragX}px, ${z.y + dragY}px) scale(${z.s})`;
  if (z.ctl) z.ctl.el.style.transform = dragX || dragY ? `translate(${dragX}px, ${Math.max(0, dragY)}px)` : '';
  zoomRoot.style.background = `rgba(0,0,0,${Math.max(0.3, 1 - Math.abs(dragY) / 400)})`;
}

function zoomAt(px, py, s) {
  const z = zoom;
  const lx = (px - z.x) / z.s;
  const ly = (py - z.y) / z.s;
  z.s = s;
  z.x = px - lx * s;
  z.y = py - ly * s;
  clampZoom();
}

let zt = null;
const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
const mid = (a, b) => [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2];
const single = (t) => ({
  pinch: false, sx: t.clientX, sy: t.clientY, x: zoom.x, y: zoom.y, t: Date.now(), moved: false, axis: null, dx: 0, dy: 0,
  ...(zoom.pg && zoom.s > 1.01 ? { atLeft: false, atRight: false } : panEdges(zoom.x, zoom.w, zoom.s, innerWidth)),
});


zoomRoot.addEventListener('touchstart', (e) => {
  stopFling();
  if (zoom) holdLayer(zoom.el, isGif(zoom.p));
  if (!zoom) { zt = null; return; }
  const ts = e.touches;
  if (ts.length === 2) {
    zt = { pinch: true, d: dist(ts[0], ts[1]), m: mid(ts[0], ts[1]), s: zoom.s, x: zoom.x, y: zoom.y, moved: true };
  } else if (ts.length === 1) {
    if (e.target.closest('.vctl')) { zt = null; return; }
    zt = single(ts[0]);
  }
}, { passive: true });

zoomRoot.addEventListener('touchmove', (e) => {
  if (!zoom || !zt) return;
  if (e.cancelable) e.preventDefault();
  const ts = e.touches;
  if (zt.pinch && ts.length >= 2) {
    const s = Math.min(8, Math.max(1, zt.s * dist(ts[0], ts[1]) / zt.d));
    const [mx, my] = mid(ts[0], ts[1]);
    const lx = (zt.m[0] - zt.x) / zt.s;
    const ly = (zt.m[1] - zt.y) / zt.s;
    zoom.s = s;
    zoom.x = mx - lx * s;
    zoom.y = my - ly * s;
    clampZoom(true);
    applyZoom();
  } else if (!zt.pinch && ts.length === 1) {
    const dx = ts[0].clientX - zt.sx;
    const dy = ts[0].clientY - zt.sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) zt.moved = true;
    // Zoomed: pan, unless the swipe pushes past an edge already reached, which changes post.
    if (zoom.s > 1.01 && zt.axis !== 'x') {
      if (!zt.axis) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        const pastEdge = Math.abs(dx) > Math.abs(dy) && ((dx > 0 && zt.atLeft) || (dx < 0 && zt.atRight));
        zt.axis = pastEdge ? 'x' : 'pan';
        if (pastEdge && zoom.video) zt.held = holdVideo(zoom.el);
      }
      if (zt.axis === 'pan') {
        zoom.x = zt.x + dx;
        zoom.y = zt.y + dy;
        clampZoom();
        applyZoom();
        trackPan(zt, ts[0].clientX, ts[0].clientY);
        return;
      }
    }
    if (!zt.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      zt.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : landscape.matches ? 'none' : 'y';
      if (zt.axis === 'x' && zoom.video) zt.held = holdVideo(zoom.el);
    }
    if (zt.axis === 'x') {
      const blocked = (dx > 0 && cur.i === 0) || (dx < 0 && cur.i >= cur.feed.posts.length - 1);
      zt.dx = dx;
      applyZoom(0, blocked ? dx / 4 : dx);
    } else if (zt.axis === 'y') {
      zt.dy = dy;
      applyZoom(dy);
    }
  }
}, { passive: false });

zoomRoot.addEventListener('touchend', (e) => {
  if (zoom && e.touches.length === 0) releaseLayer(zoom.el, isGif(zoom.p));
  if (!zoom || !zt) return;
  const was = zt;
  if (e.touches.length === 1) {
    zt = { ...single(e.touches[0]), moved: true };
    return;
  }
  zt = null;
  if (was.pinch) {
    if (zoom.s <= 1.01 && zoom.pg) zoomSettle();
    else {
      zoomTransition('transform .2s ease-out');
      clampZoom();
      applyZoom();
      setTimeout(() => { if (zoom) zoomTransition(''); }, 220);
    }
    return;
  }
  if (was.axis === 'pan') {
    startFling(zoom, was, () => applyZoom());
    return;
  }
  if (!was.pinch && was.axis === 'x') {
    const fast = Math.abs(was.dx) / (Date.now() - was.t) > 0.45 && Math.abs(was.dx) > 30;
    if ((Math.abs(was.dx) > innerWidth * 0.22 || fast) && zoomNav(was.dx < 0 ? 1 : -1)) return;
    zoomTransition('transform .18s ease-out');
    applyZoom();
    resumeHeld(was.held);
    setTimeout(() => { if (zoom) zoomTransition(''); }, 200);
    return;
  }
  if (!was.pinch && was.axis === 'y' && Math.abs(was.dy) > 110) {
    if (zoom.auto) nav.back(2);
    else nav.back();
    return;
  }
  if (!was.pinch && !was.moved && !zoom.video && Date.now() - was.t < 300) {
    const t = e.changedTouches[0];
    if (Date.now() - zoom.lastTap < 320) {
      zoom.lastTap = 0;
      zoomDoubleTap(t.clientX, t.clientY);
      return;
    }
    zoom.lastTap = Date.now();
  }
  applyZoom();
});

// In landscape full screen a tap anywhere plays or pauses the video (and shows its bar).
zoomRoot.addEventListener('click', (e) => {
  if (!zoom?.video || e.target.closest('.vctl')) return;
  e.stopPropagation();
  videoTap(e, () => {
    togglePlay(zoom.el);
    zoom.ctl?.poke();
  }, (ev) => zoomDoubleTap(ev.clientX, ev.clientY));
}, { capture: true });

zoomRoot.addEventListener('wheel', (e) => {
  if (!zoom) return;
  e.preventDefault();
  zoomAt(e.clientX, e.clientY, Math.min(8, Math.max(1, zoom.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15))));
  applyZoom();
}, { passive: false });

document.addEventListener('keydown', (e) => {
  if (!zoom) return;
  if (e.key === 'ArrowRight') zoomNav(1);
  else if (e.key === 'ArrowLeft') zoomNav(-1);
});

// In landscape the open post is shown full screen; back in portrait it returns to the post view.
const landscape = matchMedia('(orientation: landscape)');

function autoFullScreen() {
  if (!cur || cur.feed.pending || zoom || !landscape.matches) return;
  openZoom(cur.feed.posts[cur.i], undefined, true);
}

landscape.addEventListener('change', () => {
  if (landscape.matches) autoFullScreen();
  else if (zoom?.auto) nav.back();
});

// Keep the neighbouring posts and full screen in place when the screen size changes.
window.addEventListener('resize', () => {
  if (cur) place(0, false);
  if (fs && !landscape.matches) fsLayout();
  zoomLayout();
});
