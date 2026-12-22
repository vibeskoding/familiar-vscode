'use strict';
// The script of the separate image viewer (page of `core/diagram-viewer.js` `viewerHtml`, same policy: images only as `data:`). The host sends
// `{ type: 'loading', n, count }`, then `{ type: 'show', n, count, url }` with the picture as a data: URL (or `missing: true` when the session file no
// longer holds it). Controls as the diagram panel: zoom out and in (buttons, plus and minus keys, Ctrl or Cmd with the wheel), the level, Fit (key 0),
// 100% (key 1), pan by dragging, the scrollbars or the arrow keys; Previous and Next (buttons, or the Left and Right keys) when the message has
// more pictures; Escape asks the host to close the tab and give the focus back to the chat. The page holds the one picture on show, nothing else.
const { h } = require('./dom');
const { clampZoom, fitZoom, scrollAfterZoom, ZOOM_STEP } = require('./diagram-zoom');

const api = acquireVsCodeApi();
const copy = JSON.parse(document.getElementById('dgv-copy').textContent);
const t = (key, vars = {}) => String(copy[key] || '').replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole));
const root = document.getElementById('dgv');

const button = (name, onClick) => {
  const el = h('button', { type: 'button', class: 'dgv-button', text: t(name), title: t(name) });
  el.addEventListener('click', onClick);
  return el;
};
const state = { n: 1, count: 1, natural: undefined, zoom: 1, fit: true };
const img = h('img', { alt: '', draggable: 'false' });
const stage = h('div', { class: 'dgv-stage dgv-centered', tabindex: '0', role: 'img', 'aria-label': t('imv.stage') }, img);
const level = h('span', { class: 'dgv-level', role: 'status' });
const counter = h('span', { class: 'dgv-level', role: 'status' });
const note = h('div', { class: 'dgv-note', role: 'status' });
const prev = button('imv.prev', () => go(state.n - 1));
const next = button('imv.next', () => go(state.n + 1));
const zoomOut = button('dgv.zoomOut', () => zoomBy(1 / ZOOM_STEP));
const zoomIn = button('dgv.zoomIn', () => zoomBy(ZOOM_STEP));
const fitButton = button('dgv.fit', () => fitNow());
const actual = button('dgv.actual', () => setZoom(1, false));
const zoomControls = [zoomOut, zoomIn, fitButton, actual];
const group = h('div', { class: 'dgv-group' }, prev, counter, next);
root.append(h('div', { class: 'dgv-bar' }, h('div', { class: 'dgv-group' }, zoomOut, level, zoomIn, fitButton, actual), group), note, stage);

const viewport = () => ({ width: stage.clientWidth, height: stage.clientHeight });

function paint() {
  const n = state.natural;
  if (!n) return;
  img.style.width = `${n.width * state.zoom}px`;
  img.style.height = `${n.height * state.zoom}px`;
  level.textContent = t('dgv.level', { n: Math.round(state.zoom * 100) });
}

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

const zoomBy = (factor, focus) => setZoom(state.zoom * factor, false, focus);

/** Ask the host for another picture of the message; the buttons are off at the ends. */
function go(n) {
  if (n < 1 || n > state.count || n === state.n) return;
  api.postMessage({ type: 'go', n });
}

function position(n, count) {
  state.n = n;
  state.count = count;
  counter.textContent = t('imv.counter', { n, count });
  group.hidden = count < 2;
  prev.disabled = n <= 1;
  next.disabled = n >= count;
}

/** The picture is gone or cannot be drawn: one clear line in place of the picture, and no zoom controls. */
function failed(key) {
  state.natural = undefined;
  img.removeAttribute('src');
  img.hidden = true;
  note.textContent = t(key);
  level.textContent = '';
  for (const control of zoomControls) control.disabled = true;
}

function show(msg) {
  position(msg.n, msg.count);
  if (msg.missing) {
    failed('imv.missing');
    return;
  }
  if (typeof msg.url !== 'string' || !msg.url.startsWith('data:image/')) {
    failed('imv.error');
    return;
  }
  img.hidden = false;
  img.onload = () => {
    if (!img.naturalWidth || !img.naturalHeight) return;
    note.textContent = '';
    state.natural = { width: img.naturalWidth, height: img.naturalHeight };
    for (const control of zoomControls) control.disabled = false;
    state.fit = true;
    fitNow();
    stage.focus({ preventScroll: true });
  };
  img.onerror = () => failed('imv.error');
  img.src = msg.url;
}

window.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'loading' && Number.isInteger(msg.n) && Number.isInteger(msg.count)) {
    position(msg.n, msg.count);
    note.textContent = t('imv.loading');
  } else if (msg.type === 'show' && Number.isInteger(msg.n) && Number.isInteger(msg.count)) {
    show(msg);
  }
});

stage.addEventListener('wheel', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  const box = stage.getBoundingClientRect();
  zoomBy(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, { x: event.clientX - box.left, y: event.clientY - box.top });
}, { passive: false });

document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Escape') api.postMessage({ type: 'close' });
  else if (event.key === '+' || event.key === '=') zoomBy(ZOOM_STEP);
  else if (event.key === '-') zoomBy(1 / ZOOM_STEP);
  else if (event.key === '0') fitNow();
  else if (event.key === '1') setZoom(1, false);
  else if (event.key === 'ArrowLeft' && event.target === stage && stage.scrollWidth <= stage.clientWidth) go(state.n - 1);
  else if (event.key === 'ArrowRight' && event.target === stage && stage.scrollWidth <= stage.clientWidth) go(state.n + 1);
  else if (event.key === 'PageUp') go(state.n - 1);
  else if (event.key === 'PageDown') go(state.n + 1);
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

if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (state.fit && state.natural) fitNow(); }).observe(stage);

position(1, 1);
for (const control of zoomControls) control.disabled = true;
api.postMessage({ type: 'ready' });
