import { $, h, icon, toast, screenParts, scroller, pullToRefresh } from './util.js';
import { store, loadState, onSettings, setSetting, addRecent, removeRecent, isSaved, toggleSaved } from './state.js';
import { ORDERS, todayET, addDays, PERIODS, dateTag, dateLabel, allPosts, bakeOrder, orderOf, withOrder, stripOrder } from './query.js';
import { Feed } from './feed.js';
import { openViewer, openPending, pendingPost, closeViewer, viewerOpen, viewerHooks, viewerScroll, zoomOpen, closeZoom, syncZoom, endPreview } from './viewer.js';
import { SearchScreen, orderSelect } from './search.js';
import { settingsScreen } from './settings.js';
import * as nav from './nav.js';
import { ROOTS } from './nav.js';
import { backGesture } from '../phone-ui/back.js';
import { shell } from '../phone-ui/shell.js';
import { tabBar } from '../phone-ui/tabs.js';
import { loadFilters } from './filters.js';
import { loadSaved } from './saved.js';

const main = $('#screens');
const scrollPos = new Map();
let current = null; // { s, q, t }

// Each tab remembers its trail of screens (see nav.js), and screens opened from a tab (a
// tag search, the search screen) stay in that tab. Tapping the active tab again resets it.
const tabOf = (st) => st.t || (st.s === 'results' ? 'search' : st.s);

const openPost = (feed, i) => openViewer(feed, i);


const runSearch = (q, order) => {
  q = bakeOrder(q, order);
  addRecent(q);
  go({ s: 'results', q });
};

// The history only holds the current tab's trail, so back (arrow or gesture) stays in it.
function back() {
  if (!pages.back()) nav.back();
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
  pages.finish();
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

// Going back slides the current screen, or the open post, away and shows the previous screen of
// the tab underneath, dragged by a finger or after a tap on the back arrow.
function backLayers() {
  const st = nav.state();
  const prev = nav.previous();
  if (!prev || st.z || zoomOpen()) return null;
  if (st.v && viewerOpen()) {
    // A post opened by a link: the screen behind it is not where back leads, so it stays hidden.
    const other = prev.v && scrollKey(prev) !== scrollKey(current);
    return other ? { over: $('#viewer'), covered: screenFor(current) } : { over: $('#viewer'), under: screenFor(current) };
  }
  const over = screenFor(current);
  const under = screenFor(prev);
  return over === under ? null : { over, under, prev, shown: under };
}

const pages = backGesture({
  stage: main,
  history: nav.history,
  allowed: () => !!backLayers(),
  begin() {
    const layers = backLayers();
    if (!layers) return null;
    const { covered, prev, shown } = layers;
    if (covered) covered.style.visibility = 'hidden';
    if (shown === search.el) search.show(prev.q || '', { focus: false });
    // When the previous entry had a post open, that post is opened underneath straight away,
    // drawn below the sliding screen, and the tab bar fades out as the post comes in.
    if (prev?.v && !viewerOpen()) {
      reopenPost(prev, { preview: true });
      if (viewerOpen()) {
        $('#viewer').style.zIndex = '-1';
        return { over: layers.over, under: $('#viewer'), fade: $('#tabs'), post: true };
      }
    }
    if (shown) {
      shown.hidden = false;
      const sc = scroller(shown);
      if (sc) sc.scrollTop = scrollPos.get(scrollKey(prev)) || 0;
    }
    return layers;
  },
  end({ covered, shown, post }, went) {
    if (went) apply(nav.state(), { back: true });
    if (covered) covered.style.visibility = '';
    if (post) {
      $('#viewer').style.zIndex = '';
      if (went) endPreview();
      else closeViewer();
    }
    if (shown && !went) shown.hidden = true;
  },
  // On the search screen and search results, nothing else uses sideways swipes, so a rightward
  // swipe starting anywhere goes back too (not on the text field or its suggestions).
  starts(e) {
    if (e.target.closest('#tabs')) return false;
    return (!viewerOpen() && ['search', 'results'].includes(current?.s) && !e.target.closest('input, textarea, select, .ac')) || undefined;
  },
});

// Shows another tab with its remembered trail: the history is rebuilt from it, so back
// moves through that tab's screens and posts.
// Synchronous, so a tab tap that shows the search screen can still open the keyboard.
function switchTab(t, states) {
  pages.finish();
  if (zoomOpen()) closeZoom();
  if (viewerOpen()) closeViewer();
  nav.rebuild(t, states || nav.trail(t));
  apply(nav.state());
}

let tabBarShown = null;
const tabs = tabBar($('#tabs'), [], (t) => {
  if (t === current?.t) resetTab(t);
  else switchTab(t);
});

function renderTabs() {
  const favs = !!store.user;
  if (tabBarShown !== favs) {
    tabBarShown = favs;
    const items = [['daily', 'grid', 'Posts'], ['search', 'search', 'Search']];
    if (favs) items.push(['favs', 'heart', 'Favorites']);
    items.push(['settings', 'gear', 'Settings']);
    tabs.fill(items.map(([id, ic, label]) => ({ id, label, icon: icon(ic) })));
  }
  tabs.select(current?.t);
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

shell();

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
  apply(nav.state());
}

start().catch((e) => toast(String(e.message || e)));
