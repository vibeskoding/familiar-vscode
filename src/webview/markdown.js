'use strict';
// Markdown of assistant text, as a string of HTML that is safe to insert (the page's one use of innerHTML for message content).
// Transcript text is untrusted, so this renderer is a closed list: raw HTML is shown as literal text, images are never loaded (the
// alt text is shown instead), a link becomes an inert anchor that carries its checked address in `data-url` (the page opens it
// through the host), code is escaped here and coloured later by the highlighter, and every other tag comes from marked's own
// renderer for CommonMark and GFM. The test `markdown.test.js` feeds a hostile corpus and checks every tag and attribute of the
// output against a whitelist. Complexity: O(length of the text).
const { Marked } = require('marked');
const { safeUrl } = require('../core/panel-links');
const { svg } = require('../core/panel-icons');
const { footnotes } = require('./footnotes');
const { scanPaths, codePathOf, pathOf } = require('../core/path-scan');
const { fenceInfo } = require('../core/code-language');

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
const LANG = /^[A-Za-z0-9_+#.-]{1,24}$/;
/** The info string of a decision digest block (src/core/digest-schema.js `FENCE_TAG`). */
const DIGEST_TAG = 'familiar-digest';
/** Lines a code block shows before "Show more" (the stylesheet's `--familiar-tx-code-collapse-lines` holds the same number). */
const CODE_LINES = 20;
/** Body rows of a table drawn before "Show all" (FC-TRN-25); the rest stay as text in `data-more` until asked for. */
const TABLE_ROWS = 50;
/** A word of at most this many characters that holds a hyphen or slash between letters or digits (an id such as Q-D1, `fix/no-limits`) never breaks inside: Chrome would split it at the hyphen. Longer ones may break. */
const NO_BREAK_MAX = 24;
const BREAKABLE_INSIDE = /[\p{L}\p{N}][-/][\p{L}\p{N}]/u;
/** Escaped text with each short hyphenated or slashed word in a `nb` span (white-space: nowrap). The characters are untouched, so a selection, search and Copy as Markdown see the source text. O(length). */
function protectShortWords(text) {
  return text.split(/(\s+)/).map((part) => (part.length <= NO_BREAK_MAX && BREAKABLE_INSIDE.test(part) ? `<span class="nb">${escapeHtml(part)}</span>` : escapeHtml(part))).join('');
}

/** Nesting (block quote marks, list markers) beyond which marked is not asked to parse: its parser recurses once per level, and a text of a few thousand levels overflows the stack. */
const MAX_NESTING = 32;
const NEST_RUN = new RegExp(`^[ \\t]*(?:(?:>[ \\t]*|(?:[-*+]|\\d{1,9}[.)])[ \\t]+)){${MAX_NESTING + 1},}`);
const INDENT_RUN = /^[ \t]{256,}\S/;

/** True when a line of `source` nests deeper than MAX_NESTING (block quote marks or list markers in a row, or a very deep indent). O(length). */
function tooDeep(source) {
  for (const line of source.split('\n')) if (line.length > MAX_NESTING && (NEST_RUN.test(line) || INDENT_RUN.test(line))) return true;
  return false;
}

/** The fence's language: the first word of its info string when it is a plain word, else ''. */
const langOf = (info) => {
  const word = String(info || '').trim().split(/\s+/)[0] || '';
  return LANG.test(word) ? word.toLowerCase() : '';
};

/** True when the fenced block `raw` (as the parser saw it) ends in a closing fence line of the same character as the opening one. O(length of the last lines). */
function fenceClosed(raw) {
  const lines = String(raw || '').trimEnd().split('\n');
  if (lines.length < 2) return false;
  const open = /^ {0,3}(`{3,}|~{3,})/.exec(lines[0]);
  const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[lines.length - 1]);
  return Boolean(open && close && close[1][0] === open[1][0] && close[1].length >= open[1].length);
}

/**
 * Escaped text with each path in it as a file link (`files.html`, file-links.js) and the rest as `protectShortWords` makes it. Without `files` (a page part
 * that does not open paths) it is `protectShortWords` alone. O(length): one linear scan (path-scan.js).
 */
function withPaths(text, files) {
  if (!files) return protectShortWords(text);
  let out = '';
  let at = 0;
  for (const hit of scanPaths(text)) {
    out += protectShortWords(text.slice(at, hit.start)) + files.html(hit, text.slice(hit.start, hit.end), false);
    at = hit.end;
  }
  return at ? out + protectShortWords(text.slice(at)) : protectShortWords(text);
}

/** The Markdown renderer with the page's copy lookup `t(key, vars)`. `parse` replaces the parser (a test seam); `files` (file-links.js) makes paths in the text links. */
function createRenderer(t, { parse, files } = {}) {
  let inLink = false;
  const icons = { copy: svg('copy'), wrap: svg('wrap'), open: svg('go-to-file') };
  const copyIcon = icons.copy;
  const button = (cls, attrs, key, icon) => `<button type="button" class="icon-button ${cls}" ${attrs} aria-label="${escapeHtml(t(key))}" title="${escapeHtml(t(key))}">${icon}</button>`;
  const codeBlock = ({ text, lang, raw }) => {
    if (langOf(lang) === 'mermaid') {
      // A fence that is still open (the reply is streaming) is marked: the page shows its source and draws only once the fence has closed.
      return `<figure class="diagram"${fenceClosed(raw) ? '' : ' data-open'}><pre class="diagram-source"><code>${escapeHtml(text)}</code></pre></figure>\n`;
    }
    const { language, file } = fenceInfo(lang);
    const hit = file && files ? pathOf(file) : undefined;
    const label = `<span class="code-lang">${hit ? files.html(hit, file, false) : escapeHtml(file || language)}</span>`;
    // A closed fence whose info string is exactly the digest tag (the host's rule, case and all) may become a decision card; anything else is code.
    const digest = String(lang || '').trim() === DIGEST_TAG && fenceClosed(raw);
    const long = text.split('\n', CODE_LINES + 1).length > CODE_LINES;
    const actions = button('code-copy', 'data-act="code-copy"', 'code.copy', icons.copy) + button('code-wrap', 'data-code="wrap" aria-pressed="false"', 'code.wrap', icons.wrap)
      + button('code-open', 'data-code="open"', 'code.open', icons.open);
    const more = long ? `<button type="button" class="link-button code-more" data-code="more" aria-expanded="false">${escapeHtml(t('code.more'))}</button>` : '';
    return `<figure class="code"${language ? ` data-lang="${escapeHtml(language)}"` : ''}${digest ? ' data-digest="1"' : ''}${long ? ' data-long="1"' : ''}><figcaption class="code-head">${label}`
      + `<span class="code-actions">${actions}</span></figcaption><pre class="code-body" tabindex="0"><code>${escapeHtml(text)}</code></pre>${more}</figure>\n`;
  };
  const marked = new Marked({
    gfm: true,
    breaks: false,
    async: false,
    ...footnotes(t, escapeHtml),
    renderer: {
      html: ({ text }) => escapeHtml(text),
      // An image is never loaded and never linked: a remote picture would tell its host that the reply was read, and a link the reader did not
      // write is a way to dress an address up as a label. Its alt text (or its address, when there is none) is shown as muted plain text.
      image: ({ text, href }) => `<span class="image-alt">${escapeHtml(text || href || '')}</span>`,
      checkbox: ({ checked }) => `<input type="checkbox" class="task-box" disabled${checked ? ' checked' : ''}>`,
      listitem(item) {
        return `<li${item.task ? ' class="task"' : ''}>${this.parser.parse(item.tokens)}</li>\n`;
      },
      // A paragraph that is one bold phrase is a lead-in line: the stylesheet gives it the larger gap above (LC-031).
      paragraph(token) {
        const inner = this.parser.parseInline(token.tokens);
        const leadIn = token.tokens.length === 1 && token.tokens[0].type === 'strong';
        return `<p${leadIn ? ' class="lead-in"' : ''}>${inner}</p>\n`;
      },
      text(token) {
        if (token.tokens) return this.parser.parseInline(token.tokens);
        return token.escaped ? token.text : withPaths(token.text, inLink ? undefined : files);
      },
      codespan: ({ text }) => {
        const hit = files && !inLink ? codePathOf(text) : undefined;
        return hit ? files.html(hit, text.trim(), true) : `<code class="inline">${escapeHtml(text)}</code>`;
      },
      code: codeBlock,
      link(token) {
        // A path inside a link stays plain text: a link never holds another link.
        inLink = true;
        let inner;
        try {
          inner = this.parser.parseInline(token.tokens);
        } finally {
          inLink = false;
        }
        const url = safeUrl(token.href);
        // The title shows where the link really goes (the normalised address; an internationalised host in its `xn--` form).
        return url ? `<a class="link" href="#" role="link" title="${escapeHtml(url)}" data-url="${escapeHtml(url)}">${inner}</a>` : inner;
      },
      table(token) {
        const cell = (c, tag) => `<${tag}${c.align ? ` class="align-${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        const head = `<thead><tr>${token.header.map((c) => cell(c, 'th')).join('')}</tr></thead>`;
        const rowHtml = (row, extra) => `<tr${extra ? ' class="extra"' : ''}>${row.map((c) => cell(c, 'td')).join('')}</tr>`;
        const body = token.rows.slice(0, TABLE_ROWS).map((row) => rowHtml(row, false)).join('');
        const rest = token.rows.slice(TABLE_ROWS).map((row) => rowHtml(row, true)).join('');
        const more = rest ? `<div class="table-actions"><button type="button" class="link-button" data-act="table-more" data-rows="${token.rows.length}" data-more="${escapeHtml(rest)}" aria-expanded="false">${escapeHtml(t('tbl.showAll', { n: token.rows.length }))}</button></div>` : '';
        // The copy button sits inside the box, top right, on the header row: it takes no room of its own and never reaches the next block.
        const copy = `<button type="button" class="icon-button table-copy" data-act="table-copy" aria-label="${escapeHtml(t('tbl.copy'))}" title="${escapeHtml(t('tbl.copy'))}">${copyIcon}</button>`;
        return `<div class="table" data-md="${escapeHtml(token.raw.trim())}"><div class="table-scroll"><table>${head}<tbody>${body}</tbody></table></div>${copy}${more}</div>\n`;
      },
    },
  });
  // A text that cannot be parsed (nesting that would overflow the stack, or any other failure of the parser) is shown as plain escaped text:
  // one bad reply never stops the rest of the transcript from drawing.
  return (source) => {
    const text = String(source);
    if (tooDeep(text)) return fallback(text);
    try {
      return parse ? parse(text) : marked.parse(text);
    } catch {
      return fallback(text);
    }
  };
}

/** The source as one paragraph of escaped text (line breaks kept by the stylesheet). */
function fallback(text) {
  return `<p class="md-fallback">${escapeHtml(text)}</p>\n`;
}

module.exports = { createRenderer, escapeHtml, langOf, fenceClosed, tooDeep, TABLE_ROWS, CODE_LINES, MAX_NESTING };
