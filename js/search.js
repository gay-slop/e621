import { h, icon, num, pretty, screenParts } from './util.js';
import * as e621 from './e621.js';
import { store, isSaved, toggleSaved, removeRecent, clearRecent, normalize } from './state.js';
import { ORDERS, orderOf, stripOrder, withOrder, orderLabel } from './query.js';

export function orderSelect(value, onchange) {
  const options = ORDERS.some(([k]) => k === value) ? ORDERS : [...ORDERS, [value, value]];
  const sel = h('select', { class: 'order-select', title: 'Order', onchange: (e) => onchange(e.target.value) },
    options.map(([k, label]) => h('option', { value: k, selected: value === k }, label)));
  return h('label', { class: 'order' }, icon('sort', 'sm'), sel);
}

// A search shown as pills: one per tag, then its order last.
export function queryPills(q) {
  const tags = stripOrder(q).split(' ').filter(Boolean);
  const order = orderOf(q);
  return h('span', { class: 'pills' },
    tags.map((t) => h('span', { class: `tag${t.startsWith('-') ? ' neg' : ''}` }, pretty(t))),
    order ? h('span', { class: 'tag order-pill' }, icon('sort', 'sm'), orderLabel(order)) : null);
}

const CAT = ['general', 'artist', 'contributor', 'copyright', 'character', 'species', 'invalid', 'meta', 'lore'];

// The order is never typed: it has its own dropdown (see orderSelect).
const META = {
  rating: ['s', 'q', 'e'],
  type: ['jpg', 'png', 'gif', 'webm', 'mp4', 'swf'],
  status: ['active', 'pending', 'flagged', 'deleted', 'any'],
  date: ['today', 'yesterday', 'week', 'month', 'year'],
  ischild: ['true', 'false'],
  isparent: ['true', 'false'],
  inpool: ['true', 'false'],
  score: ['>100', '>500', '>1000'],
  favcount: ['>100', '>500', '>1000'],
  user: [], fav: [], pool: [], id: [], width: [], height: [], ratio: [], md5: [], source: [],
  description: [], tagcount: [], comment_count: [], parent: [], duration: [], filesize: [],
  set: [], approver: [], commenter: [], upvote: [], downvote: [], voted: [], mpixels: [],
};

export class SearchScreen {
  constructor(onSearch, onBack) {
    this.onSearch = onSearch;
    this.input = h('input', {
      type: 'search', placeholder: 'Tags', autocapitalize: 'off', autocomplete: 'off',
      autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search',
    });
    this.star = h('button', { type: 'button', class: 'ibtn', title: 'Save search', onclick: () => this.toggleStar() }, icon('star'));
    this.clear = h('button', { type: 'button', class: 'ibtn', title: 'Clear', onclick: () => { this.input.value = ''; this.input.focus(); this.changed(); } }, icon('x'));
    this.ac = h('div', { class: 'ac', hidden: true, 'data-no-back': true });
    this.lists = h('div', { class: 'lists' });
    const form = h('form', { class: 'searchbar', onsubmit: (e) => { e.preventDefault(); this.submit(); } },
      icon('search', 'lead'), this.input, this.clear, this.star);
    this.el = h('section', { class: 'screen search-screen', hidden: true });
    const backBtn = h('button', { type: 'button', class: 'ibtn', title: 'Back', onclick: () => { this.input.blur(); onBack(); } }, icon('left'));
    this.order = store.settings.searchOrder;
    this.orderBox = h('span', { class: 'order-box' });
    this.renderOrder();
    screenParts(this.el, h('header', { class: 'top bar' }, backBtn, form, this.orderBox), this.lists);
    this.el.append(this.ac);
    this.input.addEventListener('input', () => this.changed());
    this.input.addEventListener('click', () => this.changed());
    this.input.addEventListener('keydown', (e) => this.key(e));
    this.input.addEventListener('blur', () => setTimeout(() => { this.ac.hidden = true; }, 150));
    this.seq = 0;
    this.timer = null;
    this.active = -1;
  }

  renderOrder() {
    this.orderBox.replaceChildren(orderSelect(this.order, (o) => { this.order = o; this.updateStar(); }));
  }

  // The search the field and the dropdown describe together.
  query() {
    const text = normalize(this.input.value);
    return withOrder(stripOrder(text), orderOf(text) || this.order);
  }

  show(prefill, { focus = true } = {}) {
    if (prefill !== undefined) {
      const tags = stripOrder(prefill || '');
      this.input.value = tags ? `${tags} ` : '';
      this.order = orderOf(prefill || '') || store.settings.searchOrder;
      this.renderOrder();
    }
    this.ac.hidden = true;
    this.renderLists();
    this.updateStar();
    // Focused right away: iOS only opens the keyboard for a focus made during the tap itself.
    if (focus) {
      this.input.focus();
      const n = this.input.value.length;
      this.input.setSelectionRange(n, n);
    }
  }

  submit() {
    const q = this.query();
    this.order = orderOf(q);
    this.input.value = stripOrder(q);
    this.renderOrder();
    this.ac.hidden = true;
    this.input.blur();
    this.onSearch(q);
  }

  toggleStar() {
    if (!normalize(this.input.value)) return;
    toggleSaved(this.query());
    this.updateStar();
    this.renderLists();
  }

