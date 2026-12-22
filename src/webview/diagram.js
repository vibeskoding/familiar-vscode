'use strict';
// Mermaid diagrams (FC-TRN-26, restyled to the reference's box). A fenced `mermaid` block is a rounded box with three actions at its top
// right: "Show source" (a link that toggles the drawing and the source text in the same box, and says "Show diagram" while the source is
// shown), Expand (opens the drawing in a separate panel, see `vscode/panel-diagram.js`) and Copy (the source, never the picture). The diagram
// library (@mermaid-js/tiny, bundled, no network) is loaded by a nonce'd script on the first diagram only. It runs with securityLevel
// 'strict' and no HTML labels, and its SVG is shown as an image (a data: URL), so no style, script or link of a diagram ever reaches the
// page's own document. The theme comes from one function of the design tokens (`diagram-theme.js`).
// Timing: a diagram is drawn only when it is on screen and the browser is idle, one at a time, with a yield to the browser between two, so a
// long transcript paints first and a very large diagram never delays a click; there is no size limit (the library's own limits are lifted).
// A fence that is still open (the reply is streaming) shows its source and is drawn once, after it closes (a new figure). A diagram that
// does not parse shows its source and one line with the parser's message.
const { h } = require('./dom');
const { loadScript } = require('./assets');
const { svg: icon } = require('../core/panel-icons');
const { themeVariables, themeCss, diagramLayout, tokenReader } = require('./diagram-theme');
const { naturalSize } = require('./diagram-zoom');

/** Configuration keys that a diagram's own `%%{init}%%` directive or front matter must not change: the page's choices stay. */
const SECURE_KEYS = Object.freeze(['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'htmlLabels', 'flowchart', 'sequence', 'themeCSS', 'themeVariables', 'fontFamily', 'theme', 'look', 'dompurifyConfig']);
const MAX_ERROR_CHARS = 140;
/** Drawings kept for a re-render of the same source in the same theme (a transcript row scrolled out and back): a memory bound, each can be megabytes. */
const CACHE_ENTRIES = 24;
/** The page's colour theme kind as the library's `darkMode` flag (the `vscode-*` class of the body). */
function isDark(body) {
  const list = body.classList;
  return list.contains('vscode-dark') || list.contains('vscode-high-contrast');
}

/** The first line of a parser message, cut to MAX_ERROR_CHARS. */
const errorLine = (error) => (String((error && error.message) || error || '').split('\n').find((l) => l.trim()) || '').trim().slice(0, MAX_ERROR_CHARS);

/** Let the browser paint and answer input before the next job: a macrotask, so a click between two drawings is handled first. */
const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Run `fn` when the browser is idle (soon at the latest). */
const whenIdle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 500 }) : setTimeout(fn, 0));

