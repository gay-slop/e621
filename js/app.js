import { $, h, icon, toast, screenParts, scroller, pullToRefresh } from './util.js';
import { store, loadState, onSettings, setSetting, addRecent, removeRecent, isSaved, toggleSaved } from './state.js';
import { ORDERS, todayET, addDays, PERIODS, dateTag, dateLabel, allPosts, bakeOrder, orderOf, withOrder, stripOrder } from './query.js';
import { Feed } from './feed.js';
import { openViewer, openPending, pendingPost, closeViewer, viewerOpen, viewerHooks, viewerScroll, zoomOpen, closeZoom, syncZoom, endPreview } from './viewer.js';
import { SearchScreen, orderSelect } from './search.js';
import { settingsScreen } from './settings.js';
import * as nav from './nav.js';
import { loadFilters } from './filters.js';
import { loadSaved } from './saved.js';

const main = $('#screens');
const tabs = $('#tabs');
const scrollPos = new Map();
let current = null; // { s, q, t }

// Each tab remembers its trail of screens (see nav.js), and screens opened from a tab (a
// tag search, the search screen) stay in that tab. Tapping the active tab again resets it.
const ROOTS = { daily: { s: 'daily' }, search: { s: 'search' }, favs: { s: 'favs' }, settings: { s: 'settings' } };
const tabOf = (st) => st.t || (st.s === 'results' ? 'search' : st.s);

const openPost = (feed, i) => openViewer(feed, i);


const runSearch = (q, order) => {
  q = bakeOrder(q, order);
  addRecent(q);
  go({ s: 'results', q });
};

// The history only holds the current tab's trail, so back (arrow or gesture) stays in it.
function back() {
  slideBack();
}

// Daily: posts from one day (or week/month) in the chosen order.
const daily = {
  date: todayET(),
  feed: null,
  el: h('section', { class: 'screen daily', hidden: true }),
  body: h('div', { class: 'day-body' }),
  build() {
    const today = todayET();
    const step = PERIODS[store.settings.period] || 1;
    const picker = h('input', { type: 'date', class: 'date-input', max: today, value: this.date });
    picker.addEventListener('change', () => { if (picker.value) this.setDate(picker.value > today ? today : picker.value); });
    const dates = allPosts(store.settings.period)
      ? [h('span', { class: 'date-label' }, dateLabel(this.date, store.settings.period))]
      : [
        h('button', { class: 'ibtn', title: 'Earlier', onclick: () => this.setDate(addDays(this.date, -step)) }, icon('left')),
        h('label', { class: 'date-label' }, h('span', null, dateLabel(this.date, store.settings.period)), picker),
        h('button', { class: 'ibtn', title: 'Later', disabled: this.date >= today, onclick: () => this.setDate(addDays(this.date, step) > today ? today : addDays(this.date, step)) }, icon('right')),
      ];
    const header = h('header', { class: 'top bar' },
      dates,
      h('span', { class: 'grow' }),
      orderSelect(store.settings.dailyOrder, (o) => setSetting('dailyOrder', o)));
    screenParts(this.el, header, this.body);
  },
  setDate(d) {
    this.date = d;
    this.reload();
  },
  reload() {
    this.feed?.destroy();
    this.build();
    this.feed = new Feed(dateTag(this.date, store.settings.period), openPost, { order: store.settings.dailyOrder });
    this.body.replaceChildren(this.feed.el);
    scroller(this.el).scrollTop = 0;
    scrollPos.delete('daily:');
    return this.feed.more();
  },
};

