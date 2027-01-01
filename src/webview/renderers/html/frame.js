'use strict';
// The frame an HTML document is shown in, and how the preview tab zooms it: the page is laid out at the width of a phone or of a desktop
// screen, a real viewport of that width (so its own media queries answer to it), and the whole frame is scaled. O(1).
const { h } = require('../../dom');
const { clampZoom } = require('../../diagram-zoom');

const LAYOUT_WIDTHS = Object.freeze({ mobile: 412, desktop: 1280 });
/** A tab at least this wide starts at the desktop layout. */
const DESKTOP_FROM = 640;
const deviceFor = (width) => (width >= DESKTOP_FROM ? 'desktop' : 'mobile');

/** `html` (document.js) in a frame that runs nothing and reaches nothing. */
function frameNode(html, title) {
  const frame = h('iframe', { class: 'rnd-frame', sandbox: '', referrerpolicy: 'no-referrer', title });
  frame.setAttribute('srcdoc', html);
  return h('div', { class: 'rnd-html' }, frame);
}

/** What the zoom stage zooms (`fit(viewport)`, `paint(zoom)`), with `setDevice('mobile' | 'desktop')`. */
function deviceSubject(node) {
  const frame = node.firstElementChild;
  let width = LAYOUT_WIDTHS.desktop;
  return {
    setDevice(device) {
      width = LAYOUT_WIDTHS[device];
    },
    // Fitted to the width of the tab, never made larger than it is; the page scrolls its own height.
    fit: (viewport) => clampZoom(Math.min(1, viewport.width / width)),
    paint(zoom) {
      node.style.width = `${width * zoom}px`;
      frame.style.width = `${width}px`;
      frame.style.height = `${100 / zoom}%`;
      frame.style.transform = `scale(${zoom})`;
    },
  };
}

module.exports = { frameNode, deviceSubject, deviceFor, LAYOUT_WIDTHS, DESKTOP_FROM };
