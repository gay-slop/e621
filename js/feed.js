import { h, icon, num } from './util.js';
import * as e621 from './e621.js';
import { store } from './state.js';
import { blacklistFilter, finalTags } from './query.js';

const LIMIT = 60;

export function prepPost(p) {
  const t = p.tags || {};
  p._tags = Array.isArray(t) ? t : Object.values(t).flat();
  p._tagset = new Set(p._tags);
  return p;
}

export function isVideo(p) {
  return ['webm', 'mp4'].includes(p.files.meta.ext);
}

function thumbUrl(p) {
  const f = p.files;
  if (store.settings.thumbs === 'sample' && (f.meta.has_sample || isVideo(p))) return f.sample.webp || f.sample.jpg;
  return f.preview.webp || f.preview.jpg;
}

export class Feed {
  // userQuery is what the user sees and extends ("add tag" from the viewer);
  // the tags sent to e621 also carry the order and rating settings.
  constructor(userQuery, onOpen, { raw = false, order = store.settings.searchOrder, urgent = false } = {}) {
    this.urgent = urgent;
    this.userQuery = userQuery;
    this.order = order;
    this.tags = raw ? userQuery : finalTags(userQuery, order);
    this.onOpen = onOpen;
    this.posts = [];
    this.ids = new Set();
    this.page = 0;
    this.done = false;
    this.hidden = 0;
    this.loading = null;
    this.filter = blacklistFilter();
    this.grid = h('div', { class: 'grid', onclick: (e) => this.click(e) });
    this.status = h('div', { class: 'feed-status' });
    this.el = h('div', { class: 'feed' }, this.grid, this.status);
    this.observer = null;
  }

  // Watches the screen's own scroll area, so call it once the feed is in the page.
  observe() {
    const root = this.el.closest('.scroll');
    if (!root || this.observer) return;
    this.observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) this.more();
    }, { root, rootMargin: '0px 0px 1800px 0px' });
    this.observer.observe(this.status);
  }

  click(e) {
    const cell = e.target.closest('.cell');
    if (cell) this.onOpen(this, Number(cell.dataset.i));
  }

  nearEnd() {
    const root = this.el.closest('.scroll');
    if (!root || this.el.offsetParent === null) return false;
    return this.status.getBoundingClientRect().top < root.getBoundingClientRect().bottom + 1800;
  }

  // Loads the first page before the feed is shown, so a refresh can swap it in at once.
  async preload() {
    await this.load();
    return this;
  }

  more() {
    this.observe();
    if (this.loading || this.done) return this.loading || Promise.resolve();
    this.loading = this.load().finally(() => {
      this.loading = null;
      if (!this.done && !this.error && this.nearEnd()) this.more();
    });
    return this.loading;
  }

  async load() {
    this.error = null;
    this.renderStatus(true);
    try {
      const list = await e621.posts(this.tags, this.page + 1, LIMIT, { urgent: this.urgent });
      this.page += 1;
      if (list.length < LIMIT || this.page >= 750) this.done = true;
      for (const p of list) {
        if (this.ids.has(p.id)) continue;
        prepPost(p);
        if (!this.filter(p)) { this.hidden += 1; continue; }
        this.ids.add(p.id);
        this.posts.push(p);
        this.grid.append(this.cell(p, this.posts.length - 1));
      }
    } catch (e) {
      this.error = e;
    }
    this.renderStatus(false);
  }

  cell(p, i) {
    const ext = p.files.meta.ext;
    const badge = isVideo(p) ? icon('play', 'badge') : ext === 'gif' ? h('span', { class: 'badge txt' }, 'GIF') : null;
    const w = p.files.original.width;
    const ht = p.files.original.height;
    return h('button', { class: 'cell', 'data-i': i },
      h('img', { src: thumbUrl(p), loading: 'lazy', decoding: 'async', alt: '', style: w && ht ? { objectPosition: ht / w > 2.2 ? 'top' : 'center' } : null }),
      badge,
      h('span', { class: 'meta' },
        h('span', null, icon('up', 'sm'), num(p.stats.score.total)),
        h('span', null, icon('heart', 'sm'), num(p.stats.fav_count))));
  }

  renderStatus(loading) {
    this.status.innerHTML = '';
    if (loading) {
      this.status.append(h('div', { class: 'spinner' }));
    } else if (this.error) {
      this.status.append(h('p', { class: 'err' }, String(this.error.message || this.error)),
        h('button', { class: 'btn', onclick: () => this.more() }, icon('refresh'), 'Retry'));
    } else if (this.done) {
      const n = this.posts.length;
      this.status.append(h('p', { class: 'muted' },
        n === 0 ? 'No posts' : `${n} posts`,
        this.hidden ? ` · ${this.hidden} blacklisted` : '',
        store.settings.blacklistOff ? ' · blacklist off' : ''));
    }
  }

  destroy() {
    this.observer?.disconnect();
  }
}
