// When logged in, the filters are the e621 account's: blacklist, safe mode and "blacklist users".
// They are loaded from e621 when the app starts, comes back to the foreground or opens
// Settings, and edits are saved straight to the account. The settings keep the last copy so
// posts are filtered before e621 answers. Logged out, the filters only live in the app.
// The rating filter is part of the blacklist (rating:q, rating:e lines), as on e621.
import { toast } from './util.js';
import { store, setSetting, onSettings } from './state.js';
import * as e621 from './e621.js';

export const FILTER_KEYS = ['blacklist', 'safeMode', 'blacklistUsers'];

const norm = (text) => [...new Set((text || '').split('\n').map((l) => l.trim()).filter(Boolean))].join('\n');

let applying = false;
let timer = null;
let saving = null;
let changes = {};

function apply(remote) {
  applying = true;
  for (const key of FILTER_KEYS) {
    const value = key === 'blacklist' ? norm(remote.blacklist) : remote[key];
    const now = key === 'blacklist' ? norm(store.settings.blacklist) : store.settings[key];
    if (now !== value) setSetting(key, value);
  }
  applying = false;
}

export async function loadFilters() {
  if (!store.user || timer || saving) return;
  try {
    const remote = await e621.filters();
    if (!timer && !saving) apply(remote);
  } catch (e) {
    toast(`Could not load filters from e621: ${e.message}`);
  }
}

async function saveFilters() {
  timer = null;
  if (!store.user) return;
  const send = changes;
  changes = {};
  saving = e621.setFilters(send);
  try {
    await saving;
  } catch (e) {
    toast(`Filters not saved to e621: ${e.message}`);
  } finally {
    saving = null;
  }
}

onSettings((key) => {
  if (FILTER_KEYS.includes(key) && !applying && store.user) {
    changes[key] = key === 'blacklist' ? norm(store.settings.blacklist) : store.settings[key];
    clearTimeout(timer);
    timer = setTimeout(saveFilters, key === 'blacklist' ? 1500 : 300);
  } else if (key === 'user') {
    loadFilters();
  }
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) loadFilters(); });
