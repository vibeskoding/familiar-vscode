'use strict';
// The "Source | Preview" box every drawn format shares: the source text as escaped code, and the actions at its top right: a link that
// switches between source and preview, Wrap (source view only, on by default), "full view" and Copy (of the source, never the picture). A format gives only `render`; this file
// does the timing (queue.js), the states (source, drawing, drawn, error with the source), the remembered choice and the theme redraw.
// What `render` returns is either `{ url }`, a `data:image/` address shown in an <img> (no script or style of the content runs), or
// `{ node }`, an element the format built from text nodes. Nothing else reaches the page.
const { COPY: REPORT } = require('../../core/report-copy');
const { h, markup } = require('../dom');
const { svg: icon } = require('../../core/panel-icons');
const { prepareSource, sourceWord } = require('../source-view');
const { visibleText } = require('../../core/visible-text');
const { fenceInfo } = require('../../core/code-language');
const { codeBox, writtenText } = require('./code');

const MAX_ERROR_CHARS = 140;
const IMAGE_DATA = /^data:image\//;

/** The first line of a failure message, cut to MAX_ERROR_CHARS. */
const errorLine = (error) => (String((error && error.message) || error || '').split('\n').find((l) => l.trim()) || '').trim().slice(0, MAX_ERROR_CHARS);

/**
 * The placeholder Markdown makes for a fence of a format: the source, shown until (and whenever) there is no preview. An `editable` format's
 * source is a code box, so it keeps the file-name link, the sticky header and the chunked layout of a large block.
 */
function shellFigure({ text, lang, info, closed, prefix, format, kind, editable, files, t, escapeHtml }) {
  if (editable) {
    const named = fenceInfo(info);
    return codeBox({ text, lang: named.language, file: named.file, files, drawn: { format, kind, closed }, t, escapeHtml });
  }
  const name = prefix || 'rnd';
  const data = prefix ? '' : ` data-format="${format}" data-kind="${kind}"`;
  return `<figure class="${name}" data-lang="${escapeHtml(lang || '')}"${data}${closed ? '' : ' data-open'}><pre class="${name}-source"><code>${escapeHtml(text)}</code></pre></figure>\n`;
}

/** The classes of a part of the box: the shared `rnd-` class the styles use, and the format's own when it has a prefix (mermaid: `diagram`). */
const classNames = (prefix, part) => (prefix ? `rnd-${part} ${prefix}-${part}` : `rnd-${part}`);

/**
 * `{ enhance(figure, key), themeChanged() }` for one format. `spec`: `render(source, { width, kind, env })` (async), `strings` (copy keys
 * `aria`, `showPreview`, `showSource`, `drawing`, `error`, `expand`, `copy`; defaults are the generic ones), `prefix` (class prefix),
 * `themed` (redraw on a colour theme change), `onDemand(source)`
 * (true for a source whose drawing would hold the page: it starts at the source and a button, `strings.draw`, draws it), `mark` (an icon that, with `strings.aria`, stands in the header while the drawing is shown), `open(result, source)` (replaces the preview panel as the full view), `role` of the preview box,
 * `editable` (the block's source view is the code box itself, with its own buttons: webview/code-block.js).
 * `trust` 'click' starts at the source and renders only on request; 'never' offers no preview.
 */
