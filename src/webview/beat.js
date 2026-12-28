'use strict';
// The one clock of everything that says "working" (the dots, the marks of running rows, the ring and the wave of a compaction). A CSS loop makes the
// whole window redraw at the display's rate, 60 to 120 times a second, for as long as a session works; this takes one step a second: `data-beat` on the
// root goes 0, 1, 2, 3 and motion.css draws each step. It runs only while such a mark is on the page, the page is seen, its window has the focus (the
// host says so: a page in a frame cannot tell) and the user did not ask for less motion. Otherwise there is no attribute and no timer, and the marks
// stand still in full. A mark appears with a message of the host or an action of the user, so those are when the page is looked at.
// O(marks on the page) per look.
const BEAT_MS = 1000;
const STEPS = 4;
const MOVING = '.dots, .cmp-dots, .mark[data-state="running"], .row[data-state="running"][data-kind="agent"] .dot, .row[data-state="running"][data-bg] .dot, .agt-mark[data-state="running"], .agt-mark[data-state="working"], .compacting-row, .cmp-ring[data-compacting="true"], .cmp-busy-ring';

/** Start watching for marks. `protocol` is the version of the host's messages. Returns `{ look(), dispose() }`; `look` is for a mark that came neither with a message nor with a click or key. */
function mountBeat({ protocol, root = document.documentElement, win = window }) {
  const less = win.matchMedia('(prefers-reduced-motion: reduce)');
  const ended = new AbortController();
  let focused = true;
  let timer;
  let frame;

  const works = () => focused && !document.hidden && !less.matches && [...document.querySelectorAll(MOVING)].some((mark) => mark.getClientRects().length > 0);

  function rest() {
    clearInterval(timer);
    timer = undefined;
    delete root.dataset.beat;
  }

  function step() {
    if (works()) root.dataset.beat = String((Number(root.dataset.beat || 0) + 1) % STEPS);
    else rest();
  }

  function look() {
    frame = undefined;
    if (timer !== undefined || !works()) return;
    root.dataset.beat = '0';
    timer = setInterval(step, BEAT_MS);
  }

  /** Look once the page has drawn what just came. */
  function soon() {
    if (timer === undefined && frame === undefined) frame = requestAnimationFrame(look);
  }

  const onChange = () => (works() ? soon() : rest());
  const on = (target, type, fn) => target.addEventListener(type, fn, { signal: ended.signal });
  on(win, 'message', ({ data }) => {
    if (data && data.v === protocol && data.type === 'window.focus') {
      focused = data.focused === true;
      onChange();
    } else soon();
  });
  on(document, 'visibilitychange', onChange);
  on(less, 'change', onChange);
  for (const type of ['click', 'keyup']) on(document, type, soon);
  soon();

  return {
    look: soon,
    dispose() {
      ended.abort();
      if (frame !== undefined) cancelAnimationFrame(frame);
      rest();
    },
  };
}

module.exports = { mountBeat, BEAT_MS, STEPS, MOVING };
