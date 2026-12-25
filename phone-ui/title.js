// Titles like in iOS: large at the top of the page, and once that has scrolled away a small one in the
// middle of a bar, which lies over the page and lets it show through. Two ways to use the bar:
//   for a tab       `titleBar()`, and `largeTitle(text)` first in the scroller
//   for a page      `titleBar({ lead: backButton })`, and a scroller that starts 44px lower and has a heading
// The page has to be a positioned element with `isolation: isolate`. A tab with sub-tabs has no title.

/** The large title, for the start of a scroller. */
export function largeTitle(text) {
  const el = document.createElement('h1');
  el.className = 'ui-large-title';
  el.textContent = text;
  return el;
}

/** `follow(scroller, heading)`: call it once both are in the document. */
export function titleBar({ lead = null } = {}) {
  const el = document.createElement('div');
  el.className = `ui-title ${lead ? 'lead' : ''}`;
  const small = document.createElement('span');
  small.className = 'ui-title-small';
  // The heading says the same.
  small.ariaHidden = 'true';
  if (lead) el.append(lead);
  el.append(small);

  return {
    el,
    follow(scroller, heading) {
      if (!scroller) return;
      small.textContent = heading?.value || heading?.textContent || '';
      const update = () => {
        const bar = el.getBoundingClientRect();
        const gone = !!heading && heading.getBoundingClientRect().bottom <= (lead ? bar.bottom : bar.top + 20);
        el.classList.toggle('small', gone);
        // Next to a button there is a bar as soon as something is behind it.
        el.classList.toggle('filled', gone || (!!lead && scroller.scrollTop > 4));
      };
      scroller.addEventListener('scroll', update, { passive: true });
      update();
    },
  };
}