function createShell({ spec, trust = 'inline', env }) {
  const { t, queue, resized } = env;
  const { prefix, render, themed = false, open: openFull, role = 'group', onDemand = () => false, editable = false, mark } = spec;
  const strings = {
    aria: 'render.preview', showPreview: 'render.showPreview', showSource: 'render.showSource', drawing: 'render.drawing', draw: 'render.showPreview', error: 'render.error', expand: 'render.expand', copy: 'render.copy', ...spec.strings,
  };
  const choices = new Map();
  const figures = new Set();
  // The block the preview panel was last asked to show, so that a changed source follows it there.
  let opened;

  const button = (name, glyph, act) => {
    const el = h('button', { type: 'button', class: `icon-button ${classNames(prefix, 'icon')}`, 'data-act': act, 'aria-label': t(name), title: t(name) });
    return markup(el, icon(glyph));
  };

  /** The source view of a figure this file made: numbered, coloured, credentials and control characters hidden. */
  function prepare(figure, sourceEl, source) {
    sourceEl.classList.add('rnd-source');
    const code = sourceEl.querySelector('code');
    if (!code) return;
    // Control characters as tokens: they are seen, and Chrome takes seconds to lay out thousands of them as themselves. Copy keeps the source.
    prepareSource(code, visibleText(source));
    if (env.colour && !onDemand(source)) env.colour(code, sourceWord(figure.dataset.kind, figure.dataset.lang));
  }

  /** The header of a figure this file made, and the buttons it gives back. */
  function header(figure) {
    // The header row of every code surface (docs/ui-standard.md section 7): what the block is at the left, the actions at the right.
    const label = h('span', { class: `code-lang ${classNames(prefix, 'lang')}`, text: figure.dataset.lang || figure.dataset.format || prefix || '' });
    const copy = button(strings.copy, 'copy-sheets', `${prefix || 'render'}-copy`);
    const row = h('div', { class: classNames(prefix, 'actions') }, label, copy);
    figure.prepend(row);
    return { row, before: copy };
  }

  function enhance(figure, key) {
    const sourceEl = figure.querySelector('pre');
    const source = editable ? writtenText(sourceEl.querySelector('code')) : sourceEl.textContent;
    const block = { key: `${figure.dataset.format || prefix}:${key}`, lang: figure.dataset.lang || '', source };
    if (opened && opened.key === block.key && opened.source !== source) {
      opened = block;
      env.post('preview.update', { key: block.key, source });
    }
    const streaming = figure.hasAttribute('data-open');
    const remembered = choices.get(key);
    const later = onDemand(source);
    const view = { choice: remembered || (streaming || later || trust !== 'inline' ? 'source' : 'preview'), result: undefined, drawing: false, failed: false };
    if (streaming) view.choice = 'source';
    const toggle = h('button', { type: 'button', class: `link-button ${classNames(prefix, 'toggle')}` });
    // Made when the source view is first shown (a preview always follows the width of its box, so it has none and stays small). The click is
    // handled with the code blocks' (webview/code-block.js).
    let wrap;
    const expand = button(strings.expand, 'expand');
    expand.hidden = true;
    // A block that is still being written has nothing to draw yet.
    toggle.hidden = trust === 'never' || streaming;
    const status = h('div', { class: classNames(prefix, 'status'), role: 'status' });
    const box = h('div', { class: classNames(prefix, 'box'), tabindex: '0', role, 'aria-label': t(strings.aria) });
    figure.classList.add('rnd', 'wrap');
    if (editable) {
      const actions = figure.querySelector(':scope > .code-head > .code-actions');
      actions.prepend(toggle, expand);
      if (mark) {
        const badge = markup(h('span', { class: 'rnd-mark' }), icon(mark));
        badge.append(t(strings.aria));
        figure.querySelector(':scope > .code-head > .code-lang').after(badge);
      }
      figure.querySelector(':scope > .code-head').after(status, box);
    } else {
      prepare(figure, sourceEl, source);
      const { row, before } = header(figure);
      before.before(toggle, expand);
      row.after(status, box);
    }
    figures.add(figure);

    const select = (choice) => {
      view.choice = choice;
      if (!streaming) choices.set(key, choice);
      figure.dataset.view = choice;
      if (choice === 'source' && !wrap && !editable) {
        wrap = button('code.wrap', 'wrap');
        wrap.classList.add('code-wrap');
        wrap.dataset.code = 'wrap';
        wrap.setAttribute('aria-pressed', 'true');
        expand.before(wrap);
        if (env.restoreCode) env.restoreCode(figure, block.key);
      }
      if (wrap) wrap.hidden = choice !== 'source';
      const offer = later && !view.result ? strings.draw : strings.showPreview;
      toggle.textContent = t(choice === 'source' ? offer : strings.showSource);
      expand.hidden = !view.result;
    };
    const setStatus = (state, message) => {
      status.textContent = message || '';
      status.dataset.state = state || '';
    };
    const show = (result) => {
      if (result.url !== undefined && !IMAGE_DATA.test(result.url)) throw new Error('a preview address must be image data');
      const size = result.url !== undefined && spec.size ? spec.size(result.url) : undefined;
      box.replaceChildren(result.url !== undefined ? h('img', { alt: '', draggable: 'false', src: result.url, width: size && Math.round(size.width), height: size && Math.round(size.height) }) : result.node);
      view.result = result;
      view.failed = false;
      setStatus('');
      expand.hidden = false;
      resized();
    };
    const fail = (error) => {
      view.failed = true;
      select('source');
      setStatus('error', t(strings.error, { message: errorLine(error) }));
      if (figure.dataset.format === 'mermaid') {
        status.append(h('button', { type: 'button', class: 'mini-button report-link', 'data-report': 'transcript', 'data-report-code': 'diagram.failed', 'aria-label': REPORT.reportLabel }));
        window.dispatchEvent(new CustomEvent('familiar:fault', { detail: { kind: 'diagram.failed' } }));
      }
      resized();
    };
    const start = () => {
      if (view.drawing || streaming || trust === 'never') return;
      view.drawing = true;
      setStatus('drawing', t(strings.drawing));
      queue.run(() => (figure.isConnected ? render(source, { width: figure.clientWidth, kind: figure.dataset.kind, env }) : undefined)).then((result) => {
        view.drawing = false;
        if (result && figure.isConnected) show(result);
      }).catch((error) => {
        view.drawing = false;
        if (figure.isConnected) fail(error);
      });
    };
    const openView = () => {
      if (!view.result) return;
      if (openFull) openFull(view.result, source, env);
      else {
        opened = block;
        env.post('preview.open', block);
      }
    };
    figure.draw = start;
    figure.redraw = () => {
      if (!view.result) return;
      view.result = undefined;
      if (view.choice === 'preview') start();
    };
    figure.source = source;

    toggle.addEventListener('click', () => {
      select(view.choice === 'source' ? 'preview' : 'source');
      if (view.choice === 'preview' && !view.result && !view.failed) start();
      resized();
    });
    expand.addEventListener('click', openView);
    box.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.target !== box) return;
      event.preventDefault();
      openView();
    });

    select(view.choice);
    // Nothing is drawn while the reply streams (the source is shown), nor before the figure is on screen and the browser idle.
    if (!streaming && view.choice === 'preview') queue.whenVisible(figure, start);
  }

  /** Redraw every preview on screen after a colour theme change (and only then). */
  function themeChanged() {
    for (const figure of figures) {
      if (!figure.isConnected) figures.delete(figure);
      else if (themed && figure.redraw) figure.redraw();
    }
  }

  return { enhance, themeChanged };
}

module.exports = { createShell, shellFigure, errorLine, MAX_ERROR_CHARS };
