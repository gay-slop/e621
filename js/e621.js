const BASE = 'https://e621.net';
const STATIC = 'https://static1.e621.net/data';
const MIN_GAP = 500;
const AUTH_KEY = 'e621-auth';

let auth = null;
try { auth = JSON.parse(localStorage.getItem(AUTH_KEY)) || null; } catch { auth = null; }

// Requests to e621 leave at least MIN_GAP apart. Urgent ones (autocomplete) go ahead of the
// rest, and a request whose stale() is true by its turn is dropped without using a slot.
const waiting = [];
let last = 0;
let pumping = false;

export class Stale extends Error {}

function turn({ urgent = false, stale = null } = {}) {
  return new Promise((resolve, reject) => {
    const item = { urgent, stale, resolve, reject };
    const at = urgent ? waiting.findIndex((w) => !w.urgent) : -1;
    if (at < 0) waiting.push(item);
    else waiting.splice(at, 0, item);
    pump();
  });
}

async function pump() {
  if (pumping) return;
  pumping = true;
  while (waiting.length) {
    const wait = last + MIN_GAP - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const item = waiting.shift();
    if (item.stale?.()) { item.reject(new Stale('superseded')); continue; }
    last = Date.now();
    item.resolve();
  }
  pumping = false;
}

async function send(method, path, { query = {}, form = null, as = auth, urgent = false, stale = null, retry = method === 'GET' } = {}) {
  await turn({ urgent, stale });
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const headers = {};
  if (as) headers.Authorization = `Basic ${btoa(unescape(encodeURIComponent(`${as.user}:${as.key}`)))}`;
  let body;
  if (form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(form).toString();
  }
  let r;
  try {
    r = await fetch(url, { method, headers, body, credentials: 'omit' });
  } catch (e) {
    // A refused request (e.g. rate limited) reaches the page as a network error: try once more.
    if (retry) {
      await new Promise((res) => setTimeout(res, 1000));
      return send(method, path, { query, form, as, urgent, stale, retry: false });
    }
    throw new Error(`e621 not reachable: ${e.message}`);
  }
  const text = await r.text();
  if (!r.ok) {
    let msg;
    try { const v = JSON.parse(text); msg = v.message || v.reason; } catch { /* not JSON */ }
    const err = new Error(`e621 ${r.status}: ${msg || text.slice(0, 200)}`);
    err.status = r.status;
    throw err;
  }
  return text.trim() ? JSON.parse(text) : null;
}

const get = (path, query) => send('GET', path, { query });

function fixFiles(post) {
  const files = post?.files;
  if (!files) return post;
  const md5 = files.meta?.md5 || '';
  const ext = files.meta?.ext || '';
  if (md5.length < 4) return post;
  const dir = `${md5.slice(0, 2)}/${md5.slice(2, 4)}`;
  const hasSample = !!files.meta?.has_sample;
  const original = `${STATIC}/${dir}/${md5}.${ext}`;
  files.original ||= {};
  files.original.url ??= original;
  files.preview ||= {};
  files.sample ||= {};
  for (const kind of ['jpg', 'webp']) {
    files.preview[kind] ??= `${STATIC}/preview/${dir}/${md5}.${kind}`;
    files.sample[kind] ??= hasSample || ['webm', 'mp4', 'swf'].includes(ext)
      ? `${STATIC}/sample/${dir}/${md5}.${kind}`
      : original;
  }
  const video = files.video;
  if (video && typeof video === 'object' && video.original && typeof video.original === 'object') {
    video.original.url ??= original;
  }
  return post;
}

export const user = () => auth?.user || null;

export async function login(name, key) {
  name = (name || '').trim();
  key = (key || '').trim();
  if (!name || !key) throw new Error('enter your username and API key');
  const as = { user: name, key };
  try {
    await send('GET', '/favorites.json', { query: { limit: 1 }, as });
  } catch (e) {
    if (e.status === 401 || e.status === 403) throw new Error('e621 did not accept this username and API key');
    throw e;
  }
  let canonical = name;
  try {
    const users = await send('GET', '/users.json', { query: { 'search[name_matches]': name }, as });
    canonical = users?.[0]?.name || name;
  } catch { /* keep the typed name */ }
  auth = { user: canonical, key };
  localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
  return canonical;
}

