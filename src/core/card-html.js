'use strict';
// The static markup of the card region (no `vscode` import): the notice line, the list the cards are drawn into, the sticky "Needs you"
// bar and a polite live region. `media/panel/cards.js` fills them with DOM calls only; no string from a message ever becomes markup.
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/** `value` as JSON that is safe inside a script element: `<`, `>`, `&` and the two line separators are written as escapes, so no text can close the element. O(length). */
const jsonForPage = (value) => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** The page's card strings as one JSON data block (never executed), so no string is built into a script. */
const copyBlock = (nonce, copy) => `<script type="application/json" id="familiar-card-copy" nonce="${nonce}">${jsonForPage(copy)}</script>`;

/** The card region as HTML; it sits directly above the composer. `t(key)` is the copy lookup. O(1): a fixed amount of markup. */
function cardHtml(t) {
  return `<section class="crd" id="crd" aria-label="${esc(t('card.region.aria'))}" hidden>
  <p class="crd-notice" id="crd-notice" hidden></p>
  <div class="crd-list" id="crd-list"></div>
  <div class="crd-bar" id="crd-bar" hidden><span class="crd-dot" aria-hidden="true"></span><span class="crd-bar-text" id="crd-bar-text"></span><button type="button" class="crd-btn" id="crd-review">${esc(t('need.review'))}</button></div>
  <div class="crd-live" id="crd-live" role="status" aria-live="polite"></div>
</section>`;
}

module.exports = { cardHtml, copyBlock, jsonForPage };
