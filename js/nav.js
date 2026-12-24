// The trail of each tab: screens, open posts and full screen are all entries in it (see
// phone-ui/history.js). state() is the current entry of the current tab. Going back is reported
// to the listener set with onPop, a moment later, like the browser's popstate.
import { tabHistory } from '../phone-ui/history.js';

export const ROOTS = { daily: { s: 'daily' }, search: { s: 'search' }, favs: { s: 'favs' }, settings: { s: 'settings' } };
export const history = tabHistory(Object.fromEntries(Object.entries(ROOTS).map(([t, st]) => [t, [{ ...st, t }]])));
let listener = () => {};

export const onPop = (fn) => { listener = fn; };
export const state = () => history.current;
export const previous = () => history.previous || null;
export const index = () => history.depth;
export const trail = (t) => history.trail(t);

const enter = (t) => { if (t !== history.tab) history.select(t); };

export function push(st) {
  enter(st.t);
  history.push({ ...st });
}

export function replace(st) {
  enter(st.t);
  history.replace({ ...st });
}

export function back(n = 1) {
  if (!history.pop(n)) return false;
  setTimeout(() => listener(state()), 0);
  return true;
}

// Switches to tab t with the given trail (full-screen entries are dropped).
export function rebuild(t, states) {
  history.reset(t, states.filter((s) => !s.z).map((s) => ({ ...s, t })));
  enter(t);
}
