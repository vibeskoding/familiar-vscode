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

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
const LANG = /^[A-Za-z0-9_+#.-]{1,24}$/;
/** Body rows of a table drawn before "Show all" (FC-TRN-25). */
const TABLE_ROWS = 50;

/** The fence's language: the first word of its info string when it is a plain word, else ''. */
const langOf = (info) => {
  const word = String(info || '').trim().split(/\s+/)[0] || '';
  return LANG.test(word) ? word.toLowerCase() : '';
};

/** The Markdown renderer with the page's copy lookup `t(key, vars)`. */
function createRenderer(t) {
  const copyIcon = svg('copy');
  const codeBlock = ({ text, lang }) => {
    const language = langOf(lang);
    if (language === 'mermaid') {
      return `<figure class="diagram" data-source-length="${text.length}"><pre class="diagram-source"><code>${escapeHtml(text)}</code></pre></figure>\n`;
    }
    const label = language ? `<span class="code-lang">${escapeHtml(language)}</span>` : '<span class="code-lang"></span>';
    return `<figure class="code"${language ? ` data-lang="${escapeHtml(language)}"` : ''}><figcaption class="code-head">${label}`
      + `<button type="button" class="icon-button code-copy" data-act="code-copy" aria-label="${escapeHtml(t('code.copy'))}" title="${escapeHtml(t('code.copy'))}">${copyIcon}</button></figcaption>`
      + `<pre class="code-body"><code>${escapeHtml(text)}</code></pre></figure>\n`;
  };
  const marked = new Marked({
    gfm: true,
    breaks: false,
    async: false,
    renderer: {
      html: ({ text }) => escapeHtml(text),
      image: ({ text, href }) => escapeHtml(text || href || ''),
      checkbox: ({ checked }) => (checked ? '[x] ' : '[ ] '),
      codespan: ({ text }) => `<code class="inline">${escapeHtml(text)}</code>`,
      code: codeBlock,
      link(token) {
        const inner = this.parser.parseInline(token.tokens);
        const url = safeUrl(token.href);
        return url ? `<a class="link" href="#" role="link" data-url="${escapeHtml(url)}">${inner}</a>` : inner;
      },
      table(token) {
        const cell = (c, tag) => `<${tag}${c.align ? ` class="align-${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        const head = `<thead><tr>${token.header.map((c) => cell(c, 'th')).join('')}</tr></thead>`;
        const body = token.rows.map((row, i) => `<tr${i >= TABLE_ROWS ? ' class="extra" hidden' : ''}>${row.map((c) => cell(c, 'td')).join('')}</tr>`).join('');
        const more = token.rows.length > TABLE_ROWS ? `<button type="button" class="link-button" data-act="table-more" data-rows="${token.rows.length}" aria-expanded="false">${escapeHtml(t('tbl.showAll', { n: token.rows.length }))}</button>` : '';
        return `<div class="table" data-md="${escapeHtml(token.raw.trim())}"><table>${head}<tbody>${body}</tbody></table>`
          + `<div class="table-actions">${more}<button type="button" class="link-button table-copy" data-act="table-copy">${copyIcon}<span>${escapeHtml(t('tbl.copy'))}</span></button></div></div>\n`;
      },
    },
  });
  return (source) => marked.parse(String(source));
}

module.exports = { createRenderer, escapeHtml, langOf, TABLE_ROWS };
