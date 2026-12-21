import { toast } from './util.js';
import { bakeOrder } from './query.js';
import * as e621 from './e621.js';

const STATE_KEY = 'e621-state';

export const DEFAULTS = {
  dailyOrder: 'hot',
  searchOrder: 'id_desc',
  period: 'none',
  blacklist: '',
  thumbs: 'sample',
  full: 'sample',
  video: '720p',
  autoplay: true,
  blacklistOff: false,
};

export const store = { settings: structuredClone(DEFAULTS), saved: [], recent: [], user: null };

const listeners = new Set();
export const onSettings = (fn) => listeners.add(fn);

function readState() {
  try { return JSON.parse(localStorage.getItem(STATE_KEY)) || {}; } catch { return {}; }
}

export async function loadState(s = readState()) {
  const settings = s.settings || {};
  store.settings = { ...structuredClone(DEFAULTS), ...settings };
  // Ratings used to be a setting of their own; they are rating:x lines of the blacklist now.
  if (settings.ratings) {
    const hide = ['s', 'q', 'e'].filter((r) => settings.ratings[r] === false).map((r) => `rating:${r}`);
    if (hide.length) store.settings.blacklist = [store.settings.blacklist, ...hide].filter(Boolean).join('\n');
    delete store.settings.ratings;
    save();
  }
  delete store.settings.order;
  delete store.settings.blacklistSynced;
  delete store.settings.safeMode;
  delete store.settings.blacklistUsers;
  store.settings.blacklistOff = false;
  if ((settings.v || 0) < 2) {
    store.settings.period = DEFAULTS.period;
    store.settings.dailyOrder = DEFAULTS.dailyOrder;
  }
  store.settings.v = 2;
  const baked = (list) => [...new Set((Array.isArray(list) ? list : []).map((q) => bakeOrder(q)))];
  store.saved = baked(s.saved);
  store.recent = baked(s.recent);
  store.user = e621.user();
}

let saveTimer;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STATE_KEY, exportState());
    } catch {
      toast('Could not save');
    }
  }, 300);
}

export function exportState() {
  const { blacklistOff, ...settings } = store.settings;
  const { saved, recent } = store;
  return JSON.stringify({ settings, saved, recent });
}

export async function importState(text) {
  const s = JSON.parse(text);
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('not a settings file');
  await loadState(s);
  localStorage.setItem(STATE_KEY, exportState());
}

// Logging in or out changes what the app shows (Favorites tab, vote and favorite buttons).
export function setUser(name) {
  store.user = name || null;
  listeners.forEach((fn) => fn('user'));
}

export function setSetting(key, value) {
  store.settings[key] = value;
  save();
  listeners.forEach((fn) => fn(key));
}

export const normalize = (q) => q.trim().split(/\s+/).filter(Boolean).join(' ');

export function addRecent(q) {
  q = normalize(q);
  if (!q) return;
  store.recent = [q, ...store.recent.filter((r) => r !== q)].slice(0, 40);
  save();
}

// The same search with its tags in any order (e621 sorts the tags of the searches it saves).
export const searchKey = (q) => normalize(q).toLowerCase().split(' ').sort().join(' ');

const savedAs = (q) => store.saved.find((s) => searchKey(s) === searchKey(q));

export const isSaved = (q) => savedAs(q) !== undefined;

export function toggleSaved(q) {
  q = normalize(q);
  if (!q) return false;
  const old = savedAs(q);
  if (old !== undefined) store.saved = store.saved.filter((s) => s !== old);
  else store.saved = [q, ...store.saved];
  save();
  listeners.forEach((fn) => fn('saved', { q: old ?? q, on: old === undefined }));
  return old === undefined;
}

// Replaces the saved searches with another list (the account's), keeping the screens in step.
export function setSaved(list) {
  store.saved = list;
  save();
  listeners.forEach((fn) => fn('saved', null));
}

export function removeRecent(q) {
  store.recent = store.recent.filter((r) => r !== q);
  save();
}

export function clearRecent() {
  store.recent = [];
  save();
}
