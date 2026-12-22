'use strict';
// The fallback of every fence: the escaped source in a code box with a header (language or file name; Copy, Wrap, Open in editor), wrapped
// unless the reader switches that off, coloured later on the page. Also the code boxes other formats' replies hold. The buttons, and "Show more"
// on a block taller than CODE_LINES drawn lines, are webview/code-block.js.
const { svg } = require('../../../core/panel-icons');
const { pathOf } = require('../../../core/path-scan');

/** Drawn lines a code block shows before "Show more" (the stylesheet's `--familiar-tx-code-collapse-lines` holds the same number). */
const CODE_LINES = 10;
/** A block longer than this is laid out in chunks of lines, so that only those near the view cost a layout (`.code-chunk` in transcript.css). */
const HUGE_CHARS = 40000;
const CHUNK_CHARS = 4000;
const LINE_PX = 20;

/** `text` cut at line ends into pieces of about CHUNK_CHARS (a longer line is its own piece). O(length). */
function chunks(text) {
  const out = [];
  let from = 0;
  while (from < text.length) {
    const line = text.indexOf('\n', from + CHUNK_CHARS);
    const end = line < 0 ? text.length : line + 1;
    out.push(text.slice(from, end));
    from = end;
  }
  return out;
}

/**
 * The HTML of the code box. `file`: the file name the fence gave, a path link when `files` (file-links.js) is there. `digest`: the block may
 * become a decision card (digest-card.js). O(length).
 */
function codeBox({ text, lang, file, files, digest, t, escapeHtml }) {
  const button = (cls, attrs, key, icon) => `<button type="button" class="icon-button ${cls}" ${attrs} aria-label="${escapeHtml(t(key))}" title="${escapeHtml(t(key))}">${icon}</button>`;
  const hit = file && files ? pathOf(file) : undefined;
  const label = `<span class="code-lang">${hit ? files.html(hit, file, false) : escapeHtml(file || lang)}</span>`;
  const actions = button('code-copy', 'data-act="code-copy"', 'code.copy', svg('copy')) + button('code-wrap', 'data-code="wrap" aria-pressed="true"', 'code.wrap', svg('wrap'))
    + button('code-open', 'data-code="open"', 'code.open', svg('go-to-file'));
  // Hidden until the page has measured the drawn lines.
  const more = `<button type="button" class="link-button code-more" data-code="more" aria-expanded="false" hidden>${escapeHtml(t('code.more'))}</button>`;
  const body = text.length > HUGE_CHARS ? chunks(text).map((part) => `<span class="code-chunk">${escapeHtml(part)}</span>`).join('') : escapeHtml(text);
  return `<figure class="code wrap"${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}${digest ? ' data-digest="1"' : ''}><figcaption class="code-head">${label}`
    + `<span class="code-actions">${actions}</span></figcaption><pre class="code-body" tabindex="0"><code>${body}</code></pre>${more}</figure>\n`;
}

module.exports = {
  name: 'code',
  trust: 'inline',
  codeBox,
  CODE_LINES,
  page: ({ colour, restoreCode }) => ({
    enhance(node, item) {
      let block = 0;
      for (const figure of node.querySelectorAll('figure.code')) {
        if (restoreCode) restoreCode(figure, `${item.id || item.i}:${block++}`);
        const code = figure.querySelector('code');
        if (!code) continue;
        const pieces = code.querySelectorAll(':scope > .code-chunk');
        if (!pieces.length) colour(code, figure.dataset.lang);
        for (const piece of pieces) {
          piece.style.containIntrinsicBlockSize = `auto ${piece.textContent.split('\n').length * LINE_PX}px`;
          colour(piece, figure.dataset.lang);
        }
      }
    },
  }),
};
