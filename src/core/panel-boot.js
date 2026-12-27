'use strict';
// The first paint of the Familiar chat panel (no `vscode` import). Visual Studio Code shows a webview 200 ms after writing its page even
// when the stylesheets have not arrived (webview `pre/index.html`, `hookupOnLoadHandlers`), so on a slow or remote window the bare HTML
// was on screen: a large heading, default buttons, a plain text box. The page therefore carries, inline and under its nonce, the few
// rules that keep the app unseen and draw one loading state in theme colours, and a small script that reveals the app once, when every
// stylesheet and script is in and the host has spoken. A stylesheet or script that fails, or that is not in after STALL_MS, gives one
// sentence with Reload panel, never the bare page.

const { SIZES } = require('./panel-tokens');

/** After this long without the files the page says it could not load (files that arrive later still reveal it). */
const STALL_MS = 10000;
/** How long after the files the page waits for the host's first facts, so the app appears complete and not piece by piece. */
const FACTS_MS = 400;
/** A load shorter than this shows nothing but the empty background. */
const FLASH_MS = 150;
const CHECK_MS = 30;

/**
 * The critical rules. Everything but the boot layer is transparent (not `display: none`: the scripts measure, and the box can take the
 * focus) until `html[data-ready]`. The bar sits under the header and the line in the middle of the transcript, where the page's own
 * loading state is, so the reveal moves nothing.
 */
const bootCss = () => `html:not([data-ready]) body { overflow: hidden; }
html:not([data-ready]) body > :not(.boot) { opacity: 0 !important; pointer-events: none !important; }
html[data-ready] .boot { display: none; }
.boot { position: fixed; inset: 0; color: var(--vscode-descriptionForeground); font: 13px/1.4 ${SIZES['font-sans']}; }
.boot-wait { animation: boot-in 0s ${FLASH_MS}ms both; }
.boot-bar { position: absolute; inset-inline: 0; top: 35px; height: 2px; overflow: hidden; }
.boot-bar::before { content: ''; position: absolute; inset-block: 0; left: 0; width: 35%; background: var(--vscode-progressBar-background); animation: boot-slide 1200ms linear infinite; }
.boot-line { position: absolute; inset-inline: 0; top: 35px; bottom: 80px; display: flex; align-items: center; justify-content: center; margin: 0; padding: 0 24px; text-align: center; }
.boot-failed { display: none; position: absolute; inset: 0; flex-direction: column; gap: 12px; align-items: center; justify-content: center; padding: 0 24px; text-align: center; }
.boot-reload { border: 0; border-radius: 2px; padding: 4px 14px; font: inherit; cursor: pointer; color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
.boot-reload:hover { background: var(--vscode-button-hoverBackground); }
.boot-reload:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
html[data-failed] .boot-wait { display: none; }
html[data-failed] .boot-failed { display: flex; }
@keyframes boot-in { from { visibility: hidden; } to { visibility: visible; } }
@keyframes boot-slide { from { transform: translateX(-100%); } to { transform: translateX(286%); } }
@media (prefers-reduced-motion: reduce) { .boot-bar::before { width: 100%; animation: none; } }`;

/**
 * The boot script (put in the head before the stylesheets). It takes the page's one `acquireVsCodeApi` (panel.js reads `familiarApi`),
 * so Reload panel can ask the host even when no other script ran. `protocol` is the message protocol version.
 */
const bootScript = (protocol) => `(function () {
  var root = document.documentElement;
  var api = window.familiarApi = acquireVsCodeApi();
  var started = Date.now();
  var styledAt = 0;
  var broken = false;
  var heard = {};
  var timer;
  function reveal() {
    clearInterval(timer);
    delete root.dataset.failed;
    root.dataset.ready = 'true';
    window.dispatchEvent(new CustomEvent('familiar:revealed', { detail: { waited: Date.now() - started } }));
  }
  function styled() {
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    return document.readyState !== 'loading' && Array.prototype.every.call(links, function (link) { return Boolean(link.sheet); });
  }
  function factsHeard() { return Boolean(heard['composer.session'] && heard['transcript.init']); }
  function check() {
    if (broken || root.dataset.ready) return;
    if (!styled()) {
      if (Date.now() - started >= ${STALL_MS}) root.dataset.failed = 'true';
      return;
    }
    styledAt = styledAt || Date.now();
    if (factsHeard() || Date.now() - styledAt >= ${FACTS_MS}) reveal();
  }
  window.addEventListener('error', function (event) {
    var tag = event.target && event.target.tagName;
    if (tag !== 'LINK' && tag !== 'SCRIPT') return;
    broken = true;
    delete root.dataset.ready;
    root.dataset.failed = 'true';
  }, true);
  // The page drew the chat from the client's own copy: it is complete without a word of the host.
  window.addEventListener('familiar:copied', function () {
    heard['composer.session'] = heard['transcript.init'] = true;
    if (!root.dataset.ready) check();
  });
  window.addEventListener('message', function (event) {
    if (!event.data || typeof event.data.type !== 'string') return;
    heard[event.data.type] = true;
    // Looked at when the next frame is drawn, after the page's own listeners: the editor can slow the timers of a tab it has just shown.
    if (factsHeard() && !root.dataset.ready) window.requestAnimationFrame(check);
  });
  document.addEventListener('click', function (event) {
    if (event.target && event.target.id === 'boot-reload') api.postMessage({ v: ${Number(protocol)}, type: 'panel.reload' });
  });
  timer = setInterval(check, ${CHECK_MS});
}());`;

/** The boot layer: the bar and the line, and the failure sentence with its button. Every string is already escaped. */
const bootMarkup = ({ aria, line, failed, reload }) => `<div class="boot" id="boot">
  <div class="boot-wait"><div class="boot-bar" role="progressbar" aria-label="${aria}"></div><p class="boot-line" role="status">${line}</p></div>
  <div class="boot-failed" role="alert"><span>${failed}</span><button type="button" class="boot-reload" id="boot-reload">${reload}</button></div>
</div>`;

module.exports = { bootCss, bootScript, bootMarkup, STALL_MS, FACTS_MS };
