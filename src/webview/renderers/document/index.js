'use strict';
// Rich text in a fence (an email, a letter, Markdown, prose) as a document card: the rendered preview in the body font by default, the source on
// request (webview/code-block.js), Copy as formatted text with a menu of the other formats (webview/block-copy.js). The card is plain markup of
// the Markdown renderer, so every surface that draws Markdown shows it. A document inside a document stays a code box, so the preview never
// recurses. Raw HTML stays text, as everywhere in the renderer. O(length).
const { svg } = require('../../../core/panel-icons');
const { documentKind } = require('./detect');

/** The inner renderers, per copy lookup: one with line breaks kept (messages), one for Markdown. */
const renderers = new WeakMap();

/** The renderer of a card's preview. */
function previewRenderer(t, files, breaks, verbatim) {
  if (!renderers.has(t)) renderers.set(t, new Map());
  const known = renderers.get(t);
  const key = `${Boolean(breaks)}:${Boolean(verbatim)}`;
  // Required here: markdown.js itself requires the registry, which requires this file.
  if (!known.has(key)) known.set(key, require('../../markdown').createRenderer(t, { files, breaks, verbatim, nested: true }));
  return known.get(key);
}

/** The HTML of the card of a closed fence that is a document, else undefined (the block is drawn as code). */
function claim({ text, lang, info, closed, nested, verbatim, files, t, escapeHtml }) {
  const kind = closed && !nested ? documentKind({ lang, info, text }) : undefined;
  if (!kind) return undefined;
  const button = (cls, attrs, key, icon) => `<button type="button" class="icon-button ${cls}" ${attrs} aria-label="${escapeHtml(t(key))}" title="${escapeHtml(t(key))}">${icon}</button>`;
  const actions = `<button type="button" class="link-button doc-view" data-code="view">${escapeHtml(t('render.showSource'))}</button>`
    + button('code-wrap', 'data-code="wrap" aria-pressed="true"', 'code.wrap', svg('wrap'))
    + button('doc-copy', 'data-act="doc-copy"', 'trn.copyFormatted', svg('copy'))
    + button('copy-more', 'data-act="copy-menu" aria-haspopup="menu" aria-expanded="false"', 'trn.copyOptions', svg('chevron-down'));
  // A message keeps its line breaks (a signature is not one paragraph); Markdown follows the Markdown rules.
  const preview = previewRenderer(t, files, kind !== 'markdown', verbatim)(text);
  return `<figure class="doc wrap" data-lang="${escapeHtml(lang || '')}" data-doc="${kind}" data-view="preview">`
    + `<figcaption class="code-head"><span class="code-lang">${escapeHtml(lang || kind)}</span><span class="code-actions">${actions}</span></figcaption>`
    + `<div class="md doc-preview">${preview}</div><pre class="code-body doc-source" tabindex="0"><code>${escapeHtml(text)}</code></pre></figure>\n`;
}

module.exports = {
  name: 'document',
  trust: 'inline',
  claim,
  page: ({ colour, restoreCode }) => ({
    enhance(node, item) {
      let card = 0;
      for (const figure of node.querySelectorAll('figure.doc')) {
        if (restoreCode) restoreCode(figure, `${item.id || item.i}:doc${card++}`);
        if (figure.dataset.doc === 'markdown') colour(figure.querySelector('.doc-source code'), 'markdown');
      }
    },
  }),
};
