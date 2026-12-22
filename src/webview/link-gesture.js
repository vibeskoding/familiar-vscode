'use strict';
// The one gate of every link of the page (URL, path, tool row file name, footnote): a plain click does nothing (text can still be selected),
// a click with the modifier or from the keyboard reaches the handler that opens it. While the modifier is held the body carries `link-mod`,
// which the stylesheet turns into the pointer and underline; a link gets its "Ctrl+click to open" tooltip when the pointer or focus reaches
// it, so cached and patched HTML needs no rewrite. One listener per event type on the window; O(1) per event.
const { isMac, modifierOf, activates } = require('../core/link-gesture');

const LINKS = 'a[data-url], a[data-fn], a[data-fn-back], .fpath[data-linked], .file-link, .fchip';
const linkOf = (event) => (event.target && event.target.closest ? event.target.closest(LINKS) : null);

/** `t(key)` is the copy lookup. */
function createLinkGesture({ t }) {
  const mac = isMac(navigator.platform);
  let modifier = modifierOf(mac, undefined);
  const hint = () => t(`link.hint.${modifier.name}`);

  /** The tooltip of a URL, a footnote, a file button or an attachment chip: what it said, then the hint. A path writes its own (file-links.js). */
  function describe(el) {
    if (el.classList.contains('fpath')) return;
    if (el.dataset.tip === undefined) el.dataset.tip = el.dataset.url || el.title;
    el.title = el.dataset.tip ? `${el.dataset.tip}\n${hint()}` : hint();
  }

  const track = (event) => document.body.classList.toggle('link-mod', event[modifier.key] === true);

  return {
    hint,
    /** `editor.multiCursorModifier` as the host read it. */
    setMultiCursor(value) {
      modifier = modifierOf(mac, value);
    },
    listen(signal) {
      // Capture on the window: a refused click reaches no handler, so a plain click neither opens nor toggles the row around the link.
      window.addEventListener('click', (event) => {
        if (!linkOf(event) || activates(event, modifier)) return;
        event.preventDefault();
        event.stopPropagation();
      }, { capture: true, signal });
      window.addEventListener('auxclick', (event) => { if (linkOf(event)) event.preventDefault(); }, { capture: true, signal });
      for (const type of ['mouseover', 'focusin']) {
        document.addEventListener(type, (event) => { const el = linkOf(event); if (el) describe(el); }, { signal });
      }
      for (const type of ['keydown', 'keyup', 'mousemove']) window.addEventListener(type, track, { capture: true, passive: true, signal });
      window.addEventListener('blur', () => document.body.classList.remove('link-mod'), { signal });
    },
  };
}

module.exports = { createLinkGesture, LINKS };
