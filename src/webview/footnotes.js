'use strict';
// Footnotes of a reply: `text[^id]` and a `[^id]: note` line (the GitHub flavour marked does not parse). A reference is drawn as a raised
// number that jumps to its note; the notes come last in order of first use, each with a link back. A reference with no note stays the
// literal text. Everything goes through the same closed list of tags as the rest of the Markdown (markdown.js). The state of one parse
// lives in the closure and is reset by the preprocess hook. Complexity: O(length of the text) for a parse; O(notes) to jump.

const { paragraphWindow } = require('./markdown-limits');

/** Longest note name taken (a name is a word of letters, digits and punctuation without spaces or a closing bracket). */
const NAME = '[^\\]\\s]{1,64}';
const DEFINITION = new RegExp(`^\\[\\^(${NAME})\\]:[ \\t]*([^\\n]*(?:\\n(?:[ \\t]{2,}|\\t)[^\\n]*)*)(?:\\n|$)`);
const DEFINITION_LINES = new RegExp(`^\\[\\^(${NAME})\\]:`, 'gm');
const REFERENCE = new RegExp(`^\\[\\^(${NAME})\\]`);

/** The marked extension for footnotes, with the page's copy lookup `t` and the HTML escaper. */
function footnotes(t, escapeHtml) {
  let defined = new Set();
  let notes = new Map();
  let order = [];

  /** The number of each note in order of first use: a map, as a search of `order` per reference is quadratic over many notes. */
  let numbers = new Map();

  const numberOf = (id) => {
    if (!numbers.has(id)) {
      order.push(id);
      numbers.set(id, order.length);
    }
    return numbers.get(id);
  };

  return {
    extensions: [
      {
        name: 'footnoteDef',
        level: 'block',
        // Only at the start of a line: a cut inside a line would split the paragraph there. Searched inside the paragraph only, so a text of
        // many paragraphs is not read again for each one.
        start(src) {
          const i = paragraphWindow(this.lexer, src).indexOf('\n[^');
          return i < 0 ? undefined : i + 1;
        },
        tokenizer(src) {
          const match = DEFINITION.exec(src);
          if (!match) return undefined;
          const text = match[2].split('\n').map((line, i) => (i === 0 ? line : line.replace(/^(?: {1,4}|\t)/, ''))).join('\n').trim();
          return { type: 'footnoteDef', raw: match[0], id: match[1], tokens: this.lexer.inlineTokens(text) };
        },
        renderer(token) {
          if (!notes.has(token.id)) notes.set(token.id, this.parser.parseInline(token.tokens));
          return '';
        },
      },
      {
        name: 'footnoteRef',
        level: 'inline',
        // No `start`: marked's plain text always stops in front of a `[`, so the tokenizer gets its turn there. A search for `[^` here would read
        // the rest of the reply once per piece of text.
        tokenizer(src) {
          const match = REFERENCE.exec(src);
          if (!match || !defined.has(match[1])) return undefined;
          return { type: 'footnoteRef', raw: match[0], id: match[1] };
        },
        renderer(token) {
          const n = numberOf(token.id);
          const label = escapeHtml(t('link.footnote', { n }));
          return `<sup class="fn-ref"><a class="link fn-link" href="#" role="link" data-fn="${escapeHtml(token.id)}" aria-label="${label}" title="${label}">${n}</a></sup>`;
        },
      },
    ],
    hooks: {
      preprocess(source) {
        defined = new Set([...source.matchAll(DEFINITION_LINES)].map((m) => m[1]));
        notes = new Map();
        order = [];
        numbers = new Map();
        return source;
      },
      postprocess(html) {
        if (!order.length) return html;
        const back = escapeHtml(t('link.footnoteBack'));
        const items = order.map((id) => `<li data-fn-id="${escapeHtml(id)}" tabindex="-1">${notes.get(id) || ''} `
          + `<a class="link fn-back" href="#" role="link" data-fn-back="${escapeHtml(id)}" aria-label="${back}" title="${back}">↩</a></li>`);
        return `${html}<section class="footnotes"><ol>${items.join('')}</ol></section>\n`;
      },
    },
  };
}

/**
 * Move to the note of reference `link` (`a[data-fn]`) or back to the reference of a note (`a[data-fn-back]`) inside the same reply; the
 * target takes focus so the screen reader reads it. Returns true when `link` was a footnote link (the caller stops there).
 */
function jump(link) {
  const forward = link.dataset.fn !== undefined;
  const id = forward ? link.dataset.fn : link.dataset.fnBack;
  if (id === undefined) return false;
  const root = link.closest('.md');
  if (!root) return true;
  const find = (selector, attribute) => [...root.querySelectorAll(selector)].find((node) => node.getAttribute(attribute) === id);
  const target = forward ? find('[data-fn-id]', 'data-fn-id') : find('a[data-fn]', 'data-fn');
  if (target) {
    target.scrollIntoView({ block: 'nearest' });
    target.focus({ preventScroll: true });
  }
  return true;
}

module.exports = { footnotes, jump };
