'use strict';
// The fallback of every fence: the escaped source in a code box with a header (language or file name; Copy, Wrap, Open in editor), wrapped
// unless the reader switches that off, coloured later on the page. Also the code boxes other formats' replies hold. Every line is shown (no fold).
// The buttons are webview/code-block.js.
const { svg } = require('../../../core/panel-icons');
const { pathOf } = require('../../../core/path-scan');
const { SIZES } = require('../../../core/panel-tokens');
const { visibleText, HIDDEN } = require('../../../core/visible-text');

/** A block longer than this is laid out in chunks of lines, so that only those near the view cost a layout (`.code-chunk` in transcript.css). */
const HUGE_CHARS = 40000;
const CHUNK_CHARS = 4000;
/** The drawn height of one line, for the estimate of a chunk that is not laid out yet. */
const LINE_PX = parseInt(SIZES['tx-code-line'], 10);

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
 * One chunk of a huge block. It shows control characters as tokens, because thousands of them drawn as themselves hold the page for seconds; the text
 * as written stays with it for Copy (JSON: an attribute cannot hold every character). O(length).
 */
function chunkHtml(text, escapeHtml) {
  const shown = visibleText(text);
  return `<span class="code-chunk"${shown === text ? '' : ` data-typed="${escapeHtml(JSON.stringify(text))}"`}>${escapeHtml(shown)}</span>`;
}

/** The text of the drawn `code` element as written. O(length). */
function writtenText(code) {
  if (!code.querySelector(':scope > .code-chunk[data-typed]')) return code.textContent;
  return [...code.childNodes].map((node) => (node.dataset && node.dataset.typed ? JSON.parse(node.dataset.typed) : node.textContent)).join('');
}

const TOKENIZED = new RegExp(`\\r\\n|${HIDDEN.source}`, 'gu');

/** What the shown characters `from` to `to` of a chunk are as written: a token that starts among them is its character. O(length). */
function writtenSlice(chunk, from, to) {
  const typed = JSON.parse(chunk.dataset.typed);
  const out = [];
  let read = 0;
  let shown = 0;
  const plain = (text) => {
    out.push(text.slice(Math.max(0, from - shown), Math.max(0, to - shown)));
    shown += text.length;
  };
  for (const { 0: found, index } of typed.matchAll(TOKENIZED)) {
    plain(typed.slice(read, index));
    if (shown >= from && shown < to) out.push(found);
    shown += visibleText(found).length;
    read = index + found.length;
  }
  plain(typed.slice(read));
  return out.join('');
}

/**
 * The HTML of the code box. `file`: the file name the fence gave, a path link when `files` (file-links.js) is there. `digest`: the block may
 * become a decision card (digest-card.js). `drawn`: `{ format, kind, closed }` of a drawn format that keeps the code box as its source view
 * (renderers/shell.js adds the preview to it). O(length).
 */
function codeBox({ text, lang, file, files, digest, drawn, t, escapeHtml }) {
  const button = (cls, attrs, key, icon) => `<button type="button" class="icon-button ${cls}" ${attrs} aria-label="${escapeHtml(t(key))}" title="${escapeHtml(t(key))}">${icon}</button>`;
  const hit = file && files ? pathOf(file) : undefined;
  const label = `<span class="code-lang">${hit ? files.html(hit, file, false) : escapeHtml(file || lang)}</span>`;
  const actions = button('code-copy', 'data-act="code-copy"', 'code.copy', svg('copy')) + button('code-wrap', 'data-code="wrap" aria-pressed="true"', 'code.wrap', svg('wrap'))
    + button('code-open', 'data-code="open"', 'code.open', svg('go-to-file'));
  const body = text.length > HUGE_CHARS ? chunks(text).map((part) => chunkHtml(part, escapeHtml)).join('') : escapeHtml(text);
  const preview = drawn ? ` data-format="${drawn.format}" data-kind="${drawn.kind}"${drawn.closed ? '' : ' data-open'}` : '';
  return `<figure class="code ${drawn ? 'rnd ' : ''}wrap"${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}${preview}${digest ? ' data-digest="1"' : ''}><figcaption class="code-head">${label}`
    + `<span class="code-actions">${actions}</span></figcaption><pre class="code-body" tabindex="0"><code>${body}</code></pre></figure>\n`;
}

module.exports = {
  name: 'code',
  trust: 'inline',
  codeBox,
  writtenText,
  writtenSlice,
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
