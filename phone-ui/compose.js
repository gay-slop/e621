// A text field that grows with what is written, and a button that sends it.
import { press, rises } from './keyboard.js';

const SEND = '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
const TALLEST = 140;

/**
 * `submit(text)`: sends; the field empties and closes when it is done, and keeps the text when it fails, after
 * which `failed(error)` is called. `draft`: a name under which unsent text survives leaving the page and
 * closing the app. The rest goes to `rises`. Returns the element `box`, the `field`, and `open()`, which
 * has to be called during a tap.
 */
export function composer({ placeholder, label = 'Send', draft = '', submit, failed = () => {}, ...options }) {
  const field = document.createElement('textarea');
  field.rows = 1;
  field.placeholder = placeholder;
  field.setAttribute('aria-label', placeholder);
  if (draft) field.value = localStorage.getItem(draft) || '';
  const keep = (text) => { if (draft) { if (text) localStorage.setItem(draft, text); else localStorage.removeItem(draft); } };

  const send = document.createElement('button');
  send.type = 'button';
  send.setAttribute('aria-label', label);
  send.innerHTML = SEND;
  const size = () => {
    send.disabled = !field.value.trim();
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, TALLEST)}px`;
  };
  press(send, async () => {
    const text = field.value.trim();
    if (!text || send.disabled) return;
    send.disabled = true;
    // Forgotten first: sending may redraw the page, and the new field starts from the draft.
    keep('');
    try {
      await submit(text);
      field.value = '';
      field.blur();
    } catch (e) {
      keep(field.value);
      failed(e);
    }
    size();
  });
  field.addEventListener('input', () => { keep(field.value); size(); });
  size();
  requestAnimationFrame(size);

  const box = document.createElement('div');
  box.className = 'ui-compose';
  // A finger that slips off the button is not a swipe.
  box.setAttribute('data-no-back', '');
  box.setAttribute('data-no-swipe', '');
  box.append(field, send);
  return { box, field, open: rises(box, field, options) };
}
