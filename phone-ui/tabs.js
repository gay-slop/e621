// The tabs at the bottom of the screen.

/**
 * Fills `nav` with a button per tab: `{ id, label, icon }`, the icon as SVG text or an element.
 * `pick(id)` is called for every tap, also on the tab that is already open.
 * With the class `translucent` on `nav`, what is behind the tabs shows through, blurred.
 */
export function tabBar(nav, tabs, pick) {
  nav.classList.add('ui-tabs');
  let current = null;
  const buttons = new Map();
  const bar = {
    /** Marks a tab as the open one. */
    select(id) {
      current = id;
      for (const [name, button] of buttons) button.setAttribute('aria-current', String(name === id));
    },
    /** A number on a tab; 0 removes it. */
    count(id, n) {
      const button = buttons.get(id);
      if (button) button.dataset.count = n || '';
    },
    /** Replaces the tabs. */
    fill(list) {
      buttons.clear();
      nav.replaceChildren(...list.map(({ id, label, icon }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.tab = id;
        if (typeof icon === 'string') button.innerHTML = icon;
        else if (icon) button.append(icon);
        const name = document.createElement('span');
        name.textContent = label;
        button.append(name);
        button.addEventListener('click', () => pick(id));
        buttons.set(id, button);
        return button;
      }));
      bar.select(current);
    },
  };
  bar.fill(tabs);
  return bar;
}