  updateStar() {
    const q = normalize(this.input.value);
    this.star.classList.toggle('on', !!q && isSaved(this.query()));
    this.star.hidden = !q;
    this.clear.hidden = !this.input.value;
  }

  token() {
    const v = this.input.value;
    const pos = this.input.selectionStart ?? v.length;
    const s = v.lastIndexOf(' ', pos - 1) + 1;
    let e = v.indexOf(' ', pos);
    if (e < 0) e = v.length;
    return { s, e, tok: v.slice(s, e) };
  }

  changed() {
    this.updateStar();
    clearTimeout(this.timer);
    const { tok } = this.token();
    const prefix = tok.match(/^[-~]*/)[0];
    const body = tok.slice(prefix.length).toLowerCase();
    if (!body) { this.ac.hidden = true; return; }
    const colon = body.indexOf(':');
    if (colon > 0 && META[body.slice(0, colon)]) {
      const meta = body.slice(0, colon);
      const val = body.slice(colon + 1);
      const values = META[meta].filter((x) => x.startsWith(val) && x !== val);
      this.renderAc(values.map((x) => ({ name: `${meta}:${x}`, meta: true })), prefix);
      return;
    }
    const metas = Object.keys(META).filter((m) => m.startsWith(body)).slice(0, 3)
      .map((m) => ({ name: `${m}:`, meta: true, open: true }));
    this.renderAc(metas, prefix);
    const seq = ++this.seq;
    this.timer = setTimeout(async () => {
      try {
        const tags = await e621.autocomplete(body, { stale: () => seq !== this.seq });
        if (seq !== this.seq) return;
        const direct = (t) => (t.name.startsWith(body.replace(/\*.*/, '')) ? 0 : 1);
        tags.sort((a, b) => direct(a) - direct(b));
        this.renderAc([...metas, ...tags], prefix);
      } catch { /* keep what is shown */ }
    }, 160);
  }

  renderAc(items, prefix) {
    this.ac.innerHTML = '';
    this.active = -1;
    if (!items.length) { this.ac.hidden = true; return; }
    for (const it of items) {
      const cat = it.meta ? 'meta-tag' : `c-${CAT[it.category] || 'general'}`;
      const row = h('button', { type: 'button', class: 'ac-row' },
        h('span', { class: `ac-name ${cat}` }, prefix, it.alias ? h('s', { class: 'alias' }, pretty(it.alias)) : null,
          it.alias ? ' → ' : null, it.meta ? it.name : pretty(it.name)),
        it.count != null ? h('span', { class: 'ac-count' }, num(it.count)) : null);
      row.addEventListener('pointerdown', (e) => e.preventDefault());
      row.addEventListener('click', () => this.pick(prefix + it.name, it.open));
      this.ac.append(row);
    }
    this.ac.hidden = false;
  }

  pick(text, open) {
    const { s, e } = this.token();
    const v = this.input.value;
    const after = v.slice(e).replace(/^ /, '');
    const insert = open ? text : `${text} `;
    this.input.value = v.slice(0, s) + insert + after;
    const pos = s + insert.length;
    this.input.focus();
    this.input.setSelectionRange(pos, pos);
    if (open) this.changed();
    else { this.ac.hidden = true; this.updateStar(); }
  }

  key(e) {
    const rows = [...this.ac.children];
    if (this.ac.hidden || !rows.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.active = (this.active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      rows.forEach((r, i) => r.classList.toggle('active', i === this.active));
    } else if ((e.key === 'Tab' || e.key === 'Enter') && this.active >= 0) {
      e.preventDefault();
      rows[this.active].click();
    }
  }

  renderLists() {
    this.lists.innerHTML = '';
    const row = (q, saved) => h('div', { class: 'qrow' },
      h('button', { class: 'qtext', onclick: () => this.onSearch(q) }, icon(saved ? 'star' : 'clock', 'sm'), queryPills(q)),
      saved
        ? h('button', { class: 'ibtn sm', title: 'Remove', onclick: () => { toggleSaved(q); this.renderLists(); this.updateStar(); } }, icon('trash'))
        : [
          h('button', { class: `ibtn sm${isSaved(q) ? ' on' : ''}`, title: 'Save', onclick: () => { toggleSaved(q); this.renderLists(); this.updateStar(); } }, icon('star')),
          h('button', { class: 'ibtn sm', title: 'Remove', onclick: () => { removeRecent(q); this.renderLists(); } }, icon('x')),
        ]);
    if (store.saved.length) {
      this.lists.append(h('h2', null, 'Saved'), h('div', { class: 'ui-list plain' }, ...store.saved.map((q) => row(q, true))));
    }
    const recent = store.recent.filter((q) => !isSaved(q));
    if (recent.length) {
      this.lists.append(h('h2', null, 'Recent',
        h('button', { class: 'link', onclick: () => { clearRecent(); this.renderLists(); } }, 'Clear')),
      h('div', { class: 'ui-list plain' }, ...recent.map((q) => row(q, false))));
    }
    if (!store.saved.length && !recent.length) {
      this.lists.append(h('p', { class: 'muted hint' }, 'Saved and recent searches appear here.'));
    }
  }
}
