'use strict';
// Markdown of assistant text, as a string of HTML that is safe to insert (the page's one use of innerHTML for message content).
// Transcript text is untrusted, so this renderer is a closed list: raw HTML is shown as literal text, this renderer loads no image (the
// alt text is shown instead; renderers/images turns a local one into a placeholder the host answers), a link becomes an inert anchor that carries its checked address in `data-url` (the page opens it
// through the host), code is escaped here and coloured later by the highlighter, and every other tag comes from marked's own
// renderer for CommonMark and GFM. The test `markdown.test.js` feeds a hostile corpus and checks every tag and attribute of the
// output against a whitelist. Complexity: O(length of the text).
const { Marked } = require('marked');
const { safeUrl } = require('../core/panel-links');
const { svg } = require('../core/panel-icons');
const { footnotes } = require('./footnotes');
const { scanPaths, codePathOf, linkPathOf } = require('../core/path-scan');
const { fenceInfo } = require('../core/code-language');
const { fenceHtml, markdownExtensions } = require('./renderers/registry');
const { codeBox } = require('./renderers/code');
const { langOf } = require('./renderers/detect-input');
const { drawReferences } = require('./char-refs');
const { columnAlignment, cellText, lengthClass } = require('./table-columns');
const limits = require('./markdown-limits');
const { verbatimExtension, headerInfo, seal, visibleInput, markedInput } = require('./markdown-verbatim');

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const NEEDS_ESCAPE = /[&<>"']/;
const EVERY_ESCAPE = /[&<>"']/g;
const escapeHtml = (value) => {
  const text = String(value);
  return NEEDS_ESCAPE.test(text) ? text.replace(EVERY_ESCAPE, (c) => ESCAPES[c]) : text;
};
/** The info string of a decision digest block (src/core/digest-schema.js `FENCE_TAG`). */
const DIGEST_TAG = 'familiar-digest';
/** Body rows of a table drawn before "Show all" (FC-TRN-25); the rest stay as text in `data-more` until asked for. */
const TABLE_ROWS = 50;
/** A word of at most this many characters that holds a hyphen or slash between letters or digits (an id such as Q-D1, `fix/no-limits`) never breaks inside: Chrome would split it at the hyphen. Longer ones may break. */
const NO_BREAK_MAX = 24;
/** Digits from which the numbers of a list no longer fit its indent and the page margin beside it. */
const WIDE_NUMBER_DIGITS = 3;
const BREAKABLE_INSIDE = /[\p{L}\p{N}][-/][\p{L}\p{N}]/u;
/** Escaped text with each short hyphenated or slashed word in a `nb` span (white-space: nowrap). The characters are untouched, so a selection, search and Copy as Markdown see the source text. O(length). */
function protectShortWords(text) {
  // Most pieces of text hold no such word anywhere: then there is nothing to split (a long reply has thousands of pieces).
  if (!BREAKABLE_INSIDE.test(text)) return escapeHtml(text);
  return text.split(/(\s+)/).map((part) => (part.length <= NO_BREAK_MAX && BREAKABLE_INSIDE.test(part) ? `<span class="nb">${escapeHtml(part)}</span>` : escapeHtml(part))).join('');
}

/**
 * A chip, a path or a link in a table cell: a short one stays whole (`nb`), so auto layout never squeezes its column to a letter; a longer one made of
 * short parts breaks between them (`parts`); any other may break anywhere.
 */
function keptWhole(inCell, source, html) {
  if (!inCell) return html;
  if (source.length <= NO_BREAK_MAX) return `<span class="nb">${html}</span>`;
  return source.split(/[\s/-]+/).every((part) => part.length <= NO_BREAK_MAX) ? `<span class="parts">${html}</span>` : html;
}

/** The HTML of a cell with a break allowed after each slash of its text (Chrome has none before a letter); tags stay as they are. O(length). */
const breakAtSlashes = (html) => html.replace(/<[^>]*>|\//g, (found) => (found === '/' ? '/<wbr>' : found));

/** Nesting (block quote marks, list markers) beyond which marked is not asked to parse: its parser recurses once per level, and a text of a few thousand levels overflows the stack. */
const MAX_NESTING = 32;
const NEST_RUN = new RegExp(`^[ \\t]*(?:(?:>[ \\t]*|(?:[-*+]|\\d{1,9}[.)])[ \\t]+)){${MAX_NESTING + 1},}`);
const INDENT_RUN = /^[ \t]{256,}\S/;

/** True when a line of `source` nests deeper than MAX_NESTING (block quote marks or list markers in a row, or a very deep indent). O(length). */
function tooDeep(source) {
  for (const line of source.split('\n')) if (line.length > MAX_NESTING && (NEST_RUN.test(line) || INDENT_RUN.test(line))) return true;
  return false;
}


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
function withPaths(text, files, inCell = false) {
  if (!files) return protectShortWords(text);
  let out = '';
  let at = 0;
  for (const hit of scanPaths(text)) {
    const written = text.slice(hit.start, hit.end);
    out += protectShortWords(text.slice(at, hit.start)) + keptWhole(inCell, written, files.html(hit, written, false));
    at = hit.end;
  }
  return at ? out + protectShortWords(text.slice(at)) : protectShortWords(text);
}

/** Inline code as a chip; a path is the link of its chip when `files` (file-links.js) is there, with the blanks around it kept outside the link. O(length). */
function inlineCode(text, files) {
  const hit = files ? codePathOf(text) : undefined;
  const path = text.trim();
  if (hit && path === text) return files.html(hit, path, true);
  const at = text.indexOf(path);
  return `<code class="inline">${hit ? text.slice(0, at) + files.html(hit, path, false) + text.slice(at + path.length) : escapeHtml(text)}</code>`;
}

/** The code box of a fenced block that holds `text`: its language and file name from the info string of the fence. O(length). */
function fencedCode({ text, info, files, digest, t }) {
  const named = fenceInfo(info);
  return codeBox({ text, lang: named.language, file: named.file, files, digest, t, escapeHtml });
}

/**
 * The Markdown renderer with the page's copy lookup `t(key, vars)`. `parse` replaces the parser (a test seam); `files` (file-links.js) makes paths in
 * the text links; `breaks` keeps every line break (a message); `nested` draws the preview of a document card, where a document stays a code box; `verbatim` draws text the
 * person approves (a plan): see markdown-verbatim.js. It links no file path and draws no format that is not marked `verbatim`.
 */
function createRenderer(t, { parse, files: fileLinks, breaks = false, nested = false, verbatim = false } = {}) {
  // A file link may show a path shorter than it was written.
  const files = verbatim ? undefined : fileLinks;
  const rowLimit = verbatim ? Infinity : TABLE_ROWS;
  let inLink = false;
  let inCell = false;
  const copyIcon = svg('copy');
  const chevronIcon = svg('chevron-down');
  const codeBlock = ({ text, lang, raw }) => {
    if (verbatim && headerInfo(lang) === undefined) return codeBox({ text: raw.replace(/\n+$/, ''), lang: '', t, escapeHtml });
    const language = langOf(lang);
    // A fence that is still open (the reply is streaming) is marked: its format shows the source and draws only once it has closed.
    const closed = fenceClosed(raw);
    const drawn = fenceHtml({ text, lang: language, info: lang, raw, closed, nested, verbatim, files, t, escapeHtml });
    if (drawn !== undefined) return drawn;
    // A closed fence whose info string is exactly the digest tag (the host's rule, case and all) may become a decision card; anything else is code.
    const digest = !verbatim && String(lang || '').trim() === DIGEST_TAG && closed;
    return fencedCode({ text, info: lang, files, digest, t });
  };
  const marked = new Marked({
    gfm: true,
    breaks: breaks || verbatim,
    async: false,
    ...(verbatim ? {} : footnotes(t, escapeHtml)),
    tokenizer: limits.tokenizer,
    renderer: {
      html: ({ text }) => escapeHtml(text),
      // No address is loaded or linked from here: a remote picture would tell its host that the reply was read, and a link the reader did not
      // write is a way to dress an address up as a label. Its alt text (or its address, when there is none) is shown as muted plain text.
      image: ({ text, href }) => `<span class="image-alt">${text && !verbatim ? drawReferences(text, escapeHtml) : escapeHtml(text || href || '')}</span>`,
      checkbox: ({ checked }) => `<input type="checkbox" class="task-box" disabled${checked ? ' checked' : ''}>`,
      // `dir="auto"`: the markers stand on the side the list's own text starts from; the text itself takes its direction by paragraph (transcript.css).
      list(token) {
        const tag = token.ordered ? 'ol' : 'ul';
        const start = token.ordered && token.start !== 1 ? ` start="${Number(token.start)}"` : '';
        // Long numbers need more room than the indent of a list has: the stylesheet makes it from their count of digits.
        const digits = token.ordered ? String(Number(token.start) + token.items.length - 1).length : 0;
        const wide = digits >= WIDE_NUMBER_DIGITS ? ` data-digits="${digits}"` : '';
        return `<${tag}${start}${wide} dir="auto">\n${token.items.map((item) => this.listitem(item)).join('')}</${tag}>\n`;
      },
      blockquote({ tokens }) {
        return `<blockquote dir="auto">\n${this.parser.parse(tokens)}</blockquote>\n`;
      },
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
        if (token.escaped) return token.text;
        const draw = (text) => withPaths(text, inLink ? undefined : files, inCell);
        // What the person approves is read as it was written.
        return verbatim ? draw(token.text) : drawReferences(token.text, draw);
      },
      codespan: ({ text }) => keptWhole(inCell, text, inlineCode(text, inLink ? undefined : files)),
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
        const url = safeUrl(verbatim ? token.href : token.href.replace(/&amp;/g, '&'));
        // A link to a file of this machine opens like any path, with the same gesture and host checks.
        const hit = !url && files ? linkPathOf(token.href) : undefined;
        if (hit) return files.wrap(hit, inner);
        // The title shows where the link really goes (the normalised address; an internationalised host in its `xn--` form).
        return url ? keptWhole(inCell, token.text, `<a class="link" href="#" role="link" title="${escapeHtml(url)}" data-url="${escapeHtml(url)}">${inner}</a>`) : inner;
      },
      table(token) {
        // An alignment written in the Markdown is the whole column's; else headers are centred and the body follows its cells.
        const derived = token.header.map((c, i) => (c.align ? '' : columnAlignment(cellText(c.tokens), token.rows.map((row) => cellText(row[i].tokens)))));
        const cell = (c, tag, i) => {
          const align = c.align || (tag === 'th' ? 'center' : derived[i]);
          const classes = [align && `align-${align}`, lengthClass(cellText(c.tokens))].filter(Boolean).join(' ');
          inCell = true;
          try {
            return `<${tag}${classes ? ` class="${classes}"` : ''}>${breakAtSlashes(this.parser.parseInline(c.tokens))}</${tag}>`;
          } finally {
            inCell = false;
          }
        };
        const head = `<thead><tr>${token.header.map((c, i) => cell(c, 'th', i)).join('')}</tr></thead>`;
        const rowHtml = (row, extra) => `<tr${extra ? ' class="extra"' : ''}>${row.map((c, i) => cell(c, 'td', i)).join('')}</tr>`;
        const body = token.rows.slice(0, rowLimit).map((row) => rowHtml(row, false)).join('');
        const rest = token.rows.slice(rowLimit).map((row) => rowHtml(row, true)).join('');
        const more = rest ? `<div class="table-actions"><button type="button" class="link-button" data-act="table-more" data-rows="${token.rows.length}" data-more="${escapeHtml(rest)}" aria-expanded="false">${escapeHtml(t('tbl.showAll', { n: token.rows.length }))}</button></div>` : '';
        // Copy and the menu of its other formats stand as one pair beside the table's top corner: they cost no height and never cover a cell.
        const button = (cls, attrs, key, icon) => `<button type="button" class="icon-button ${cls}" ${attrs} aria-label="${escapeHtml(t(key))}" title="${escapeHtml(t(key))}">${icon}</button>`;
        const tools = `<span class="table-tools">${button('table-copy', 'data-act="table-copy"', 'tbl.copy', copyIcon)}${button('copy-more', 'data-act="copy-menu" aria-haspopup="menu" aria-expanded="false"', 'trn.copyOptions', chevronIcon)}</span>`;
        return `<div class="table" data-md="${escapeHtml(token.raw.trim())}"><div class="table-scroll"><table>${head}<tbody>${body}</tbody></table></div>${tools}${more}</div>\n`;
      },
    },
  });
  // Bare addresses trimmed in one pass, and a table too wide to draw shown as its source in a code box under a note (markdown-limits.js).
  marked.use({
    hooks: limits.hooks,
    extensions: [{
      name: 'wideTable',
      renderer: ({ raw, columns, rows }) => `<p><span class="image-alt">${escapeHtml(t('tbl.tooWide', { columns, rows }))}</span></p>\n`
        + codeBox({ text: raw, lang: 'markdown', t, escapeHtml }),
    }],
  });
  // Syntax that formats add to Markdown (math, alerts, reply images): docs/rendering.md. In verbatim mode none of it: the source is read.
  if (verbatim) marked.use(verbatimExtension(escapeHtml));
  else for (const extension of markdownExtensions({ t, escapeHtml })) marked.use(extension);
  // A text that cannot be parsed (nesting that would overflow the stack, or any other failure of the parser) is shown as plain escaped text:
  // one bad reply never stops the rest of the transcript from drawing.
  const draw = (text) => {
    if (tooDeep(text)) return fallback(text);
    try {
      return parse ? parse(text) : marked.parse(text);
    } catch {
      return fallback(text);
    }
  };
  if (!verbatim) return (source) => draw(String(source));
  const render = (source) => seal(draw(visibleInput(source)));
  // The same drawing for Copy, with the tokens marked so that block-copy.js can give the characters back. Never shown.
  render.marked = (source) => draw(markedInput(source));
  return render;
}

/** The source as one paragraph of escaped text (line breaks kept by the stylesheet). */
function fallback(text) {
  return `<p class="md-fallback">${escapeHtml(text)}</p>\n`;
}

module.exports = { createRenderer, inlineCode, fencedCode, escapeHtml, langOf, fenceClosed, tooDeep, TABLE_ROWS, MAX_NESTING };