// Horizontal swipes on the daily grid step through days: left is later, right is earlier.
function daySwipe(el) {
  let t = null;
  const step = () => PERIODS[store.settings.period] || 1;
  const canGo = (dir) => dir < 0 || daily.date < todayET();
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || viewerOpen() || allPosts(store.settings.period)) { t = null; return; }
    const p = e.touches[0];
    t = { x: p.clientX, y: p.clientY, time: Date.now(), axis: null, dx: 0 };
    el.style.transition = 'none';
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!t) return;
    const p = e.touches[0];
    const dx = p.clientX - t.x;
    const dy = p.clientY - t.y;
    if (!t.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
        if (Math.abs(dx) > Math.abs(dy) && e.cancelable) e.preventDefault();
        return;
      }
      t.axis = Math.abs(dx) > Math.abs(dy) * 1.1 ? 'x' : 'y';
    }
    if (t.axis !== 'x') return;
    if (e.cancelable) e.preventDefault();
    t.dx = dx;
    el.style.transform = `translateX(${canGo(dx < 0 ? 1 : -1) ? dx : dx / 4}px)`;
  }, { passive: false });
  const end = () => {
    if (!t) return;
    const { axis, dx, time } = t;
    t = null;
    if (axis !== 'x') return;
    const dir = dx < 0 ? 1 : -1;
    const fast = Math.abs(dx) / (Date.now() - time) > 0.45 && Math.abs(dx) > 30;
    if (!(Math.abs(dx) > innerWidth * 0.22 || fast) || !canGo(dir)) {
      el.style.transition = 'transform .18s ease-out';
      el.style.transform = '';
      return;
    }
    el.style.transition = 'transform .16s ease-in';
    el.style.transform = `translateX(${-dir * innerWidth}px)`;
    setTimeout(() => {
      const next = addDays(daily.date, dir * step());
      daily.setDate(next > todayET() ? todayET() : next);
      el.style.transition = 'none';
      el.style.transform = `translateX(${dir * innerWidth}px)`;
      el.getBoundingClientRect();
      el.style.transition = 'transform .2s ease-out';
      el.style.transform = '';
    }, 160);
  };
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
}
daySwipe(daily.body);

// Search results, kept per query so going back restores the grid and scroll position.
const results = new Map();

function resultsPage(q, { raw = false, title, urgent = false } = {}) {
  const key = `${raw ? 'raw:' : ''}${q}`;
  let page = results.get(key);
  if (page) return page;
  const el = h('section', { class: 'screen', hidden: true });
  const star = h('button', { class: `ibtn${isSaved(q) ? ' on' : ''}`, title: 'Save search', onclick: () => star.classList.toggle('on', toggleSaved(q)) }, icon('star'));
  const feed = new Feed(q, openPost, { raw, urgent });
  screenParts(el,
    h('header', { class: 'top bar' },
      title ? null : h('button', { class: 'ibtn', title: 'Back', onclick: back }, icon('left')),
      title
        ? h('h1', { class: 'qbtn' }, title)
        : h('button', { class: 'qbtn', onclick: () => go({ s: 'search', q }) }, icon('search', 'sm'), h('span', null, stripOrder(q) || 'All posts')),
      raw || !orderOf(q) ? null : orderSelect(orderOf(q), (o) => {
        const next = withOrder(q, o);
        removeRecent(q);
        addRecent(next);
        go({ s: 'results', q: next }, { push: false });
      }),
      title ? null : star),
    feed.el);
  main.append(el);
  page = { el, feed, key };
  page.refresh = () => {
    const f = new Feed(q, openPost, { raw });
    page.feed.destroy();
    page.feed = f;
    scroller(el).replaceChildren(f.el);
    f.more();
  };
  pullToRefresh(el, async (clear) => {
    const f = new Feed(q, openPost, { raw });
    page.feed.destroy();
    page.feed = f;
    setTimeout(() => { scroller(el).replaceChildren(); clear(); }, 250);
    await Promise.all([f.preload(), new Promise((r) => setTimeout(r, 400))]);
    scroller(el).replaceChildren(f.el);
    f.observe();
  });
  results.set(key, page);
  if (results.size > 8) {
    const [oldKey, old] = results.entries().next().value;
    if (old !== page && current?.q !== oldKey) { old.feed.destroy(); old.el.remove(); results.delete(oldKey); }
  }
  feed.more();
  return page;
}

function resetResults() {
  for (const page of results.values()) { page.feed.destroy(); page.el.remove(); }
  results.clear();
}

const search = new SearchScreen((q) => runSearch(q), back);
const settings = settingsScreen();
main.append(daily.el, search.el, settings.el);

function screenFor(state) {
  switch (state.s) {
    case 'search': return search.el;
    case 'settings': return settings.el;
    case 'results': return resultsPage(state.q || '').el;
    case 'favs': return resultsPage(`fav:${store.user}`, { title: 'Favorites' }).el;
    default: return daily.el;
  }
}

const scrollKey = (st) => `${tabOf(st)}:${st.s}:${st.q || ''}`;

