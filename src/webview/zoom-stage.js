'use strict';
// Zoom, fit and pan of the preview panel's stage: a scrolling box that holds one element. A picture (an <img>, sized by the script) is
// centred and zoomable: buttons, plus and minus, 0 and 1, Ctrl or Cmd with the wheel, dragged. A framed page (renderers/html) zooms as
// one by the buttons and keys; the wheel, the drag and the keys pressed over or inside the frame belong to its sandboxed document and never
// reach this script, so they work beside the page only. A drawn node (text, a table, a tree) is shown as it is, top left, and only scrolls.
// O(1) per step.
const { clampZoom, fitZoom, scrollAfterZoom, ZOOM_STEP } = require('./diagram-zoom');

/** The scrolling boxes of a drawing: the stage and, for a table or a tree, its own. */
const scrollers = (stage) => [stage, ...stage.querySelectorAll('.data-scroll')];
const scrollsOf = (stage) => scrollers(stage).map((box) => ({ left: box.scrollLeft, top: box.scrollTop }));
const restore = (stage, held) => scrollers(stage).forEach((box, i) => {
  if (!held[i]) return;
  box.scrollLeft = held[i].left;
  box.scrollTop = held[i].top;
});

/** The picture of a drawing: the element itself, or the image under the page picker of a drawing with several pages. */
const pictureOf = (element) => (element.tagName === 'IMG' ? element : element.querySelector('.rnd-paged > img'));
/** The size an image declares (the renderer sets it before the image is drawn). */
const declared = (image) => ({ width: Number(image.getAttribute('width')), height: Number(image.getAttribute('height')) });
/** What the stage zooms: `{ fit(viewport), paint(zoom) }`. Fit only makes a picture smaller, never larger than its natural size. */
const pictureSubject = (image, natural) => ({
  fit: (viewport) => Math.min(1, fitZoom(natural, viewport)),
  paint: (zoom) => {
    image.style.width = `${natural.width * zoom}px`;
    image.style.height = `${natural.height * zoom}px`;
  },
});

/** `level` shows the percentage through `format(percent)`. */
function createZoomStage({ stage, level, format }) {
  let content;
  let subject;
  let zoom = 1;
  let fit = true;
  let drag;

  let picture;
  const isPicture = () => Boolean(picture);
  const isZoomable = () => Boolean(subject);
  const visible = () => !stage.hidden && stage.clientWidth > 0;

  function paint() {
    subject.paint(zoom);
    level.textContent = format(Math.round(zoom * 100));
  }

  /** `focus` is the point of the viewport that stays still, the centre by default. */
  function setZoom(next, follow, focus = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }) {
    if (!isZoomable()) return;
    const from = zoom;
    zoom = clampZoom(next);
    fit = follow;
    paint();
    stage.scrollLeft = scrollAfterZoom(stage.scrollLeft, focus.x, from, zoom);
    stage.scrollTop = scrollAfterZoom(stage.scrollTop, focus.y, from, zoom);
  }

  function fitNow() {
    if (!isZoomable() || !visible()) return;
    setZoom(subject.fit({ width: stage.clientWidth, height: stage.clientHeight }), true);
    stage.scrollLeft = 0;
    stage.scrollTop = 0;
  }

  stage.addEventListener('wheel', (event) => {
    if ((!event.ctrlKey && !event.metaKey) || !isZoomable()) return;
    event.preventDefault();
    const box = stage.getBoundingClientRect();
    setZoom(zoom * (event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), false, { x: event.clientX - box.left, y: event.clientY - box.top });
  }, { passive: false });

  stage.addEventListener('keydown', (event) => {
    if (!isZoomable() || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') setZoom(zoom * ZOOM_STEP, false);
    else if (event.key === '-') setZoom(zoom / ZOOM_STEP, false);
    else if (event.key === '0') fitNow();
    else if (event.key === '1') setZoom(1, false);
    else return;
    event.preventDefault();
  });

  // Dragging pans what zooms only: in a drawn table or tree it selects text.
  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !isZoomable()) return;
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
    /**
     * Show `element`: a picture (with its natural `size`), a node that zooms by its own `framed` subject, or a node shown as it is.
     * `keep` (a live update) holds the reader's scroll position and chosen zoom.
     */
    show(element, size, { keep = false, framed } = {}) {
      const held = keep && content ? scrollsOf(stage) : undefined;
      const chosen = Boolean(held) && !fit;
      content = element;
      picture = pictureOf(element) || undefined;
      subject = framed || (picture && pictureSubject(picture, size || declared(picture)));
      stage.classList.toggle('dgv-picture', isPicture());
      stage.classList.toggle('dgv-framed', Boolean(framed));
      stage.replaceChildren(element);
      if (chosen && isZoomable()) paint();
      else {
        fit = true;
        level.textContent = '';
        fitNow();
      }
      if (held) restore(stage, held);
    },
    clear() {
      content = undefined;
      picture = undefined;
      subject = undefined;
      stage.replaceChildren();
      level.textContent = '';
    },
    /** Fit again when the stage comes into view. */
    refresh() {
      if (fit) fitNow();
    },
    isPicture,
    isZoomable,
    /** Another page of a drawing was put into the same element: it has its own size. */
    resized() {
      if (!picture || picture === content) return;
      subject = pictureSubject(picture, declared(picture));
      if (fit) fitNow();
      else paint();
    },
    zoomIn: () => setZoom(zoom * ZOOM_STEP, false),
    zoomOut: () => setZoom(zoom / ZOOM_STEP, false),
    actual: () => setZoom(1, false),
    fit: fitNow,
    /** The subject changed its own layout width: a fitted one is fitted again, a zoom the reader chose stays. */
    relayout() {
      if (!subject) return;
      if (fit) fitNow();
      else paint();
    },
  };
}

module.exports = { createZoomStage };
