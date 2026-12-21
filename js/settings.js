import { h, toast, screenParts } from './util.js';
import { store, setSetting, setUser, onSettings, exportState, importState } from './state.js';
import * as e621 from './e621.js';
import { ORDERS, ratingsShown, withRatingHidden } from './query.js';

function segmented(key, options) {
  const wrap = h('div', { class: 'seg' });
  const render = () => {
    wrap.innerHTML = '';
    for (const [value, label] of options) {
      wrap.append(h('button', {
        class: store.settings[key] === value ? 'on' : '',
        onclick: () => { setSetting(key, value); render(); },
      }, label));
    }
  };
  render();
  return wrap;
}

function field(label, control, note) {
  return h('div', { class: 'field' }, h('label', null, label), control, note ? h('p', { class: 'muted note' }, note) : null);
}

// Logging in: e621's API takes an API key (created on the account page) instead of the password.
function loginForm() {
  const user = h('input', { type: 'text', placeholder: 'Username', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', autocomplete: 'username' });
  const key = h('input', { type: 'password', placeholder: 'API key', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', autocomplete: 'current-password' });
  const err = h('p', { class: 'err', hidden: true });
  const btn = h('button', { type: 'submit', class: 'btn' }, 'Log in');
  return h('form', {
    class: 'login',
    onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true;
      err.hidden = true;
      try {
        const name = await e621.login(user.value, key.value);
        setUser(name);
        toast(`Logged in as ${name}`);
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        btn.disabled = false;
      }
    },
  },
  user, key, err, btn,
  h('p', { class: 'muted note' }, 'Your API key is on your ',
    h('a', { href: 'https://e621.net/users/home', target: '_blank', rel: 'noopener noreferrer' }, 'e621 account page'),
    ', under Manage API Access.'));
}

async function exportFile() {
  const file = new File([exportState()], 'e621-settings.json', { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch { /* share sheet closed */ }
    return;
  }
  const a = h('a', { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function backup() {
  const input = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  input.addEventListener('change', async () => {
    const f = input.files[0];
    if (!f) return;
    try {
      await importState(await f.text());
      location.reload();
    } catch (e) { toast(`Could not import: ${e.message}`); }
    input.value = '';
  });
  return h('div', { class: 'seg' },
    h('button', { onclick: exportFile }, 'Export'),
    h('button', { onclick: () => input.click() }, 'Import'),
    input);
}

export function settingsScreen() {
  const el = h('section', { class: 'screen settings-screen', hidden: true });
  const render = () => {
    const orderPicker = (key) => h('select', { onchange: (e) => setSetting(key, e.target.value) },
      ORDERS.map(([k, label]) => h('option', { value: k, selected: store.settings[key] === k }, label)));
    const shown = ratingsShown();
    const ratings = h('div', { class: 'seg multi' },
      [['s', 'Safe'], ['q', 'Questionable'], ['e', 'Explicit']].map(([r, label]) => h('button', {
        class: shown[r] ? 'on' : '',
        disabled: store.settings.safeMode && r !== 's',
        onclick: () => {
          const next = { ...shown, [r]: !shown[r] };
          if (!next.s && !next.q && !next.e) return;
          setSetting('blacklist', withRatingHidden(store.settings.blacklist, r, !next[r]));
          render();
        },
      }, label)));
    const bl = h('textarea', { rows: 6, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'one rule per line, e.g.\ngore\nferal -solo' }, store.settings.blacklist);
    let blTimer;
    bl.addEventListener('input', () => { clearTimeout(blTimer); blTimer = setTimeout(() => setSetting('blacklist', bl.value), 700); });
    const account = store.user
      ? [h('p', null, 'Logged in as ', h('b', null, store.user))]
      : loginForm();
    if (store.user) {
      account.push(h('button', {
        class: 'btn danger',
        onclick: async () => {
          try {
            e621.logout();
            setUser(null);
            render();
            toast('Logged out');
          } catch (e) { toast(e.message); }
        },
      }, 'Log out'));
    }

    screenParts(el,
      h('header', { class: 'top' }, h('h1', null, 'Settings')),
      h('div', { class: 'form' },
        field('Daily order', orderPicker('dailyOrder')),
        field('Search order', orderPicker('searchOrder'), 'Added as an order: tag to new searches, so saved and recent searches keep it.'),
        field('Range', segmented('period', [['none', 'None'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month']]), 'None shows all posts in one view; the others split them by date.'),
        field('Ratings', ratings, `Hidden ratings are rating: lines in the blacklist.${store.user ? ' Ratings, safe mode, blacklist and blacklist users are the settings of your e621 account.' : ''}`),
        field('Safe mode', segmented('safeMode', [[true, 'On'], [false, 'Off']]), 'Only posts rated safe.'),
        field('Blacklist', [segmented('blacklistOff', [[false, 'On'], [true, 'Off']]), bl], 'Same rules as on e621: all tags on a line must match; -tag excludes, ~tag means any of. Off lasts until the app is reopened; rating lines still apply.'),
        field('Blacklist users', segmented('blacklistUsers', [[true, 'On'], [false, 'Off']]), 'Also hides comments from users blacklisted with a user:name line.'),
        field('Grid thumbnails', segmented('thumbs', [['sample', 'Sharp'], ['preview', 'Small']])),
        field('Viewer images', segmented('full', [['sample', 'Sample'], ['original', 'Original']]), 'Tapping an image always opens the original.'),
        field('Video quality', segmented('video', [['480p', '480p'], ['720p', '720p'], ['original', 'Original']])),
        field('Autoplay videos', segmented('autoplay', [[true, 'On'], [false, 'Off']]), 'Videos always play with sound; use the phone\'s volume to make them quiet.'),
        field('Backup', backup()),
        h('div', { class: 'field' }, h('label', null, 'Account'), account)));
  };
  onSettings((k) => {
    if (el.hidden) return;
    // A blacklist that came from e621 is shown, unless it is being typed in right now.
    if (['user', 'safeMode', 'blacklistUsers'].includes(k) || (k === 'blacklist' && document.activeElement !== el.querySelector('textarea'))) render();
  });
  return { el, render };
}