function apply(state, how = {}) {
  state = state || { s: 'daily' };
  syncZoom(state);
  // The open post belongs to another screen (back from a post opened by a link): it closes,
  // and the screen's own post reopens below.
  if (viewerOpen() && (!state.v || (current && scrollKey(current) !== scrollKey(state)))) {
    const { id, top } = viewerScroll();
    postScroll.set(id, top);
    closeViewer();
  }
  showScreen(state, how);
  if (state.v && !viewerOpen()) reopenPost(state);
  // Leaving full screen after browsing in it: the post entry still names the earlier post.
  const shown = viewerOpen() && viewerScroll().id;
  if (state.v && shown && shown !== state.v) nav.replace({ ...nav.state(), v: shown });
}

// Coming back to a post's history entry (e.g. back from a tag search) reopens that post,
// scrolled to where it was left.
const postScroll = new Map();

function reopenPost(state, { preview = false } = {}) {
  const feed = state.s === 'daily' ? daily.feed
    : state.s === 'results' ? resultsPage(state.q || '').feed
      : state.s === 'favs' ? resultsPage(`fav:${store.user}`, { title: 'Favorites' }).feed : null;
  const i = feed ? feed.posts.findIndex((p) => p.id === state.v) : -1;
  if (i >= 0) openViewer(feed, i, { push: false, scroll: postScroll.get(state.v) || 0, preview });
}

function showScreen(state, how = {}) {
  if (current && scrollKey(current) === scrollKey(state)) return;
  if (current) {
    const prev = screenFor(current);
    scrollPos.set(scrollKey(current), scroller(prev)?.scrollTop || 0);
    prev.hidden = true;
  }
  current = { s: state.s, q: state.q, t: tabOf(state) };
  const el = screenFor(current);
  el.hidden = false;
  if (state.s === 'search') search.show(how.back ? state.q || '' : state.q, { focus: !how.back });
  if (state.s === 'settings') {
    settings.render();
    loadFilters();
  }
  const sc = scroller(el);
  if (sc) sc.scrollTop = scrollPos.get(scrollKey(current)) || 0;
  updateBack();
  renderTabs();
}

function updateBack() {
  const btn = screenFor(current).querySelector(':scope > .top [title=Back]');
  if (btn) btn.hidden = nav.index() === 0;
}

// Opens a screen in the current tab: a new entry in its trail, or (push: false) in place.
function go(state, { push = true } = {}) {
  state = { s: state.s, q: state.q, t: current?.t || tabOf(state) };
  if (zoomOpen()) closeZoom();
  if (viewerOpen()) {
    const { id, top } = viewerScroll();
    postScroll.set(id, top);
    closeViewer();
  }
  if (push) nav.push(state);
  else nav.replace(state);
  apply(state);
}

nav.onPop((state) => apply(state, { back: true }));

// Edge swipe back (the iOS one is disabled, see nav.js): a swipe starting at the left edge
// drags the current screen, or the open post, to the right and shows the previous screen of
// the tab underneath; past a third of the width (or quickly) it goes back. The tab bar stays.
const EDGE = 22;
let edge = null;

function edgeLayers() {
  const st = nav.state();
  const prev = nav.previous();
  if (!st || !prev || st.z || zoomOpen()) return null;
  if (st.v && viewerOpen()) {
    // A post opened by a link: the screen behind it is not where back leads, so it stays hidden.
    const other = prev.v && scrollKey(prev) !== scrollKey(current);
    return { top: $('#viewer'), under: null, hide: other ? screenFor(current) : null };
  }
  const top = screenFor(current);
  const under = screenFor(prev);
  return top === under ? null : { top, under, prev };
}

// When the previous entry had a post open, that post is opened underneath straight away (the
// post view drawn below the sliding screen), and the tab bar fades out as the post comes in.
let hiddenUnder = null;

function beginEdge(e = edge) {
  const { top, under, prev } = e;
  if (e.hide) {
    hiddenUnder = e.hide;
    hiddenUnder.style.visibility = 'hidden';
  }
  if (under === search.el) search.show(prev.q || '', { focus: false });
  if (prev?.v && !viewerOpen()) {
    reopenPost(prev, { preview: true });
    if (viewerOpen()) {
      e.post = true;
      $('#viewer').style.zIndex = '-1';
    }
  }
  if (under && !e.post) {
    under.hidden = false;
    under.style.zIndex = '1';
    const sc = scroller(under);
    if (sc) sc.scrollTop = scrollPos.get(scrollKey(prev)) || 0;
  }
  if (top !== $('#viewer')) top.style.zIndex = '2';
  top.style.transition = 'none';
  top.style.boxShadow = '-12px 0 30px rgba(0, 0, 0, 0.7)';
}

