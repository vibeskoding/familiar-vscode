'use strict';
// Mermaid diagrams (FC-TRN-26). A fenced `mermaid` block is a figure with a Preview | Source switch and one Copy button (it copies the
// source, never the picture). The diagram library (@mermaid-js/tiny, bundled, no network) is loaded by a nonce'd script on the first
// diagram only. It runs with securityLevel 'strict' and no HTML labels, one call at a time (parse first, draw second), and its SVG is
// shown as an image (a data: URL), so no style, script or link of a diagram ever reaches the page's own document. States: drawing,
// preview, error (Source selected and one line with the parser's message), gated (over 200 nodes, or this source took over 500 ms
// before: a button asks first). Zoom 1x to 8x of the fit with the + - 0 keys and Ctrl or Cmd with the wheel; arrows and a drag pan.
const { h } = require('./dom');
const { loadScript } = require('./assets');
const { svg: icon } = require('../core/panel-icons');

const MAX_NODES = 200;
/** Connections beyond which a diagram is held back, and the limits Mermaid itself enforces (a longer source or more edges is an error, not a freeze). */
const MAX_EDGES = 150;
const HARD_MAX_EDGES = 500;
const MAX_TEXT_SIZE = 10000;
/** Diagrams of one reply drawn without a click (the rest wait behind Show preview); a diagram also waits until it is on screen. */
const AUTO_PER_REPLY = 3;
/**
 * Configuration keys that a diagram's own `%%{init}%%` directive or front matter must not change: the page's choices stay. Without this a
 * diagram can switch on HTML labels (an `<img>` then asks the browser for a remote picture) or put a `url(...)` into the style.
 */
