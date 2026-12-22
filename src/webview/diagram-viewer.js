'use strict';
// The script of the separate diagram panel (page of `core/diagram-viewer.js`). The host sends `{ type: 'show', url, source }`; the drawing is
// shown in an `<img>` (a data: URL), so nothing in a diagram can run. Controls: zoom out and in (buttons, plus and minus keys, Ctrl or Cmd with the
// wheel), the level, Fit (key 0), 100% (key 1), pan by dragging or with the scrollbars and arrow keys, Show source (toggles the drawing and the
// source text) and Copy source (the host holds the source, so the page sends no text). Our own design: the reference shows only the glyph that
// opens its panel.
const { h } = require('./dom');
const { naturalSize, clampZoom, fitZoom, scrollAfterZoom, ZOOM_STEP } = require('./diagram-zoom');

const COPIED_MS = 1500;
const DRAWING = 'data:image/svg+xml;charset=utf-8,';

const api = acquireVsCodeApi();
const copy = JSON.parse(document.getElementById('dgv-copy').textContent);
const t = (key, vars = {}) => String(copy[key] || '').replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole));
const root = document.getElementById('dgv');

const button = (name, onClick) => {
  const el = h('button', { type: 'button', class: 'dgv-button', text: t(name), title: t(name) });
  el.addEventListener('click', onClick);
  return el;
};
const state = { url: undefined, source: '', natural: undefined, zoom: 1, fit: true, view: 'diagram' };
const img = h('img', { alt: '', draggable: 'false' });
const stage = h('div', { class: 'dgv-stage', tabindex: '0', role: 'img', 'aria-label': t('dgv.stage') }, img);
const pre = h('pre', { class: 'dgv-source', tabindex: '0' });
const level = h('span', { class: 'dgv-level', role: 'status' });
const note = h('div', { class: 'dgv-note', role: 'status' });
const zoomOut = button('dgv.zoomOut', () => zoomBy(1 / ZOOM_STEP));
const zoomIn = button('dgv.zoomIn', () => zoomBy(ZOOM_STEP));
const fitButton = button('dgv.fit', () => fitNow());
const actual = button('dgv.actual', () => setZoom(1, false));
const toggle = button('dgv.showSource', () => select(state.view === 'diagram' ? 'source' : 'diagram'));
const copyButton = button('dgv.copy', () => {
  api.postMessage({ type: 'copy' });
  copyButton.textContent = t('dgv.copied');
  setTimeout(() => { copyButton.textContent = t('dgv.copy'); }, COPIED_MS);
});
const zoomControls = [zoomOut, zoomIn, fitButton, actual];
const bar = h('div', { class: 'dgv-bar' }, h('div', { class: 'dgv-group' }, zoomOut, level, zoomIn, fitButton, actual), h('div', { class: 'dgv-group' }, toggle, copyButton));
root.append(bar, note, stage, pre);

/** The size of the viewport of the stage. */
const viewport = () => ({ width: stage.clientWidth, height: stage.clientHeight });

function paint() {
  const n = state.natural;
  if (!n) return;
  img.style.width = `${n.width * state.zoom}px`;
  img.style.height = `${n.height * state.zoom}px`;
  level.textContent = t('dgv.level', { n: Math.round(state.zoom * 100) });
}

/** Set the zoom (and whether it follows the window: Fit); `focus` is the point of the viewport that stays still, the centre by default. */
function setZoom(zoom, fit, focus = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }) {
  const from = state.zoom;
  state.zoom = clampZoom(zoom);
  state.fit = fit;
  paint();
  stage.scrollLeft = scrollAfterZoom(stage.scrollLeft, focus.x, from, state.zoom);
  stage.scrollTop = scrollAfterZoom(stage.scrollTop, focus.y, from, state.zoom);
}

function fitNow() {
  if (!state.natural) return;
  setZoom(fitZoom(state.natural, viewport()), true);
  stage.scrollLeft = 0;
  stage.scrollTop = 0;
}

function zoomBy(factor, focus) {
  setZoom(state.zoom * factor, false, focus);
}

function select(view) {
  state.view = view;
  stage.hidden = view !== 'diagram';
  pre.hidden = view !== 'source';
  toggle.textContent = t(view === 'diagram' ? 'dgv.showSource' : 'dgv.showDiagram');
  for (const control of zoomControls) control.disabled = view !== 'diagram';
  if (view === 'diagram' && state.fit) fitNow();
}

/** Show a diagram from the host: the drawing when its address is one, else one line saying it cannot be shown (the source stays readable). */
function show({ url, source }) {
  state.source = typeof source === 'string' ? source : '';
  pre.textContent = state.source;
  const natural = typeof url === 'string' && url.startsWith(DRAWING) ? naturalSize(url) : undefined;
  if (!natural) {
    state.url = undefined;
    state.natural = undefined;
    img.removeAttribute('src');
    note.textContent = t('dgv.error');
    select('source');
    return;
  }
  note.textContent = '';
  state.url = url;
  state.natural = natural;
  state.fit = true;
  img.src = url;
  select('diagram');
  fitNow();
}

window.addEventListener('message', (event) => {
  const msg = event.data;
  if (msg && msg.type === 'show') show(msg);
});

stage.addEventListener('wheel', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  const box = stage.getBoundingClientRect();
  zoomBy(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, { x: event.clientX - box.left, y: event.clientY - box.top });
}, { passive: false });

stage.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === '+' || event.key === '=') zoomBy(ZOOM_STEP);
  else if (event.key === '-') zoomBy(1 / ZOOM_STEP);
  else if (event.key === '0') fitNow();
  else if (event.key === '1') setZoom(1, false);
  else return;
  event.preventDefault();
});

let drag;
stage.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  drag = { x: event.clientX, y: event.clientY };
  stage.setPointerCapture(event.pointerId);
  stage.classList.add('dragging');
});
stage.addEventListener('pointermove', (event) => {
  if (!drag) return;
  stage.scrollBy(drag.x - event.clientX, drag.y - event.clientY);
  drag = { x: event.clientX, y: event.clientY };
});
for (const end of ['pointerup', 'pointercancel']) {
  stage.addEventListener(end, () => {
    drag = undefined;
    stage.classList.remove('dragging');
  });
}

// A fitted drawing follows the window; a zoom the reader chose stays.
if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (state.fit && state.view === 'diagram') fitNow(); }).observe(stage);

select('diagram');
api.postMessage({ type: 'ready' });
