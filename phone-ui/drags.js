// What a sideways drag on something means to the thing itself.

/**
 * Whether `target` has its own use for a sideways drag: 1 to the right, -1 to the left.
 * A row that scrolls keeps the drag for as long as it can scroll that way.
 */
export function partDrags(target, direction, marked) {
  if (target.closest(`input[type=range], select, audio, video, .ui-tabs, .ui-raised, ${marked}`)) return true;
  const field = target.closest('input, textarea, [contenteditable]');
  if (field && field === document.activeElement) return true;
  for (let el = target; el && el !== document.body; el = el.parentElement) {
    const room = direction > 0 ? el.scrollLeft : el.scrollWidth - el.clientWidth - el.scrollLeft;
    if (room > 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

/** The same, also for a row that can be deleted: swiped to the left, and back when its button shows. */
export function dragsItself(target, direction, marked) {
  const row = target.closest('.ui-swipe');
  return (!!row && (direction < 0 || !!row.querySelector('.ui-delete'))) || partDrags(target, direction, marked);
}

/** Collects where a finger was, for its speed when it lets go, in pixels per millisecond. */
export function trail() {
  let points = [];
  const recent = (now) => points.filter((p) => now - p.time < 100);
  return {
    add(x, time) { points = [...recent(time), { x, time }]; },
    /** A finger that stopped has no speed. */
    speed(now) {
      const last = recent(now);
      const time = last.length > 1 ? last.at(-1).time - last[0].time : 0;
      return time > 0 ? (last.at(-1).x - last[0].x) / time : 0;
    },
  };
}
