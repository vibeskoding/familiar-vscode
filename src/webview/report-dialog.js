'use strict';
// The Report Issue dialog, in the chat panel and in its own tab: the problem Familiar recorded, the feature, optional notes and
// screenshots (with a box to black out parts), the diagnostics and the preview of the whole issue. The host builds every text
// (src/core/report.js); this script draws, and sends nothing but what the user sees. It also turns any `[data-report]` button
// into the way in, and reports the page's own unexpected errors as catalogue codes (the host keeps no message).
const { h } = require('./dom');
const { createModal } = require('./modal');
const { closeButton } = require('./glyph');
const { FEATURES } = require('../core/report-features');
const { COPY } = require('../core/report-copy');

const PREVIEW_DELAY_MS = 200;
const MAX_FAULTS = 5;
/** The longest side of an attached image: larger ones are scaled down, which keeps the message to the host small. */
const MAX_IMAGE_SIDE = 2560;

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (all, name) => String(values[name]));

/** The page's resource address (where the extension's own files come from), for the frames of an error. */
function resourceRoot() {
  const src = document.currentScript && document.currentScript.src;
  return src ? src.replace(/\/dist\/webview\/.*$/, '') : '';
}

function mountReport({ root, post, protocol, standalone = false }) {
  const base = resourceRoot();
  let enabled = false;
  let built;
  let modal;
  let problems = [];
  let images = [];
  let previewTimer;
  let previewSeq = 0;
  let pending = {};
  let ready = false;
  let faults = 0;

  function fault(kind, stack) {
    if (!enabled || faults >= MAX_FAULTS) return;
    faults += 1;
    post('report.fault', { kind, stack: String(stack || '').slice(0, 8000), root: base });
  }
  // The browser's notice that a size observer goes on in the next frame comes as an error event with no error: nothing was thrown.
  const isThrown = (e) => Boolean(e.error) || !/^ResizeObserver loop/.test(e.message || '');
  window.addEventListener('error', (e) => { if (isThrown(e)) fault('page.error', e.error && e.error.stack); });
  window.addEventListener('unhandledrejection', (e) => fault('page.rejection', e.reason && e.reason.stack));
  window.addEventListener('familiar:fault', (e) => fault(e.detail.kind, ''));

  const form = () => ({
    problem: built.problem.value,
    feature: built.feature.value,
    notes: built.notes.value,
    include: built.include.checked,
    diagnostics: built.diagnostics.value,
  });

  const setSubmit = (on) => built.submit.setAttribute('aria-disabled', String(!on));

  /** The text on screen is no longer what would be sent: the confirmation is taken back until the new preview is shown. */
  function stale() {
    previewSeq += 1;
    built.confirm.checked = false;
    built.confirm.disabled = true;
    setSubmit(false);
  }

  function preview() {
    stale();
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      if (ready && modal.isOpen()) post('report.preview', { ...form(), images: images.length, seq: previewSeq });
    }, PREVIEW_DELAY_MS);
  }

  /** One labelled control. */
  function field(id, label, control) {
    control.id = id;
    return h('div', { class: 'rpt-field' }, h('label', { class: 'rpt-label', for: id, text: label }), control);
  }

  const button = (cls, text, onClick) => {
    const node = h('button', { type: 'button', class: `ui-btn rpt-btn ${cls}`.trim(), text });
    node.addEventListener('click', onClick);
    return node;
  };

  /** A canvas of `bitmap` on which a drag paints a black box; the box is part of the pixels that are saved. */
  function redactable(bitmap, changed) {
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = h('canvas', { class: 'rpt-canvas', width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)), role: 'img' });
    const item = { canvas, bitmap, boxes: [] };
    const paint = (extra) => {
      const g = canvas.getContext('2d');
      g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      g.fillStyle = '#000';
      for (const [x, y, w, height] of extra ? [...item.boxes, extra] : item.boxes) g.fillRect(x, y, w, height);
    };
    const point = (event) => {
      const rect = canvas.getBoundingClientRect();
      return [(event.clientX - rect.left) * (canvas.width / rect.width), (event.clientY - rect.top) * (canvas.height / rect.height)];
    };
    let start;
    const boxTo = (event) => {
      const [x, y] = point(event);
      return [Math.min(x, start[0]), Math.min(y, start[1]), Math.abs(x - start[0]), Math.abs(y - start[1])];
    };
    canvas.addEventListener('pointerdown', (event) => {
      start = point(event);
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => { if (start) paint(boxTo(event)); });
    canvas.addEventListener('pointerup', (event) => {
      if (!start) return;
      const box = boxTo(event);
      start = undefined;
      if (box[2] > 1 && box[3] > 1) item.boxes.push(box);
      paint();
      changed();
    });
    item.undo = () => {
      item.boxes.pop();
      paint();
      changed();
    };
    paint();
    return item;
  }

  function drawImages() {
    built.images.replaceChildren(...images.map((item, i) => {
      item.canvas.setAttribute('aria-label', fill(COPY.canvas, { n: i + 1 }));
      return h('li', { class: 'rpt-image' },
        h('span', { class: 'rpt-image-name', text: fill(COPY.imageName, { n: i + 1 }) }),
        item.canvas,
        h('p', { class: 'rpt-warning', text: COPY.imageCheck }),
        h('div', { class: 'rpt-row' }, button('', COPY.undoBox, item.undo), button('', COPY.remove, () => {
          images.splice(i, 1);
          drawImages();
          built.add.focus();
        })));
    }));
    built.warning.hidden = !images.length;
    preview();
  }

  async function addFiles(files) {
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      try {
        // A data URL, which the page's policy allows for pictures; the file's own name is not kept.
        const url = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        const picture = new Image();
        picture.src = url;
        await picture.decode();
        images.push(redactable(picture, preview));
      } catch {
        // Not a picture the page can read: nothing is added.
      }
    }
    drawImages();
  }

  function submit() {
    if (built.submit.getAttribute('aria-disabled') === 'true') return;
    setSubmit(false);
    post('report.submit', { ...form(), confirmed: built.confirm.checked, images: images.map((item) => item.canvas.toDataURL('image/png').split(',')[1]) });
  }

  function build() {
    const problem = h('select', { class: 'rpt-input' });
    const feature = h('select', { class: 'rpt-input' }, FEATURES.map((f) => h('option', { value: f.id, text: f.label })));
    const notes = h('textarea', { class: 'rpt-input', rows: '3' });
    const diagnostics = h('textarea', { class: 'rpt-input rpt-mono', rows: '6', spellcheck: 'false' });
    const include = h('input', { type: 'checkbox', id: 'rpt-include', checked: true });
    const confirm = h('input', { type: 'checkbox', id: 'rpt-confirm', disabled: true });
    const picker = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    const add = button('', COPY.add, () => picker.click());
    const list = h('ul', { class: 'rpt-images' });
    const warning = h('p', { class: 'rpt-warning', text: COPY.imageWarning, hidden: true });
    const text = h('pre', { class: 'rpt-preview rpt-mono', id: 'rpt-preview', tabindex: '0', 'aria-label': COPY.preview });
    const status = h('p', { class: 'rpt-status', role: 'status' });
    const clear = button('', COPY.clear, () => post('report.clear', { width: root.clientWidth }));
    const send = button('ui-btn-primary rpt-primary', COPY.submit, submit);
    // The close control of the standard's title row: an icon button named by its label (docs/ui-standard.md section 3).
    const close = closeButton({ label: COPY.close, cls: 'rpt-close' });
    close.addEventListener('click', () => modal.hide());
    const dialog = h('div', { class: 'ui-dialog rpt-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'rpt-title', tabindex: '-1' },
      h('div', { class: 'ui-head rpt-head' }, h('h2', { class: 'ui-title rpt-title', id: 'rpt-title', text: COPY.title }), close),
      h('div', { class: 'rpt-body' },
        h('p', { class: 'rpt-muted', text: COPY.intro }),
        field('rpt-problem', COPY.problem, problem),
        h('div', { class: 'rpt-row' }, clear),
        field('rpt-feature', COPY.feature, feature),
        field('rpt-notes', COPY.notes, notes),
        h('div', { class: 'rpt-field' }, h('span', { class: 'rpt-label', text: COPY.images }), h('p', { class: 'rpt-muted', text: COPY.drop }), h('div', { class: 'rpt-row' }, add), picker, warning, list),
        h('label', { class: 'rpt-check', for: 'rpt-include' }, include, h('span', { text: COPY.include })),
        field('rpt-diagnostics', COPY.diagnostics, diagnostics),
        h('div', { class: 'rpt-field' }, h('span', { class: 'rpt-label', text: COPY.preview }), text),
        h('p', { class: 'rpt-warning', text: COPY.note }),
        h('label', { class: 'rpt-check', for: 'rpt-confirm' }, confirm, h('span', { text: COPY.confirm }))),
      status,
      h('p', { class: 'rpt-warning rpt-public', text: COPY.publicNotice }),
      h('div', { class: 'ui-foot rpt-actions' }, button('', COPY.cancel, () => modal.hide()), send));
    const layer = h('div', { class: 'rpt-layer', hidden: true }, dialog);
    root.append(layer);

    problem.addEventListener('change', () => {
      const chosen = problems.find((p) => p.id === problem.value);
      if (chosen) feature.value = chosen.feature;
      preview();
    });
    for (const node of [feature, notes, diagnostics]) node.addEventListener('input', preview);
    confirm.addEventListener('change', () => setSubmit(confirm.checked));
    include.addEventListener('change', () => {
      diagnostics.disabled = !include.checked;
      preview();
    });
    picker.addEventListener('change', () => {
      addFiles([...picker.files]);
      picker.value = '';
    });
    dialog.addEventListener('paste', (event) => {
      const files = [...event.clipboardData.files];
      if (!files.length) return;
      event.preventDefault();
      addFiles(files);
    });
    dialog.addEventListener('dragover', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    dialog.addEventListener('drop', (event) => {
      event.preventDefault();
      event.stopPropagation();
      addFiles([...event.dataTransfer.files]);
    });
    built = { dialog, problem, feature, notes, diagnostics, include, confirm, add, images: list, warning, preview: text, status, submit: send };
    modal = createModal({
      root, layer, dialog,
      fallback: () => root.querySelector('#cmp-text'),
      onHide: () => { if (standalone) post('report.close'); },
    });
  }

  function open(target = {}) {
    if (!enabled) return;
    if (!built) build();
    pending = target;
    ready = false;
    images = [];
    built.notes.value = '';
    built.diagnostics.value = COPY.loading;
    built.preview.textContent = COPY.loading;
    built.status.textContent = '';
    built.include.checked = true;
    built.diagnostics.disabled = false;
    drawImages();
    modal.show();
    built.dialog.focus();
    post('report.open', { width: root.clientWidth, ...pending });
  }

  function fillProblems(msg) {
    problems = msg.problems;
    const none = h('option', { value: '', text: COPY.problemNone });
    built.problem.replaceChildren(none, ...problems.map((p) => h('option', { value: p.id, text: `${p.cause} → ${p.effect}${p.count > 1 ? ` (${p.count}×)` : ''}` })));
    built.problem.value = msg.selected;
  }

  const handlers = {
    'report.enabled': (msg) => {
      enabled = msg.on;
      document.body.dataset.report = msg.on ? 'on' : 'off';
      const item = root.querySelector('[data-item="report"]');
      if (item) item.hidden = !msg.on;
      if (!msg.on && modal) modal.hide();
    },
    'report.show': (msg) => open({ ...(msg.code ? { code: msg.code } : {}), ...(msg.feature ? { feature: msg.feature } : {}) }),
    'report.data': (msg) => {
      if (!built || !modal.isOpen()) return;
      fillProblems(msg);
      built.feature.value = msg.feature;
      built.diagnostics.value = msg.diagnostics;
      ready = true;
      preview();
    },
    // Only the answer to the newest request counts: then the screen shows exactly what Submit sends.
    'report.preview': (msg) => {
      if (!built || msg.seq !== previewSeq) return;
      built.preview.textContent = msg.text;
      built.confirm.disabled = false;
    },
    'report.done': (msg) => {
      if (!built) return;
      setSubmit(built.confirm.checked);
      const lines = [COPY[msg.state]];
      if (msg.files.length) lines.push(fill(COPY.attach, { files: msg.files.join(', ') }), fill(COPY.folder, { folder: msg.folder }));
      built.status.textContent = lines.join('\n');
    },
  };
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg && typeof msg === 'object' && msg.v === protocol && Object.prototype.hasOwnProperty.call(handlers, msg.type)) handlers[msg.type](msg);
  });

  // Any "Report" button or menu item, wherever it was drawn.
  document.addEventListener('click', (event) => {
    const from = event.target.closest && event.target.closest('[data-report]:not(body)');
    if (!from || !enabled) return;
    const feature = from.getAttribute('data-report');
    const code = from.getAttribute('data-report-code');
    open({ feature, ...(code ? { code } : {}) });
  });
}

module.exports = { mountReport };
