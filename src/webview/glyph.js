'use strict';
// The one builder of an icon glyph and of the close control of a title row (docs/ui-standard.md section 3). Apart from dom.js so that a page
// that needs no icon (the image viewer) does not bundle the icon table. O(1) per call.
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');

/** A glyph of the closed icon list, hidden from screen readers: `<span class="glyph [cls]" aria-hidden="true"><svg></span>`. */
function glyph(name, cls) {
  return markup(h('span', { class: cls ? `glyph ${cls}` : 'glyph', 'aria-hidden': 'true' }), svg(name));
}

/**
 * The close control of a title row: a 24 px icon button (`.ui-icon-button`, panel.css UI primitives) named and titled `label`, holding the
 * close glyph. `cls` is the view's own classes (kept: page tests and view rules select them); `attrs` are more attributes.
 */
function closeButton({ label, cls, ...attrs }) {
  return h('button', { type: 'button', class: `ui-icon-button ${cls}`, 'aria-label': label, title: label, ...attrs }, glyph('close'));
}

module.exports = { glyph, closeButton };
