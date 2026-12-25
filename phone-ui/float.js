// A round button that floats over the pages. It is not part of them, so it stays put while they slide.

/**
 * `parent`: an element between the pages and the tabs. `icon`: the svg element. Returns the button `el` and
 * `show(on)`, `count(n)` for the number on it (0 for none), and `above(px)` to clear what a page has at its bottom.
 */
export function floatButton({ parent, icon, label, onclick }) {
  const layer = document.createElement('div');
  layer.className = 'ui-float-layer';
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'ui-float';
  el.setAttribute('aria-label', label);
  el.append(icon);
  el.addEventListener('click', onclick);
  layer.append(el);
  parent.append(layer);
  return {
    el,
    show(on) { el.classList.toggle('away', !on); },
    count(n) { el.dataset.count = n || ''; },
    above(px) { el.style.bottom = `${px + 12}px`; },
  };
}
