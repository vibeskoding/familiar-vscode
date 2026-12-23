'use strict';
// The one way a Copy button reports: a check mark for a moment once the clipboard holds the text, "Copy failed" when it does not, both said by a
// live region. Plain text goes through the host's clipboard, which answers each request in order (`done`); formatted text is written by the page,
// inside the click, with the host as the way back. O(1) per copy.
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { writeRich } = require('./clipboard');

/** How long the check stays before it fades out (the fade itself is the CSS token mo-dur-fade), and how long a failure shows. */
const CHECK_MS = 1200;
const FADE_MS = 300;
const FAILED_MS = 1500;

const glyph = (name) => markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg(name));

/** A live region of the page's own, for a page that has none. */
function liveRegion() {
  const region = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  document.body.append(region);
  return (text) => { region.textContent = text; };
}

/** `t(key)` the copy lookup; `clip(text)` asks the host to write its clipboard; `announce(text)` speaks (default: a live region of its own). */
function createCopier({ t, clip, announce = liveRegion() }) {
  const timers = new WeakMap();
  /** What each button showed before the copy, so that it comes back exactly. */
  const resting = new WeakMap();
  const pending = [];

  function rest(button) {
    const { nodes, label, title } = resting.get(button);
    resting.delete(button);
    button.replaceChildren(...nodes);
    delete button.dataset.state;
    for (const [name, value] of [['aria-label', label], ['title', title]]) {
      if (value === null) button.removeAttribute(name);
      else button.setAttribute(name, value);
    }
  }

  /** Show on `button` whether the copy worked. An icon button swaps its glyph in place (nothing moves); a text button says it in words. */
  function show(button, ok) {
    clearTimeout(timers.get(button));
    if (!resting.has(button)) resting.set(button, { nodes: [...button.childNodes], label: button.getAttribute('aria-label'), title: button.getAttribute('title') });
    const { nodes } = resting.get(button);
    const worded = !button.querySelector('svg') && button.textContent.trim() !== '';
    const label = t(ok ? 'trn.copied' : 'trn.copy.failed');
    button.dataset.state = ok ? 'ok' : 'fail';
    if (worded) button.replaceChildren(...(ok ? [glyph('check'), ` ${label}`] : [label]));
    else button.replaceChildren(...(ok ? [glyph('check')] : nodes));
    button.setAttribute('aria-label', label);
    button.title = label;
    announce(label);
    if (!ok) {
      timers.set(button, setTimeout(() => rest(button), FAILED_MS));
      return;
    }
    timers.set(button, setTimeout(() => {
      button.dataset.state = 'fade';
      timers.set(button, setTimeout(() => rest(button), FADE_MS));
    }, CHECK_MS));
  }

  /** Ask the host with `send()`; `done(ok)` gets its answer (by default shown on `button`). */
  function request(button, send, done = (ok) => show(button, ok)) {
    pending.push(done);
    send();
  }

  const plain = (button, text) => request(button, () => clip(text));

  return {
    show,
    request,
    plain,
    /** `{ text, html? }` written by the page, so that a mail or a document gets the formatting. */
    rich(button, { text, html }) {
      if (writeRich(text, html)) show(button, true);
      else plain(button, text);
    },
    /** The host's answer to the oldest request. */
    done(ok) {
      const next = pending.shift();
      if (next) next(ok);
    },
  };
}

module.exports = { createCopier };