/** `{ enhance(figure, key), themeChanged() }` (`resized()` tells the list that a drawing changed a row's height): turn each `figure.diagram` made by the Markdown renderer into the interactive box. */
function createDiagrams({ assets, nonce, t, post, resized = () => {}, body = document.body }) {
  let library;
  let chain = Promise.resolve();
  let counter = 0;
  const choices = new Map();
  const figures = new Set();
  const cache = new Map();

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

  /** Draw `source`: calls are serialised and each yields to the browser first. Resolves the data URL, rejects with the parser's error. */
  const draw = (source) => {
    const run = async () => {
      await yieldToBrowser();
      const read = tokenReader(body);
      const variables = themeVariables(read, isDark(body));
      const css = themeCss(read);
      const layout = diagramLayout(read);
      const key = `${JSON.stringify(variables)}\n${css}\n${JSON.stringify(layout)}\n${source}`;
      if (cache.has(key)) {
        const url = cache.get(key);
        cache.delete(key);
        cache.set(key, url);
        return url;
      }
      const mermaid = await load();
      mermaid.initialize({
        startOnLoad: false, securityLevel: 'strict', look: 'classic', htmlLabels: false, flowchart: { htmlLabels: false, ...layout.flowchart }, sequence: layout.sequence, theme: 'base', themeVariables: variables, themeCSS: css,
        fontFamily: variables.fontFamily, maxTextSize: Number.MAX_SAFE_INTEGER, maxEdges: Number.MAX_SAFE_INTEGER, secure: [...SECURE_KEYS],
      });
      await mermaid.parse(source);
      await yieldToBrowser();
      const { svg } = await mermaid.render(`familiar-diagram-${counter += 1}`, source);
      const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      cache.set(key, url);
      if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value);
      return url;
    };
    const result = chain.then(run, run);
    chain = result.then(() => undefined, () => undefined);
    return result;
  };

  function enhance(figure, key) {
    const source = figure.querySelector('.diagram-source').textContent;
    const streaming = figure.hasAttribute('data-open');
    const view = { choice: streaming ? 'source' : choices.get(key) || 'preview', url: undefined, drawing: false, failed: false };
    const mk = (act, name, glyph) => {
      const button = h('button', { type: 'button', class: 'icon-button diagram-icon', 'data-act': act, 'aria-label': t(name), title: t(name) });
      button.innerHTML = icon(glyph);
      return button;
    };
    const toggle = h('button', { type: 'button', class: 'link-button diagram-toggle' });
    const expand = mk(undefined, 'code.mermaid.expand', 'expand');
    const copyBtn = mk('diagram-copy', 'code.mermaid.copy', 'copy-sheets');
    expand.hidden = true;
    const actions = h('div', { class: 'diagram-actions' }, toggle, expand, copyBtn);
    const status = h('div', { class: 'diagram-status', role: 'status' });
    const box = h('div', { class: 'diagram-box', tabindex: '0', role: 'img', 'aria-label': t('code.mermaid.aria') });
    figure.prepend(actions, status, box);
    figures.add(figure);

    const select = (choice) => {
      view.choice = choice;
      if (!streaming) choices.set(key, choice);
      figure.dataset.view = choice;
      toggle.textContent = t(choice === 'source' ? 'code.mermaid.showDiagram' : 'code.mermaid.showSource');
      expand.hidden = !view.url;
    };
    const setStatus = (state, message) => {
      status.textContent = message || '';
      status.dataset.state = state || '';
    };
    const show = (url) => {
      const size = naturalSize(url);
      box.replaceChildren(h('img', { alt: '', draggable: 'false', src: url, width: size && Math.round(size.width), height: size && Math.round(size.height) }));
      view.url = url;
      view.failed = false;
      setStatus('');
      expand.hidden = false;
      resized();
    };
    const start = () => {
      if (view.drawing || streaming) return;
      view.drawing = true;
      setStatus('drawing', t('code.mermaid.drawing'));
      draw(source).then((url) => {
        view.drawing = false;
        if (figure.isConnected) show(url);
      }, (error) => {
        view.drawing = false;
        if (!figure.isConnected) return;
        view.failed = true;
        select('source');
        setStatus('error', t('code.mermaid.error', { message: errorLine(error) }));
        resized();
      });
    };
    const open = () => {
      if (view.url) post('diagram.open', { url: view.url, source });
    };
    figure.draw = start;
    figure.redraw = () => {
      if (!view.url) return;
      view.url = undefined;
      if (view.choice === 'preview') start();
    };
    figure.source = source;

    toggle.addEventListener('click', () => {
      select(view.choice === 'source' ? 'preview' : 'source');
      if (view.choice === 'preview' && !view.url && !view.failed) start();
      resized();
    });
    expand.addEventListener('click', open);
    box.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      open();
    });

    select(view.choice);
    // Nothing is drawn while the reply streams (the source is shown), nor before the figure is on screen and the browser idle.
    if (!streaming && view.choice === 'preview') whenVisible(figure, start);
  }

  const visible = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      visible.unobserve(entry.target);
      const run = entry.target.__whenVisible;
      entry.target.__whenVisible = undefined;
      if (run && entry.target.isConnected) whenIdle(() => { if (entry.target.isConnected) run(); });
    }
  }) : undefined;

  /** Run `run` when `figure` is first on screen and the browser idle (at once, but not before the first paint, without an IntersectionObserver). */
  function whenVisible(figure, run) {
    if (!visible) {
      whenIdle(run);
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

module.exports = { createDiagrams, isDark, errorLine, naturalSize, SECURE_KEYS, MAX_ERROR_CHARS, CACHE_ENTRIES };
