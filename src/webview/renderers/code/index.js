'use strict';
// The fallback of every fence: the escaped source in a code box with a header (language or file name; Copy, Wrap, Open in editor) and "Show
// more" when long, coloured later on the page. Also the code boxes other formats' replies hold. The buttons are webview/code-block.js.
const { svg } = require('../../../core/panel-icons');
const { pathOf } = require('../../../core/path-scan');

/** Lines a code block shows before "Show more" (the stylesheet's `--familiar-tx-code-collapse-lines` holds the same number). */
const CODE_LINES = 20;

/**
 * The HTML of the code box. `file`: the file name the fence gave, a path link when `files` (file-links.js) is there. `digest`: the block may
 * become a decision card (digest-card.js). O(length).
 */
function codeBox({ text, lang, file, files, digest, t, escapeHtml }) {
  const button = (cls, attrs, key, icon) => `<button type="button" class="icon-button ${cls}" ${attrs} aria-label="${escapeHtml(t(key))}" title="${escapeHtml(t(key))}">${icon}</button>`;
  const hit = file && files ? pathOf(file) : undefined;
  const label = `<span class="code-lang">${hit ? files.html(hit, file, false) : escapeHtml(file || lang)}</span>`;
  const long = text.split('\n', CODE_LINES + 1).length > CODE_LINES;
  const actions = button('code-copy', 'data-act="code-copy"', 'code.copy', svg('copy')) + button('code-wrap', 'data-code="wrap" aria-pressed="false"', 'code.wrap', svg('wrap'))
    + button('code-open', 'data-code="open"', 'code.open', svg('go-to-file'));
  const more = long ? `<button type="button" class="link-button code-more" data-code="more" aria-expanded="false">${escapeHtml(t('code.more'))}</button>` : '';
  return `<figure class="code"${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}${digest ? ' data-digest="1"' : ''}${long ? ' data-long="1"' : ''}><figcaption class="code-head">${label}`
    + `<span class="code-actions">${actions}</span></figcaption><pre class="code-body" tabindex="0"><code>${escapeHtml(text)}</code></pre>${more}</figure>\n`;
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
        if (code) colour(code, figure.dataset.lang);
      }
    },
  }),
};
