// The app keeps its own history instead of the browser's: the browser stays on a single
// entry, so the iOS back gesture has nothing to go back to and does nothing (the app has its
// own edge swipe instead). Each tab has its own trail of entries (screens, open posts, full
// screen); state() is the current entry of the current tab. Going back is reported to the
// listener set with onPop, a moment later, like the browser's popstate.

const trails = {};
let tab = null;
let listener = () => {};

const trailOf = (t) => (trails[t] ||= []);

export const onPop = (fn) => { listener = fn; };
export const state = () => (tab ? trailOf(tab).at(-1) : null) || null;
export const previous = () => (tab ? trailOf(tab).at(-2) : null) || null;
export const index = () => (tab ? Math.max(0, trailOf(tab).length - 1) : 0);
export const trail = (t) => trailOf(t).slice();

export function push(st) {
  tab = st.t;
  trailOf(tab).push({ ...st });
}

export function replace(st) {
  tab = st.t;
  const tr = trailOf(tab);
  if (tr.length) tr[tr.length - 1] = { ...st };
  else tr.push({ ...st });
}

export function back(n = 1) {
  const tr = trailOf(tab);
  if (tr.length <= 1) return false;
  tr.length = Math.max(1, tr.length - n);
  setTimeout(() => listener(state()), 0);
  return true;
}

// Switches to tab t with the given trail (full-screen entries are dropped).
export function rebuild(t, states) {
  trails[t] = states.filter((s) => !s.z).map((s) => ({ ...s, t }));
  tab = t;
  return Promise.resolve();
}
