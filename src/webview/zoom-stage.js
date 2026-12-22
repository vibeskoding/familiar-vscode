'use strict';
// Zoom, fit and pan of the preview panel's stage: a scrolling box that holds one element, a picture (an <img>, sized by the script) or a
// drawn node (CSS zoom). Buttons, plus and minus, 0 and 1, Ctrl or Cmd with the wheel; a picture is also dragged. O(1) per step.
const { clampZoom, fitZoom, scrollAfterZoom, ZOOM_STEP } = require('./diagram-zoom');

/** `level` shows the percentage through `format(percent)`. */
function createZoomStage({ stage, level, format }) {
  let content;
  let natural;
  let zoom = 1;
  let fit = true;
  let drag;

  const isPicture = () => Boolean(content) && content.tagName === 'IMG';
  const visible = () => !stage.hidden && stage.clientWidth > 0;

  function paint() {
    if (!content) return;
    if (isPicture()) {
      content.style.width = `${natural.width * zoom}px`;
      content.style.height = `${natural.height * zoom}px`;
    } else {
      content.style.zoom = String(zoom);
    }
    level.textContent = format(Math.round(zoom * 100));
  }

  /** `focus` is the point of the viewport that stays still, the centre by default. */
  function setZoom(next, follow, focus = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }) {
    const from = zoom;
    zoom = clampZoom(next);
    fit = follow;
    paint();
    stage.scrollLeft = scrollAfterZoom(stage.scrollLeft, focus.x, from, zoom);
    stage.scrollTop = scrollAfterZoom(stage.scrollTop, focus.y, from, zoom);
  }

  /** The size of a node at zoom 1; a picture's size is given with it. */
  function measure() {
    content.style.zoom = '1';
    return { width: Math.max(1, content.scrollWidth), height: Math.max(1, content.scrollHeight) };
  }

  /** A picture fills the stage; a node is only made smaller, to its width (a long table is read by scrolling). */
  function fitNow() {
    if (!content || !visible()) return;
    const room = { width: stage.clientWidth, height: isPicture() ? stage.clientHeight : Infinity };
    if (!isPicture()) natural = measure();
    const whole = fitZoom(natural, room);
    setZoom(isPicture() ? whole : Math.min(1, whole), true);
    stage.scrollLeft = 0;
    stage.scrollTop = 0;
  }

  stage.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const box = stage.getBoundingClientRect();
    setZoom(zoom * (event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), false, { x: event.clientX - box.left, y: event.clientY - box.top });
  }, { passive: false });

  stage.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') setZoom(zoom * ZOOM_STEP, false);
    else if (event.key === '-') setZoom(zoom / ZOOM_STEP, false);
    else if (event.key === '0') fitNow();
    else if (event.key === '1') setZoom(1, false);
    else return;
    event.preventDefault();
  });

  // Dragging pans a picture only: in a drawn table or tree it selects text.
  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !isPicture()) return;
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

  // A fitted drawing follows the window; a zoom the reader chose stays. The border box, so that a scrollbar coming or going does not refit.
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (fit) fitNow(); }).observe(stage, { box: 'border-box' });

  return {
    /** Show `element` (a picture comes with its natural `size`). `keep` (a live update) holds the reader's scroll position and chosen zoom. */
    show(element, size, { keep = false } = {}) {
      const held = keep && content ? { left: stage.scrollLeft, top: stage.scrollTop } : undefined;
      const chosen = Boolean(held) && !fit;
      content = element;
      natural = size;
      stage.classList.toggle('dgv-picture', isPicture());
      stage.replaceChildren(element);
      if (chosen) paint();
      else {
        fit = true;
        fitNow();
      }
      if (!held) return;
      stage.scrollLeft = held.left;
      stage.scrollTop = held.top;
    },
    clear() {
      content = undefined;
      stage.replaceChildren();
      level.textContent = '';
    },
    /** Fit again when the stage comes into view. */
    refresh() {
      if (fit) fitNow();
    },
    zoomIn: () => setZoom(zoom * ZOOM_STEP, false),
    zoomOut: () => setZoom(zoom / ZOOM_STEP, false),
    actual: () => setZoom(1, false),
    fit: fitNow,
  };
}

module.exports = { createZoomStage };
