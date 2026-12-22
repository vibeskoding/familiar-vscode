'use strict';
// The fallback of every fence: the escaped source in a code box with its language and Copy, coloured later on the page. Also the code
// boxes other formats' replies hold (see transcript.js `enhance`).
const { svg } = require('../../../core/panel-icons');

/** The HTML of the code box. `digest`: the block may become a decision card (digest-card.js). */
function codeBox({ text, lang, digest, t, escapeHtml }) {
  const label = lang ? `<span class="code-lang">${escapeHtml(lang)}</span>` : '<span class="code-lang"></span>';
  return `<figure class="code"${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}${digest ? ' data-digest="1"' : ''}><figcaption class="code-head">${label}`
    + `<button type="button" class="icon-button code-copy" data-act="code-copy" aria-label="${escapeHtml(t('code.copy'))}" title="${escapeHtml(t('code.copy'))}">${svg('copy')}</button></figcaption>`
    + `<pre class="code-body" tabindex="0"><code>${escapeHtml(text)}</code></pre></figure>\n`;
}

module.exports = {
  name: 'code',
  trust: 'inline',
  codeBox,
  page: ({ colour }) => ({
    enhance(node) {
      for (const figure of node.querySelectorAll('figure.code')) {
        const code = figure.querySelector('code');
        if (code) colour(code, figure.dataset.lang);
      }
    },
  }),
};
