// When logged in, the starred searches are the e621 account's saved searches: loaded when the
// app starts or comes back to the foreground, and starring or unstarring saves to the account
// right away. The first time an account is used, stars made before logging in are added to it.
// Logged out, they only live in the app.
import { toast } from './util.js';
import { store, save, setSaved, searchKey, onSettings } from './state.js';
import * as e621 from './e621.js';

const ids = new Map();
let pending = 0;
let loading = null;

export function loadSaved() {
  loading ||= load().finally(() => { loading = null; });
  return loading;
}

async function load() {
  if (!store.user || pending) return;
  const user = store.user;
  try {
    let list = await e621.savedSearches();
    if (store.settings.savedUploadedFor !== user) {
      const have = new Set(list.map((s) => searchKey(s.query)));
      const missing = store.saved.filter((q) => !have.has(searchKey(q))).reverse();
      for (const q of missing) {
        try { await e621.saveSearch(q); } catch (e) { toast(`Could not save "${q}" to e621: ${e.message}`); }
      }
      if (missing.length) list = await e621.savedSearches();
      store.settings.savedUploadedFor = user;
      save();
    }
    if (pending || store.user !== user) return;
    list.sort((a, b) => b.id - a.id);
    ids.clear();
    for (const s of list) ids.set(searchKey(s.query), s.id);
    setSaved(list.map((s) => s.query));
  } catch (e) {
    toast(`Could not load saved searches from e621: ${e.message}`);
  }
}

async function change({ q, on }) {
  pending += 1;
  try {
    if (on) {
      const s = await e621.saveSearch(q);
      if (s?.id) ids.set(searchKey(q), s.id);
    } else {
      let id = ids.get(searchKey(q));
      if (!id) {
        const found = (await e621.savedSearches()).find((s) => searchKey(s.query) === searchKey(q));
        id = found?.id;
      }
      if (id) await e621.deleteSavedSearch(id);
      ids.delete(searchKey(q));
    }
  } catch (e) {
    toast(`${on ? 'Search not saved' : 'Search not removed'} on e621: ${e.message}`);
    pending -= 1;
    loadSaved();
    return;
  }
  pending -= 1;
}

onSettings((key, detail) => {
  if (key === 'saved' && detail && store.user) change(detail);
  else if (key === 'user') loadSaved();
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) loadSaved(); });
