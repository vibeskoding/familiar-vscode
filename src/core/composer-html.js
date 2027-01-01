'use strict';
// The static markup of the composer region (no `vscode` import): the box, the chip row, the text area and the footer with every
// control drawn once. `media/panel/composer.js` fills in the live values and the popovers with DOM calls only; no string from a message ever
// becomes markup. Names and tooltips come from the copy table, escaped. Layout: layout-contract.md LC-070 to LC-087, icon-map.md section 3.
const { use } = require('./composer-icons');

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/** A footer button: the name is on the button, the glyph decorative. `extra` is more attributes (already escaped). */
function button({ id, icon, label, cls = 'cmp-btn', extra = '', text = '' }) {
  return `<button type="button" class="${cls}" id="${id}" aria-label="${esc(label)}" title="${esc(label)}"${extra}>${icon ? use(icon) : ''}${text}</button>`;
}

/** The composer region as HTML. `t(key)` is the copy lookup; `plugin` the tray behind the box and its button, when the page has them. O(1): a fixed amount of markup. */
function composerHtml(t, { tray = '', toggle = '' } = {}) {
  return `<footer class="composer-region" id="composer-region">
  <div class="cmp-notice" id="cmp-notice" role="status" aria-live="polite" hidden></div>
  ${tray}
  <div class="cmp-box" id="cmp-box" data-border="rest" data-working="false">
    <div class="cmp-chips" id="cmp-chips" hidden></div>
    <div class="cmp-sr" id="cmp-shell-live" role="status" aria-live="polite"></div>
    <div class="cmp-shell" id="cmp-shell" hidden>${use('terminal')}<span class="cmp-shell-label">${esc(t('cmp.shell'))}</span><span class="cmp-shell-note" id="cmp-shell-note"></span></div>
    <textarea class="cmp-text" id="cmp-text" rows="1" spellcheck="false" autocomplete="off" aria-label="${esc(t('cmp.box.aria'))}" placeholder="${esc(t('cmp.placeholder'))}" data-placeholder="${esc(t('cmp.placeholder'))}" data-placeholder-queue="${esc(t('cmp.placeholder.queue'))}" aria-autocomplete="list" aria-controls="cmp-pop"></textarea>
    ${toggle}
    <div class="cmp-size" id="cmp-size" hidden></div>
    <div class="cmp-footer" id="cmp-footer">
      ${button({ id: 'cmp-add', icon: 'add', label: t('cmp.add') })}
      ${button({ id: 'cmp-cmds', icon: 'slash-box', label: t('cmp.cmds'), cls: 'cmp-btn cmp-cmds', extra: ' aria-haspopup="true"' })}
      ${button({ id: 'cmp-ring', icon: '', label: t('cmp.ctx.compact'), cls: 'cmp-btn cmp-ring', extra: ' hidden aria-haspopup="true"', text: '<svg class="cmp-ring-svg" width="17" height="17" viewBox="0 0 17 17" aria-hidden="true" focusable="false"><circle class="cmp-ring-track" cx="8.5" cy="8.5" r="7.5" fill="none"/><path class="cmp-ring-fill" id="cmp-ring-fill"/><path class="cmp-ring-arc" id="cmp-ring-arc" fill="none"/><path class="cmp-ring-spin" id="cmp-ring-spin" fill="none"/></svg>' })}
      ${button({ id: 'cmp-tasks', icon: '', label: t('cmp.tasks.aria'), cls: 'cmp-chip cmp-tasks', extra: ' hidden', text: '<span class="cmp-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="cmp-label" id="cmp-tasks-label"></span>' })}
      ${button({ id: 'cmp-agents', icon: '', label: t('cmp.agents'), cls: 'cmp-chip cmp-agents', extra: ' hidden', text: '<span class="cmp-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="cmp-label" id="cmp-agents-label"></span>' })}
      ${button({ id: 'cmp-model', icon: '', label: t('cmp.model'), cls: 'cmp-chip cmp-model', extra: ' aria-haspopup="true"', text: '<span class="cmp-model-name" id="cmp-model-name"></span><span class="cmp-model-effort" id="cmp-model-effort"></span>' })}
      <span class="cmp-spacer"></span>
      ${button({ id: 'cmp-log', icon: 'pass', label: t('cmp.log'), cls: 'cmp-btn cmp-log', extra: ' hidden aria-haspopup="dialog" aria-expanded="false" aria-controls="crd-log"', text: '<span class="cmp-log-count" id="cmp-log-count" aria-hidden="true" hidden></span>' })}
      <button type="button" class="cmp-clock" id="cmp-clock" hidden aria-haspopup="true" aria-label="${esc(t('cmp.ttl.title'))}">${use('clock')}<span class="cmp-clock-text" id="cmp-clock-text"></span></button>
      ${button({ id: 'cmp-mode', icon: 'shield', label: t('cmp.mode.aria'), cls: 'cmp-chip cmp-mode', extra: ' hidden aria-haspopup="true"', text: use('shield-off', 'icon icon-off') + '<span class="cmp-mode-name" id="cmp-mode-name"></span><span class="cmp-mode-short" id="cmp-mode-short"></span>' })}
      ${button({ id: 'cmp-more', icon: 'ellipsis', label: t('cmp.more'), extra: ' hidden aria-haspopup="true"' })}
      ${button({ id: 'cmp-queue', icon: 'add', label: t('cmp.queue'), cls: 'cmp-btn cmp-action cmp-queue', extra: ' hidden', text: `<span class="cmp-queue-text">${esc(t('cmp.queue'))}</span>` })}
      ${button({ id: 'cmp-stop', icon: 'stop-fill', label: t('cmp.stop'), cls: 'cmp-btn cmp-action cmp-stop', extra: ' hidden aria-keyshortcuts="Escape"' })}
      ${button({ id: 'cmp-send', icon: 'arrow-up', label: t('cmp.send'), cls: 'cmp-btn cmp-action cmp-send', extra: ' aria-disabled="true"' })}
    </div>
    <div class="cmp-pop" id="cmp-pop" role="dialog" hidden></div>
    <div class="crd-log" id="crd-log" role="dialog" aria-label="${esc(t('cmp.log'))}" aria-describedby="crd-notice" tabindex="-1" hidden>
      <div class="crd-log-head">
        <p class="crd-log-title">${esc(t('cmp.log'))}</p>
        <p class="crd-notice" id="crd-notice" hidden></p>
      </div>
      <div class="crd-history" id="crd-history"></div>
      <p class="crd-log-empty" id="crd-log-empty">${esc(t('cmp.log.empty'))}</p>
    </div>
  </div>
</footer>`;
}

module.exports = { composerHtml };
