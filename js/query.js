import { store } from './state.js';

export const ORDERS = [
  ['score', 'Score'],
  ['favcount', 'Favorites'],
  ['hot', 'Hot'],
  ['comment_count', 'Comments'],
  ['id_desc', 'Newest'],
  ['id_asc', 'Oldest'],
  ['random', 'Random'],
];

export const orderLabel = (o) => (ORDERS.find(([k]) => k === o) || [o, o])[1];

const KEEPS_ORDER = /^-?(order|pool|fav|set|randseed):/i;

export const hasOrder = (q) => q.trim().split(/\s+/).some((t) => KEEPS_ORDER.test(t));

// Searches carry their order as a tag, so recent and saved searches keep it.
export function bakeOrder(q, order = store.settings.searchOrder) {
  q = q.trim().split(/\s+/).filter(Boolean).join(' ');
  return hasOrder(q) ? q : `${q} order:${order}`.trim();
}

export function orderOf(q) {
  const m = q.match(/(?:^|\s)order:(\S+)/i);
  return m ? m[1].toLowerCase() : null;
}

// The tags of a query without its order tag (the order is shown separately).
export function stripOrder(q) {
  return q.trim().split(/\s+/).filter((t) => t && !/^order:/i.test(t)).join(' ');
}

export function withOrder(q, order) {
  const rest = q.trim().split(/\s+/).filter((t) => t && !/^order:/i.test(t)).join(' ');
  return `${rest} order:${order}`.trim();
}

// The tags actually sent to e621 for a user query: adds an order if missing and the rating filter.
export function finalTags(userQuery, order = store.settings.searchOrder) {
  const toks = userQuery.trim().split(/\s+/).filter(Boolean);
  if (!toks.some((t) => KEEPS_ORDER.test(t))) toks.push(`order:${order}`);
  if (!toks.some((t) => /^-?rating:/i.test(t))) {
    const shown = ratingsShown();
    for (const r of RATINGS) if (!shown[r]) toks.push(`-rating:${r}`);
  }
  return toks.join(' ');
}

export function todayET() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export const PERIODS = { day: 1, week: 7, month: 30 };

// Range "none" shows all posts in one view, without a date filter.
export const allPosts = (period) => period === 'none';

export function dateTag(end, period) {
  if (allPosts(period)) return '';
  const days = PERIODS[period] || 1;
  return days === 1 ? `date:${end}` : `date:${addDays(end, 1 - days)}..${end}`;
}

export function dateLabel(end, period) {
  if (allPosts(period)) return 'All posts';
  const fmt = (iso, opts) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', ...opts });
  const days = PERIODS[period] || 1;
  const today = todayET();
  if (days === 1) {
    if (end === today) return 'Today';
    if (end === addDays(today, -1)) return 'Yesterday';
    return fmt(end, { weekday: 'short', day: 'numeric', month: 'short', year: end.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric' });
  }
  const start = addDays(end, 1 - days);
  return `${fmt(start, { day: 'numeric', month: 'short' })} – ${fmt(end, { day: 'numeric', month: 'short' })}`;
}

export const RATINGS = ['s', 'q', 'e'];
const RATING_LINE = /^rating:([sqe])[a-z]*$/i;

// Ratings hidden by a blacklist line that is just rating:x (as e621 users hide a rating).
function hiddenRatings(text = store.settings.blacklist) {
  const hidden = new Set();
  for (const line of (text || '').split('\n')) {
    const m = line.trim().match(RATING_LINE);
    if (m) hidden.add(m[1].toLowerCase());
  }
  return hidden;
}

// Which ratings are shown: those not blacklisted, and only safe ones in safe mode.
export function ratingsShown() {
  const hidden = hiddenRatings();
  const shown = Object.fromEntries(RATINGS.map((r) => [r, !hidden.has(r)]));
  if (store.settings.safeMode) shown.q = shown.e = false;
  return shown;
}

// The blacklist with a rating hidden (a rating:x line added) or shown (its lines removed).
export function withRatingHidden(text, r, hide) {
  const lines = (text || '').split('\n').filter((l) => (l.trim().match(RATING_LINE)?.[1] || '').toLowerCase() !== r);
  if (hide) lines.push(`rating:${r}`);
  return lines.map((l) => l.trimEnd()).filter((l, i, all) => l || i < all.length - 1).join('\n').trim();
}

// Blacklisted user names (lines that are just user:name), for hiding their comments.
export function blacklistedUsers() {
  return new Set(blacklistLines().filter((l) => l.length === 1 && l[0].startsWith('user:')).map((l) => l[0].slice(5)));
}

function blacklistLines() {
  return store.settings.blacklist
    .split('\n')
    .map((l) => l.trim().toLowerCase())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(/\s+/));
}

function tokenMatches(post, tok) {
  if (tok.startsWith('rating:')) return post.rating === tok[7];
  if (tok.startsWith('id:')) return String(post.id) === tok.slice(3);
  if (tok.startsWith('type:')) return post.files.meta.ext === tok.slice(5);
  if (tok.startsWith('user:')) return (post.uploader_name || '').toLowerCase() === tok.slice(5);
  const score = tok.match(/^score:([<>]=?)(-?\d+)$/);
  if (score) {
    const s = post.stats.score.total;
    const n = Number(score[2]);
    return { '<': s < n, '<=': s <= n, '>': s > n, '>=': s >= n }[score[1]];
  }
  return post._tagset.has(tok);
}

// e621 blacklist semantics: a line hides a post when all its plain tags match,
// none of its -tags match, and at least one of its ~tags matches (if it has any).
export function blacklistFilter() {
  const lines = blacklistLines().filter((l) => !store.settings.blacklistOff || (l.length === 1 && RATING_LINE.test(l[0])));
  const safeOnly = store.settings.safeMode;
  return (post) => !(safeOnly && post.rating !== 's') && !lines.some((line) => {
    const any = line.filter((t) => t.startsWith('~')).map((t) => t.slice(1));
    return line.every((t) => {
      if (t.startsWith('~')) return true;
      if (t.startsWith('-')) return !tokenMatches(post, t.slice(1));
      return tokenMatches(post, t);
    }) && (any.length === 0 || any.some((t) => tokenMatches(post, t)));
  });
}