const SECURE_KEYS = Object.freeze(['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'htmlLabels', 'flowchart', 'themeCSS', 'themeVariables', 'fontFamily', 'theme', 'look', 'dompurifyConfig']);
const SLOW_MS = 500;
const MAX_ERROR_CHARS = 140;
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
const ZOOM_STEP = 1.25;
const PAN_STEP = 40;

/** The Mermaid theme for the page's colour theme kind (the `vscode-*` class of the body). */
function themeOf(body) {
  const list = body.classList;
  return list.contains('vscode-dark') || list.contains('vscode-high-contrast') ? 'dark' : 'default';
}

/** The first line of a parser message, cut to MAX_ERROR_CHARS. */
const errorLine = (error) => (String((error && error.message) || error || '').split('\n').find((l) => l.trim()) || '').trim().slice(0, MAX_ERROR_CHARS);

/** A best-effort count of the nodes of a parsed diagram from the database of its type; the line count when the type has none we know. */
function nodeCount(diagram, source) {
  const db = diagram && diagram.db;
  for (const getter of ['getVertices', 'getActors', 'getClasses', 'getStates', 'getEntities']) {
    if (db && typeof db[getter] === 'function') {
      const found = db[getter]();
      const size = found instanceof Map ? found.size : found && typeof found === 'object' ? Object.keys(found).length : 0;
      if (size) return size;
    }
  }
  return source.split('\n').filter((l) => l.trim()).length;
}

/** The number of connections of a parsed diagram when its type exposes them, else 0. */
function edgeCount(diagram) {
  const db = diagram && diagram.db;
  if (!db || typeof db.getEdges !== 'function') return 0;
  const found = db.getEdges();
  return Array.isArray(found) ? found.length : found instanceof Map ? found.size : 0;
}

/** `{ enhance(figure, key) }`: turn each `figure.diagram` made by the Markdown renderer into the interactive figure. */
function createDiagrams({ assets, nonce, t, body = document.body }) {
  let library;
  let chain = Promise.resolve();
  let counter = 0;
  const slow = new Set();
  const choices = new Map();
  const figures = new Set();

  const load = () => {
    if (!library) {
      library = loadScript(`${assets}/mermaid.js`, nonce).then(() => {
        const mermaid = globalThis.mermaid;
        if (!mermaid) throw new Error('diagram library missing');
        return mermaid;
      });
      library.catch(() => { library = undefined; });
    }
    return library;
  };

  /** Draw `source`: parse first, then draw; calls are serialised. Resolves `{ url }` or `{ gated, nodes }`, rejects with the parser's error. */
  const draw = (source, force) => {
    const run = async () => {
      const mermaid = await load();
      mermaid.initialize({
        startOnLoad: false, securityLevel: 'strict', htmlLabels: false, flowchart: { htmlLabels: false }, theme: themeOf(body), fontFamily: 'sans-serif',
        maxTextSize: MAX_TEXT_SIZE, maxEdges: HARD_MAX_EDGES, secure: [...SECURE_KEYS],
      });
      await mermaid.parse(source);
      const diagram = mermaid.mermaidAPI && mermaid.mermaidAPI.getDiagramFromText ? await mermaid.mermaidAPI.getDiagramFromText(source) : undefined;
      const nodes = nodeCount(diagram, source);
      const edges = edgeCount(diagram);
      if (!force && (nodes > MAX_NODES || edges > MAX_EDGES || slow.has(source))) return { gated: true, nodes, edges };
      const start = performance.now();
      const { svg } = await mermaid.render(`familiar-diagram-${counter += 1}`, source);
      if (performance.now() - start > SLOW_MS) slow.add(source);
      return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` };
    };
    const result = chain.then(run, run);
    chain = result.then(() => undefined, () => undefined);
    return result;
  };

  function enhance(figure, key, ordinal = 0) {
    const pre = figure.querySelector('.diagram-source');
    const source = pre.textContent;
    const view = { choice: choices.get(key) || 'preview', zoom: 1, drawn: false };
    const previewBtn = h('button', { type: 'button', class: 'seg', 'data-seg': 'preview', 'aria-pressed': 'true', text: t('code.mermaid.preview') });
    const sourceBtn = h('button', { type: 'button', class: 'seg', 'data-seg': 'source', 'aria-pressed': 'false', text: t('code.mermaid.source') });
    const copyBtn = h('button', { type: 'button', class: 'icon-button', 'data-act': 'diagram-copy', 'aria-label': t('code.copy'), title: t('code.copy') });
    copyBtn.innerHTML = icon('copy');
    const head = h('div', { class: 'diagram-head' }, h('div', { class: 'segments', role: 'group', 'aria-label': t('code.mermaid.aria') }, previewBtn, sourceBtn), copyBtn);
    const status = h('div', { class: 'diagram-status', role: 'status' });
    const box = h('div', { class: 'diagram-box', tabindex: '0', role: 'img', 'aria-label': t('code.mermaid.aria') });
    const showBtn = h('button', { type: 'button', class: 'link-button', text: t('code.mermaid.show') });
    figure.prepend(head, status, box);
    figure.dataset.view = view.choice;
    figures.add(figure);

    const select = (choice) => {
      view.choice = choice;
      choices.set(key, choice);
      figure.dataset.view = choice;
      previewBtn.setAttribute('aria-pressed', String(choice === 'preview'));
      sourceBtn.setAttribute('aria-pressed', String(choice === 'source'));
    };
    const setError = (message) => {
      status.textContent = t('code.mermaid.error', { message });
      status.dataset.state = 'error';
    };
    const zoomTo = (zoom) => {
      view.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
      const img = box.querySelector('img');
      if (img) img.style.width = view.zoom > MIN_ZOOM ? `${view.zoom * 100}%` : '';
      box.toggleAttribute('data-zoomed', view.zoom > MIN_ZOOM);
      box.dataset.zoom = String(view.zoom);
    };
    const show = (result) => {
      box.replaceChildren(h('img', { alt: '', draggable: 'false', src: result.url }));
      status.textContent = '';
      status.dataset.state = '';
      view.drawn = true;
      zoomTo(1);
    };
    const hold = (message) => {
      status.textContent = message;
      status.dataset.state = 'gated';
      status.append(' ', showBtn);
    };
    const start = (force) => {
      if (!force && ordinal >= AUTO_PER_REPLY) {
        hold(t('code.mermaid.many'));
        return;
      }
      status.textContent = t('code.mermaid.drawing');
      status.dataset.state = 'drawing';
      draw(source, force).then((result) => {
        if (!figure.isConnected) return;
        if (result.gated) {
          hold(result.edges > MAX_EDGES && result.nodes <= MAX_NODES ? t('code.mermaid.dense', { n: result.edges }) : t('code.mermaid.large', { n: result.nodes }));
        } else {
          show(result);
        }
      }, (error) => {
        if (!figure.isConnected) return;
        select('source');
        setError(errorLine(error));
      });
    };
    figure.draw = () => start(false);
    figure.redraw = () => {
      if (view.drawn && view.choice === 'preview') start(false);
      else view.drawn = false;
    };

    head.addEventListener('click', (event) => {
      const seg = event.target.closest('[data-seg]');
      if (!seg) return;
      select(seg.dataset.seg);
      if (seg.dataset.seg === 'preview' && !view.drawn && status.dataset.state !== 'error' && status.dataset.state !== 'gated') start(false);
    });
    showBtn.addEventListener('click', () => start(true));
    box.addEventListener('keydown', (event) => {
      const pan = { ArrowLeft: [-PAN_STEP, 0], ArrowRight: [PAN_STEP, 0], ArrowUp: [0, -PAN_STEP], ArrowDown: [0, PAN_STEP] }[event.key];
      if (event.key === '+' || event.key === '=') zoomTo(view.zoom * ZOOM_STEP);
      else if (event.key === '-') zoomTo(view.zoom / ZOOM_STEP);
      else if (event.key === '0') zoomTo(1);
      else if (pan && view.zoom > 1) box.scrollBy(pan[0], pan[1]);
      else return;
      event.preventDefault();
    });
    box.addEventListener('wheel', (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(view.zoom * (event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP));
    }, { passive: false });
    let drag;
    box.addEventListener('pointerdown', (event) => {
      if (view.zoom > 1) drag = { x: event.clientX, y: event.clientY };
    });
    box.addEventListener('pointermove', (event) => {
      if (!drag) return;
      box.scrollBy(drag.x - event.clientX, drag.y - event.clientY);
      drag = { x: event.clientX, y: event.clientY };
    });
    for (const end of ['pointerup', 'pointercancel', 'pointerleave']) box.addEventListener(end, () => { drag = undefined; });

    select(view.choice);
    view.drawn = false;
    // Drawing waits until the figure is on screen: a reply of many diagrams costs nothing until they are read.
    if (view.choice === 'preview') whenVisible(figure, () => start(false));
    figure.source = source;
  }

  const visible = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      visible.unobserve(entry.target);
      const run = entry.target.__whenVisible;
      entry.target.__whenVisible = undefined;
      if (run && entry.target.isConnected) run();
    }
  }) : undefined;

  /** Run `run` when `figure` is first on screen (at once without an IntersectionObserver). */
  function whenVisible(figure, run) {
    if (!visible) {
      run();
      return;
    }
    figure.__whenVisible = run;
    visible.observe(figure);
  }

  /** Redraw every diagram on screen after a colour theme change (and only then). */
  function themeChanged() {
    for (const figure of figures) {
      if (!figure.isConnected) figures.delete(figure);
      else if (figure.redraw) figure.redraw();
    }
  }

  return { enhance, themeChanged, draw };
}

module.exports = { createDiagrams, themeOf, errorLine, nodeCount, edgeCount, MAX_NODES, MAX_EDGES, AUTO_PER_REPLY, SECURE_KEYS, SLOW_MS, MAX_ERROR_CHARS };