export function logout() {
  auth = null;
  localStorage.removeItem(AUTH_KEY);
}

export async function posts(tags, page = 1, limit = 60) {
  const list = await get('/posts.json', {
    tags,
    page: Math.min(Math.max(page, 1), 750),
    limit: Math.min(Math.max(limit, 1), 320),
    mode: 'extended',
  });
  return Array.isArray(list) ? list.map(fixFiles) : list;
}

export async function comments(postId, page = 1) {
  const list = await get('/comments.json', {
    group_by: 'comment',
    'search[post_id]': postId,
    'search[order]': 'id_asc',
    limit: 50,
    page,
  });
  return Array.isArray(list) ? list : [];
}

export async function pools(ids) {
  ids = ids.map(String).filter((id) => /^\d+$/.test(id));
  if (!ids.length) return [];
  return get('/pools.json', { 'search[id]': ids.join(',') });
}

const tagCache = new Map();

export async function autocomplete(q, { stale = null } = {}) {
  q = (q || '').trim().toLowerCase();
  if (!q) return [];
  if (tagCache.has(q)) return tagCache.get(q);
  // Sent without the login: e621 answers the browser's permission check (preflight) that a
  // logged-in request needs with 404 on /tags/autocomplete.json, and suggestions are the same anyway.
  const opts = { urgent: true, stale, as: null };
  const raw = [...q].length >= 3 && !q.includes('*')
    ? await send('GET', '/tags/autocomplete.json', { ...opts, query: { 'search[name_matches]': q, expiry: 7 } })
    : await send('GET', '/tags.json', {
      ...opts,
      query: {
        'search[name_matches]': q.includes('*') ? q : `${q}*`,
        'search[order]': 'count',
        'search[hide_empty]': 'true',
        limit: 12,
      },
    });
  const tags = (Array.isArray(raw) ? raw : []).map((t) => ({
    name: t.name, count: t.post_count, category: t.category, alias: t.antecedent_name ?? null,
  }));
  if (tagCache.size > 5000) tagCache.clear();
  tagCache.set(q, tags);
  return tags;
}

function ensureLogin() {
  if (!auth) throw new Error('not logged in: log in under Settings → Account');
}

export async function favorite(id, on) {
  ensureLogin();
  if (on) await send('POST', '/favorites.json', { form: { post_id: id } });
  else await send('DELETE', `/favorites/${id}.json`);
}

export async function vote(id, score) {
  ensureLogin();
  if (score !== 1 && score !== -1) throw new Error('score must be 1 or -1');
  return send('POST', `/posts/${id}/votes.json`, { form: { score, no_unvote: 'false' } });
}

async function userId() {
  ensureLogin();
  const users = await get('/users.json', { 'search[name_matches]': auth.user });
  const id = users?.[0]?.id;
  if (!id) throw new Error('account not found on e621');
  return id;
}

export async function filters() {
  const me = await get(`/users/${await userId()}.json`);
  return {
    blacklist: me?.blacklisted_tags || '',
    safeMode: !!me?.enable_safe_mode,
    blacklistUsers: !!me?.blacklist_users,
  };
}

const FILTER_FIELDS = { blacklist: 'blacklisted_tags', safeMode: 'enable_safe_mode', blacklistUsers: 'blacklist_users' };

export async function setFilters(changes) {
  const form = {};
  for (const [k, v] of Object.entries(changes)) {
    if (FILTER_FIELDS[k]) form[`user[${FILTER_FIELDS[k]}]`] = typeof v === 'boolean' ? String(v) : v;
  }
  if (!Object.keys(form).length) return;
  await send('PATCH', `/users/${await userId()}.json`, { form });
}

export async function savedSearches() {
  ensureLogin();
  const list = await get('/saved_searches.json');
  return (Array.isArray(list) ? list : []).filter((s) => !s.is_subscription && s.query);
}

export async function saveSearch(query) {
  ensureLogin();
  return send('POST', '/saved_searches.json', { form: { 'saved_search[query]': query } });
}

export async function deleteSavedSearch(id) {
  ensureLogin();
  await send('DELETE', `/saved_searches/${id}.json`);
}
