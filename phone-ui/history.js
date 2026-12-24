// The app's own history: a trail of pages for each tab. The browser's history is never used, so the
// iOS back gesture has nowhere to go and leaves the left edge to the app.

/**
 * `trails`: for each tab its pages, the tab itself first: `{ home: [{ page: 'home' }], ... }`.
 * A page is any object; it stays the same object for as long as it is in a trail.
 * `tab`: the tab that is open. `onChange()`: called after every change.
 */
export function tabHistory(trails, tab = Object.keys(trails)[0], onChange = () => {}) {
  const kept = Object.fromEntries(Object.entries(trails).map(([name, trail]) => [name, [...trail]]));
  const change = (name, trail) => {
    if (!trail.length) throw new Error(`the trail of ${name} can't be empty`);
    // A new array each time, so a trail that was read earlier does not change.
    kept[name] = trail;
    onChange();
  };
  return {
    get tab() { return tab; },
    /** The page on the screen, and the one before it in the same tab. */
    get current() { return kept[tab].at(-1); },
    get previous() { return kept[tab].at(-2); },
    /** How many pages there are to go back. */
    get depth() { return kept[tab].length - 1; },
    /** The pages of a tab, the tab itself first. */
    trail: (name = tab) => kept[name],
    /** Opens a page, in the current tab unless another is named. */
    push(page, name = tab) { change(name, [...kept[name], page]); },
    /** Puts a page in the place of the current one. */
    replace(page, name = tab) { change(name, [...kept[name].slice(0, -1), page]); },
    /** Goes back, never past the tab itself. False when there was nothing to go back to. */
    pop(pages = 1, name = tab) {
      const trail = kept[name];
      if (trail.length < 2) return false;
      change(name, trail.slice(0, Math.max(1, trail.length - pages)));
      return true;
    },
    /** Shows another tab where it was left. */
    select(name) {
      if (!kept[name]) throw new Error(`no tab ${name}`);
      tab = name;
      onChange();
    },
    /** Puts a tab back to its first page, or to the given pages. */
    reset(name = tab, trail = kept[name].slice(0, 1)) { change(name, [...trail]); },
  };
}
