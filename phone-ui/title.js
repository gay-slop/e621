// Titles like in iOS, in a bar that lies over the page and lets it show through:
//   for a tab       `titleBar()`, and `largeTitle(text)` first in the scroller. Once that has scrolled
//                   away, a small title takes its place in the bar.
//   for a page      `titleBar({ lead: backButton, title })`: the title is next to the button and stays there.
//                   A long one takes more lines; the scroller starts `--ui-title-height` lower, 44px at least.
// The page has to be a positioned element with `isolation: isolate`. A tab with sub-tabs has no title.

/** The large title, for the start of a scroller. */
export function largeTitle(text) {
  const el = document.createElement('h1');
  el.className = 'ui-large-title';
  el.textContent = text;
  return el;
}

/**
 * `title`: a text, or an element such as a field to change it.
 * `follow(scroller, heading)`: call it once both are in the document; `heading` is the large title.
 */
export function titleBar({ lead = null, title = null } = {}) {
  const el = document.createElement('div');
  el.className = `ui-title ${lead ? 'lead' : ''}`;
  const small = document.createElement('span');
  small.className = 'ui-title-small';
  // The heading says the same.
  small.ariaHidden = 'true';
  if (lead) el.append(lead);
  if (title) {
    const fixed = title instanceof Element ? title : document.createElement('h1');
    if (fixed !== title) fixed.textContent = title;
    fixed.classList.add('ui-title-text');
    el.classList.add('titled');
    el.append(fixed);
  } else el.append(small);

  return {
    el,
    follow(scroller, heading) {
      if (!scroller) return;
      if (title) {
        const size = () => { if (el.offsetHeight) scroller.style.setProperty('--ui-title-height', `${el.offsetHeight}px`); };
        size();
        new ResizeObserver(size).observe(el);
      }
      small.textContent = heading?.value || heading?.textContent || '';
      const update = () => {
        const bar = el.getBoundingClientRect();
        const gone = !!heading && heading.getBoundingClientRect().bottom <= bar.top + 20;
        el.classList.toggle('small', gone);
        // Next to a button there is a bar as soon as something is behind it.
        el.classList.toggle('filled', gone || (!!lead && scroller.scrollTop > 4));
      };
      scroller.addEventListener('scroll', update, { passive: true });
      update();
    },
  };
}
