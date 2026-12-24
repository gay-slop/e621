// A search bar for the bottom of the screen that jumps to the top of the keyboard.
import { rises } from './keyboard.js';

const SEARCH = '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>';
const CLEAR = '<svg viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>';

/**
 * `onInput(text)`: `delay` milliseconds after the last key. `onSubmit(text)`: the keyboard's search key.
 * Returns the element, its input, `set(text)`, which calls nothing, and `open()`, for use during a tap.
 */
export function searchBar({ label = 'Search', clearLabel = 'Clear', placeholder = '', value = '', delay = 160, onInput = () => {}, onSubmit = () => {} } = {}) {
  const el = document.createElement('form');
  el.className = 'ui-search';
  el.innerHTML = `<div class="ui-search-field"><span class="ui-search-lead">${SEARCH}</span>
    <input type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">
    <button type="button" class="ui-search-clear">${CLEAR}</button></div>`;
  const input = el.querySelector('input');
  const clear = el.querySelector('button');
  input.placeholder = placeholder;
  input.setAttribute('aria-label', label);
  clear.setAttribute('aria-label', clearLabel);
  let timer;
  const sync = () => { clear.hidden = !input.value; };
  const set = (text) => {
    clearTimeout(timer);
    input.value = text;
    sync();
  };
  set(value);
  input.addEventListener('input', () => {
    sync();
    clearTimeout(timer);
    timer = setTimeout(() => onInput(input.value), delay);
  });
  el.addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(timer);
    input.blur();
    onSubmit(input.value);
  });
  // The field keeps the focus, so the keyboard stays.
  clear.addEventListener('pointerdown', (e) => e.preventDefault());
  clear.addEventListener('mousedown', (e) => e.preventDefault());
  const open = rises(el, input, { loose: true, selectAll: true });
  clear.addEventListener('click', () => {
    set('');
    open();
    onInput('');
  });
  return { el, input, set, open };
}
