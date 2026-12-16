// When logged in, the blacklist is the e621 account's: it is loaded from e621 when the app
// starts, comes back to the foreground or opens Settings, and edits are saved straight to the
// account. settings.blacklist keeps the last copy so posts are filtered before e621 answers.
// Logged out, the blacklist only lives in the app.
import { toast } from './util.js';
import { store, setSetting, onSettings } from './state.js';
import * as e621 from './e621.js';

const norm = (text) => [...new Set((text || '').split('\n').map((l) => l.trim()).filter(Boolean))].join('\n');

let applying = false;
let timer = null;
let saving = null;

function apply(value) {
  if (norm(store.settings.blacklist) === value) return;
  applying = true;
  setSetting('blacklist', value);
  applying = false;
}

export async function loadBlacklist() {
  if (!store.user || timer || saving) return;
  try {
    const remote = norm(await e621.blacklist());
    if (!timer && !saving) apply(remote);
  } catch (e) {
    toast(`Could not load the e621 blacklist: ${e.message}`);
  }
}

async function saveBlacklist() {
  timer = null;
  if (!store.user) return;
  const value = norm(store.settings.blacklist);
  saving = e621.setBlacklist(value);
  try {
    await saving;
  } catch (e) {
    toast(`Blacklist not saved to e621: ${e.message}`);
  } finally {
    saving = null;
  }
}

onSettings((key) => {
  if (key === 'blacklist' && !applying && store.user) {
    clearTimeout(timer);
    timer = setTimeout(saveBlacklist, 1500);
  } else if (key === 'user') {
    loadBlacklist();
  }
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) loadBlacklist(); });
