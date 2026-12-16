// Two-way sync of the blacklist with the logged-in e621 account. The last version both sides
// agreed on (settings.blacklistSynced) tells which side changed since: only e621 → take it;
// only the app → send it; both (or no agreed version yet, as right after logging in) → merge
// them (see merge) and save that on both sides. Runs on start, on login, when the app comes
// back to the foreground, when Settings opens, and shortly after the blacklist is edited.
import { toast } from './util.js';
import * as e621 from './e621.js';
import { store, setSetting, save, onSettings } from './state.js';

const norm = (text) => [...new Set((text || '').split('\n').map((l) => l.trim()).filter(Boolean))].join('\n');
// Merge of both sides' rules against the last agreed version: a rule removed on either side
// stays removed, a rule added on either side is kept. Without an agreed version, all rules.
function merge(remote, local, base) {
  const lines = (t) => norm(t).split('\n').filter(Boolean);
  const all = [...new Set([...lines(remote), ...lines(local)])];
  if (base === undefined) return all.join('\n');
  const was = new Set(lines(base));
  const r = new Set(lines(remote));
  const l = new Set(lines(local));
  return all.filter((x) => !was.has(x) || (r.has(x) && l.has(x))).join('\n');
}

let busy = false;
let again = false;
let applying = false;
let timer = null;

function applyLocal(value) {
  if (norm(store.settings.blacklist) === value) return;
  applying = true;
  setSetting('blacklist', value);
  applying = false;
}

async function push(value) {
  await e621.setBlacklist(value);
}

export async function syncBlacklist() {
  if (!store.user) return;
  if (busy) { again = true; return; }
  busy = true;
  try {
    const remote = norm(await e621.blacklist());
    const local = norm(store.settings.blacklist);
    const base = store.settings.blacklistSynced;
    let agreed;
    if (local === remote) agreed = remote;
    else if (base !== undefined && local === norm(base)) {
      applyLocal(remote);
      agreed = remote;
    } else if (base !== undefined && remote === norm(base)) {
      await push(local);
      agreed = local;
    } else {
      agreed = merge(remote, local, base);
      await push(agreed);
      applyLocal(agreed);
    }
    store.settings.blacklistSynced = agreed;
    save();
  } catch (e) {
    toast(`Blacklist not synced with e621: ${e.message}`);
  } finally {
    busy = false;
    if (again) {
      again = false;
      syncBlacklist();
    }
  }
}

onSettings((key) => {
  if (key === 'blacklist' && !applying) {
    clearTimeout(timer);
    timer = setTimeout(syncBlacklist, 1500);
  } else if (key === 'user') {
    // A different account (or none): nothing agreed with it yet.
    delete store.settings.blacklistSynced;
    save();
    syncBlacklist();
  }
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) syncBlacklist(); });
