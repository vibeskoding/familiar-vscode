'use strict';
// The sizes of a drawing in the diagram panel (pure, no DOM): its natural size from the viewBox, the zoom that fits it, and the scroll
// position that keeps the point under the pointer still while the zoom changes.

/** The zoom range of the panel: a technical bound (a browser refuses to paint an image of more than about 32,000 px a side), not a product limit. */
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 32;
const ZOOM_STEP = 1.25;
/** Free space kept round a drawing that is fitted. */
const FIT_MARGIN = 16;
/** The viewBox of a drawing: its natural size. */
const VIEW_BOX = /viewBox="\s*[-\d.eE]+[\s,]+[-\d.eE]+[\s,]+([\d.eE]+)[\s,]+([\d.eE]+)\s*"/;
const HEAD_BYTES = 4096;

/** The width and height (CSS px) the viewBox of the drawing at data URL `url` gives, or undefined. Reads only its head. O(HEAD_BYTES). */
function naturalSize(url) {
  const from = url.indexOf(',') + 1;
  const head = url.slice(from, from + HEAD_BYTES).replace(/%[0-9A-Fa-f]?$/, '');
  let text;
  try {
    text = decodeURIComponent(head);
  } catch {
    return undefined;
  }
  const m = VIEW_BOX.exec(text);
  const width = m && parseFloat(m[1]);
  const height = m && parseFloat(m[2]);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

const clampZoom = (zoom) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** The zoom at which `natural` fills `stage` (both `{ width, height }`) except for FIT_MARGIN on each side. */
function fitZoom(natural, stage) {
  const room = (side) => Math.max(1, side - 2 * FIT_MARGIN);
  return clampZoom(Math.min(room(stage.width) / natural.width, room(stage.height) / natural.height));
}

/** The scroll offset (one axis) that keeps the content point under `focus` (px from the viewport edge) still when the zoom goes from `from` to `to`. */
function scrollAfterZoom(scroll, focus, from, to) {
  return Math.max(0, (scroll + focus) * (to / from) - focus);
}

module.exports = { naturalSize, clampZoom, fitZoom, scrollAfterZoom, MIN_ZOOM, MAX_ZOOM, ZOOM_STEP, FIT_MARGIN };