function resetEdge(top, under, went, post = false) {
  if (hiddenUnder) {
    hiddenUnder.style.visibility = '';
    hiddenUnder = null;
  }
  top.style.transition = '';
  top.style.transform = '';
  top.style.boxShadow = '';
  top.style.zIndex = '';
  tabs.style.transition = '';
  tabs.style.opacity = '';
  if (post) {
    $('#viewer').style.zIndex = '';
    if (went) endPreview();
    else closeViewer();
  }
  if (under) {
    under.style.zIndex = '';
    if (!went) under.hidden = true;
  }
}

// The back arrow plays the same slide-out, then goes back.
function slideBack() {
  const layers = edgeLayers();
  if (!layers || edge) { nav.back(); return; }
  const { top, under } = layers;
  beginEdge(layers);
  top.getBoundingClientRect();
  top.style.transition = 'transform .25s ease-out';
  top.style.transform = `translateX(${innerWidth}px)`;
  if (layers.post) {
    tabs.style.transition = 'opacity .25s ease-out';
    tabs.style.opacity = '0';
  }
  setTimeout(() => {
    nav.back();
    setTimeout(() => resetEdge(top, under, true, layers.post), 30);
  }, 250);
}

// On the search screen and search results, nothing else uses sideways swipes, so a rightward
// swipe starting anywhere goes back too (not on the text field or its suggestions). Such a
// touch is only taken over once it turns out to be a rightward swipe, so scrolling and
// pull-to-refresh keep working.
const swipeAnywhere = (target) => !viewerOpen() && ['search', 'results'].includes(current?.s)
  && !target.closest('input, textarea, select, .ac');

document.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1 || e.target.closest('#tabs')) return;
  const t = e.touches[0];
  const anywhere = t.clientX > EDGE;
  if (anywhere && !swipeAnywhere(e.target)) return;
  const layers = edgeLayers();
  if (!layers) return;
  if (!anywhere) e.stopPropagation();
  edge = { ...layers, x: t.clientX, y: t.clientY, t: Date.now(), axis: null, dx: 0, anywhere };
}, { capture: true, passive: true });

document.addEventListener('touchmove', (e) => {
  if (!edge) return;
  const t = e.touches[0];
  const dx = t.clientX - edge.x;
  const dy = t.clientY - edge.y;
  if (!edge.axis) {
    if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
      if (!edge.anywhere) e.stopPropagation();
      return;
    }
    edge.axis = dx > Math.abs(dy) ? 'x' : 'y';
    if (edge.anywhere && edge.axis !== 'x') { edge = null; return; }
    if (edge.axis === 'x') beginEdge();
  }
  e.stopPropagation();
  if (edge.axis !== 'x') return;
  if (e.cancelable) e.preventDefault();
  edge.dx = Math.max(0, dx);
  edge.top.style.transform = `translateX(${edge.dx}px)`;
  if (edge.post) tabs.style.opacity = String(Math.max(0, 1 - edge.dx / innerWidth));
}, { capture: true, passive: false });

const endEdge = (e) => {
  if (!edge) return;
  if (edge.anywhere && edge.axis !== 'x') { edge = null; return; }
  e.stopPropagation();
  const { top, under, axis, dx, t, post } = edge;
  edge = null;
  if (axis !== 'x') return;
  const fast = dx / (Date.now() - t) > 0.5 && dx > 40;
  top.style.transition = 'transform .2s ease-out';
  if (post) tabs.style.transition = 'opacity .2s ease-out';
  if (e.type === 'touchend' && (dx > innerWidth / 3 || fast)) {
    top.style.transform = `translateX(${innerWidth}px)`;
    if (post) tabs.style.opacity = '0';
    setTimeout(() => {
      nav.back();
      setTimeout(() => resetEdge(top, under, true, post), 30);
    }, 200);
  } else {
    top.style.transform = '';
    if (post) tabs.style.opacity = '';
    setTimeout(() => resetEdge(top, under, false, post), 210);
  }
};
document.addEventListener('touchend', endEdge, { capture: true });
document.addEventListener('touchcancel', endEdge, { capture: true });

// Shows another tab with its remembered trail: the history is rebuilt from it, so back
// moves through that tab's screens and posts.
// Synchronous, so a tab tap that shows the search screen can still open the keyboard.
function switchTab(t, states) {
  if (zoomOpen()) closeZoom();
  if (viewerOpen()) closeViewer();
  const tr = states || nav.trail(t).filter(Boolean);
  nav.rebuild(t, tr.length ? tr : [{ ...ROOTS[t], t }]);
  apply(nav.state());
}

