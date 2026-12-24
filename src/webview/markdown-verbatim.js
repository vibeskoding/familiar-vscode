'use strict';
// The verbatim mode of the Markdown renderer (markdown.js), for text the person approves (a plan). Markdown may style the words, but nothing
// of the source is left out, decoded or drawn as something else: character references stay as written, links and images show their source,
// reference definitions, fence info strings and surplus table cells are shown, and the marks of emphasis stay where they may be part of a
// command. Hidden and controlling characters are visible tokens. Complexity: O(length of the text).
const { visibleText, HIDDEN } = require('../core/visible-text');
const { safeUrl } = require('../core/panel-links');

/** A fence info string that the header of a code box shows whole: one short word. Anything else is shown with its fence lines. */
const PLAIN_INFO = /^[\w+#.-]{0,20}$/;
/** Bold that is plainly bold (its two marks may go): words inside, with nothing a glob or a path is made of. */
const PLAIN_BOLD = /^\*\*(?=[\p{L}\p{N}`"'([])[^/\\*]*(?<=[\p{L}\p{N}:.?!)\]`"'])\*\*$/u;
/** The closing `#` marks of a heading line, which Markdown drops. */
const CLOSING_MARKS = /[ \t]#+[ \t]*$/;
const CELL_BREAK = /(?<!\\)\|/;

/** The cells of one table line as GFM counts them. O(length). */
const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(CELL_BREAK).length;

/** True when a body line of the table holds more cells than its header: GFM would drop the surplus. O(length of the table). */
const dropsCells = (token) => token.raw.trim().split('\n').slice(2).some((line) => cellsOf(line) > token.header.length);

/** `html` with any hidden character that is still in it as a visible token (the source was made visible; this holds whatever a parser decodes). */
const seal = (html) => html.replace(HIDDEN, (c) => `&lt;U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}&gt;`);

/** The marked options of verbatim mode, applied over the chat's own; an override that returns false leaves the token to the chat's. */
function verbatimExtension(escapeHtml) {
  const written = (raw) => escapeHtml(raw).replace(/\n/g, '<br>\n');
  const asWritten = (raw) => `<p class="md-fallback">${escapeHtml(raw.replace(/\n+$/, ''))}</p>\n`;
  const marked = (tag, mark, inner) => `<${tag}>${escapeHtml(mark)}${inner}${escapeHtml(mark)}</${tag}>`;
  return {
    // No reference definitions (they would leave the page) and no strikethrough (a single tilde is a home folder in a command).
    tokenizer: { def: () => undefined, del: () => undefined },
    renderer: {
      // `raw` is the source: a decoded character reference or a taken backslash is not what was approved.
      text(token) {
        return token.tokens ? this.parser.parseInline(token.tokens) : escapeHtml(token.raw);
      },
      codespan: (token) => (token.raw.includes('\n') ? written(token.raw) : false),
      // A link or image shows its source, so where it leads is read with its words. It opens only when the address it opens stands in that
      // source as it is (an address a character reference would change is text).
      link(token) {
        const readable = token.raw.includes(token.href) || token.href === `mailto:${token.text}`;
        const url = readable ? safeUrl(token.href) : undefined;
        return url ? `<a class="link" href="#" role="link" title="${escapeHtml(url)}" data-url="${escapeHtml(url)}">${written(token.raw)}</a>` : written(token.raw);
      },
      image: (token) => written(token.raw),
      br: (token) => `${escapeHtml(token.raw.trim())}<br>\n`,
      em(token) {
        return marked('em', token.raw[0], this.parser.parseInline(token.tokens));
      },
      strong(token) {
        const inner = this.parser.parseInline(token.tokens);
        return PLAIN_BOLD.test(token.raw) ? `<strong>${inner}</strong>` : marked('strong', token.raw.slice(0, 2), inner);
      },
      heading(token) {
        const closing = CLOSING_MARKS.exec(token.raw.trimEnd().split('\n')[0]);
        if (!closing) return false;
        return `<h${token.depth}>${this.parser.parseInline(token.tokens)}${escapeHtml(closing[0])}</h${token.depth}>\n`;
      },
      html: (token) => (token.block ? asWritten(token.text) : false),
      table: (token) => (dropsCells(token) ? asWritten(token.raw) : false),
    },
  };
}

/** The info string a code box of verbatim mode can show in its header, else undefined: the block is then drawn with its fence lines. */
const headerInfo = (info) => (PLAIN_INFO.test(String(info || '').trim()) ? String(info || '').trim() : undefined);

module.exports = { verbatimExtension, headerInfo, seal, visibleText };
