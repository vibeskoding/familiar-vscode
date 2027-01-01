'use strict';
// The one list of formats of the chat page: detect -> render -> fallback (the escaped source). docs/rendering.md says how to add one.
// A format is a folder with `index.js`: `{ name, detect?, trust, fence?, markdown?, preview?, page? }`. Nobody edits this file to
// change a format that is listed here.
const { detect, langOf } = require('./detect');
const { normalise } = require('./detect-input');
const { createShell, shellFigure } = require('./shell');
const { createQueue } = require('./queue');
const { createFullView } = require('./full-view');
const { loadScript } = require('../assets');

/** In page order: code is coloured before the diff snippets and the previews are made. */
const FORMATS = [
  require('./code'), require('./diff'), require('./mermaid'), require('./math'), require('./tool-images'), require('./images'),
  require('./ansi'), require('./data'), require('./alerts'), require('./notebook'), require('./graphviz'), require('./drawio'),
  require('./excalidraw'), require('./html'), require('./document'),
];

/** `{ format, kind }` of a detection input, or undefined when no format claims it. O(formats). */
function formatFor(input, formats = FORMATS) {
  const { kind } = detect(input);
  if (kind === 'source') return undefined;
  const clean = normalise(input);
  const format = formats.find((f) => f.detect && (f.detect(clean) || {}).kind === kind);
  return format && { format, kind };
}

/**
 * The HTML of one fenced block: a format that claims it by its words or content alone (`claim`: a document), else the format detection
 * finds (its own `fence`, else its preview shell), else undefined (the caller draws the code box). `ctx`: `{ text, lang, info, raw, closed,
 * nested, verbatim, files, t, escapeHtml }` with `lang` normalised. With `verbatim` (a plan) only a format
 * that says `verbatim: true` (it shows every character of its source) draws; every other one is refused by default. A pure string function (runs in Node too).
 */
function fenceHtml(ctx, formats = FORMATS) {
  for (const format of formats) {
    const claimed = format.claim && (!ctx.verbatim || format.verbatim) ? format.claim(ctx) : undefined;
    if (claimed !== undefined && claimed !== null) return claimed;
  }
  if (!ctx.lang) return undefined;
  const found = formatFor({ lang: ctx.lang, head: ctx.text }, formats);
  if (!found) return undefined;
  const { format, kind } = found;
  if (ctx.verbatim && !format.verbatim) return undefined;
  if (format.fence) return format.fence({ ...ctx, kind });
  if (!format.preview || format.trust === 'never') return undefined;
  return shellFigure({ ...ctx, kind, format: format.name, prefix: format.preview.prefix, editable: format.preview.editable });
}

/** The marked extensions of the formats that read Markdown syntax (math, alerts, reply images): see docs/rendering.md. */
const markdownExtensions = (ctx, formats = FORMATS) => formats.filter((f) => f.markdown).map((f) => f.markdown(ctx));

/** The key under which a preview's Source/Preview choice is remembered. */
const keyOf = (item, ordinal) => `${item.id || item.i}:${ordinal}`;

/**
 * The page side. `env`: `{ t, post, assets, nonce, resized(), colour(codeElement, langWord), copySource(button) }`; this adds `queue`, `fullView` and
 * `loadAsset(file)` (a script of dist/webview, loaded once on first use). Returns `{ enhance(node, item), themeChanged(), actions,
 * message(msg), dispose() }`.
 */
function createPage(env, formats = FORMATS) {
  const full = { ...env, queue: createQueue(), loadAsset: (file) => loadScript(`${env.assets}/${file}`, env.nonce) };
  full.fullView = createFullView(full);
  const actions = {};
  const pages = formats.map((format) => {
    const own = format.page ? format.page(full) : {};
    const shell = format.preview ? createShell({ spec: format.preview, trust: format.trust, env: full }) : undefined;
    const selector = format.preview && (format.preview.prefix ? `figure.${format.preview.prefix}` : `figure.rnd[data-format="${format.name}"]`);
    if (shell) actions[`${format.preview.prefix || 'render'}-copy`] = (target) => env.copySource(target);
    Object.assign(actions, own.actions);
    return { format, own, shell, selector };
  });

  function enhance(node, item) {
    for (const { format, own, shell, selector } of pages) {
      if (own.enhance) own.enhance(node, item);
      if (!shell) continue;
      let ordinal = 0;
      for (const figure of node.querySelectorAll(selector)) {
        shell.enhance(figure, keyOf(item, ordinal));
        ordinal += 1;
      }
    }
    return node;
  }

  return {
    enhance,
    actions,
    themeChanged: () => pages.forEach(({ own, shell }) => {
      if (shell) shell.themeChanged();
      if (own.themeChanged) own.themeChanged();
    }),
    /** A host message no other handler of the page knows: offered to the formats (`page().messages[type]`). */
    message: (msg) => pages.forEach(({ own }) => {
      if (own.messages && Object.prototype.hasOwnProperty.call(own.messages, msg.type)) own.messages[msg.type](msg);
    }),
    dispose: () => pages.forEach(({ own }) => own.dispose && own.dispose()),
  };
}

module.exports = { FORMATS, formatFor, fenceHtml, markdownExtensions, createPage, detect, langOf };