function renderTabs() {
  const items = [['daily', 'grid', 'Posts'], ['search', 'search', 'Search']];
  if (store.user) items.push(['favs', 'heart', 'Favorites']);
  items.push(['settings', 'gear', 'Settings']);
  tabs.replaceChildren(...items.map(([t, ic, label]) => h('button', {
    class: current?.t === t ? 'on' : '',
    onclick: () => {
      if (t === current?.t) resetTab(t);
      else switchTab(t);
    },
  }, icon(ic), h('span', null, label))));
}

// Back to the tab's first screen, reloaded: Posts shows today's or all posts again from the
// top, Search an empty search, Favorites reloads, Settings scrolls to the top.
function resetTab(t) {
  const root = { ...ROOTS[t], t };
  scrollPos.delete(scrollKey(root));
  switchTab(t, [root]);
  updateBack();
  if (t === 'daily') {
    daily.date = todayET();
    daily.reload();
  } else if (t === 'search') {
    search.show('');
  } else if (t === 'favs') {
    resultsPage(`fav:${store.user}`, { title: 'Favorites' }).refresh();
  }
  scroller(screenFor(root))?.scrollTo({ top: 0 });
}

// A link to a single post (a parent, an only child, a post # link) opens that post directly,
// once it has loaded; going back returns to the post the link was on.
async function openSingle(id) {
  const q = `id:${id}`;
  const page = resultsPage(q, { urgent: true });
  go({ s: 'results', q });
  const open = () => {
    const i = page.feed.posts.findIndex((p) => p.id === id);
    if (i >= 0) openViewer(page.feed, i, { push: false });
    return i >= 0;
  };
  if (open()) return;
  openPending(id, page.feed.grid);
  await page.feed.more();
  if (pendingPost() !== id) return;
  if (!open()) {
    closeViewer();
    nav.replace({ s: 'results', q, t: current.t });
  }
}

viewerHooks({ search: (q) => {
  const single = q.trim().match(/^id:(\d+)$/);
  if (single) openSingle(Number(single[1]));
  else runSearch(q);
} });

onSettings((key) => {
  if (key === 'saved') {
    search.renderLists();
    search.updateStar();
  }
  // Logged in or out: the Favorites tab appears or goes, and posts reload with the account's
  // favorites and votes.
  if (key === 'user') renderTabs();
  if (['dailyOrder', 'period', 'blacklist', 'blacklistOff', 'user'].includes(key)) {
    daily.reload();
    resetResults();
    if (current?.s === 'results' || current?.s === 'favs') {
      const st = current;
      current = null;
      apply(st);
    }
  } else if (key === 'thumbs') {
    daily.reload();
    resetResults();
  }
});

// After the phone turns, iOS can leave the page shifted inside the app, so touches land below
// what is drawn. Put it back a few times while the rotation settles, and make iOS lay the page
// out again once. Only on rotation: resetting on every scroll or resize fought with the
// keyboard (the suggestion list shook).
function unshift() {
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
}

function afterRotate() {
  [0, 100, 300, 600, 1000].forEach((ms) => setTimeout(unshift, ms));
  setTimeout(() => {
    document.body.style.display = 'none';
    document.body.getBoundingClientRect();
    document.body.style.display = '';
    unshift();
  }, 350);
}
matchMedia('(orientation: portrait)').addEventListener('change', afterRotate);
window.addEventListener('orientationchange', afterRotate);

// The suggestion list fits above the on-screen keyboard: --vvh is the height left visible.
const fitKeyboard = () => document.documentElement.style.setProperty('--vvh', `${window.visualViewport?.height || innerHeight}px`);
window.visualViewport?.addEventListener('resize', fitKeyboard);
fitKeyboard();
async function start() {
  await loadState();
  loadFilters();
  loadSaved();
  daily.reload();
  pullToRefresh(daily.el, async (clear) => {
    const f = new Feed(dateTag(daily.date, store.settings.period), openPost, { order: store.settings.dailyOrder });
    daily.feed?.destroy();
    daily.feed = f;
    setTimeout(() => { daily.body.replaceChildren(); clear(); }, 250);
    await Promise.all([f.preload(), new Promise((r) => setTimeout(r, 400))]);
    daily.body.replaceChildren(f.el);
    f.observe();
  });
  await nav.rebuild('daily', [{ s: 'daily', t: 'daily' }]);
  apply(nav.state());
}

start().catch((e) => toast(String(e.message || e)));
