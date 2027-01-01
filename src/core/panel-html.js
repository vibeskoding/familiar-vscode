'use strict';
// The page of the Familiar chat panel (no `vscode` import): a strict Content-Security-Policy, nonce on every script and style, no
// inline event handler and no style attribute. The host passes the webview's own `cspSource` and the two resource addresses; the
// design tokens go into one nonce'd style element, the rest of the look is `media/panel/panel.css`, the behaviour `panel.js`.
const { PROTOCOL_VERSION } = require('./panel-protocol');
const { toCss } = require('./panel-tokens');
const { lineHeightCss } = require('./line-height');
const { svg } = require('./panel-icons');
const { normalizeWidth } = require('./chat-width');
const { webviewCopy, transcriptCopy } = require('./panel-copy');
const { bootCss, bootScript, bootMarkup } = require('./panel-boot');
const { storeScript } = require('./client-store');
const cardCopy = require('./card-copy');
const digestCopy = require('./digest-copy');
const { cardHtml, copyBlock } = require('./card-html');
const { composerHtml } = require('./composer-html');
const { sprite, spareIcons, usedIcons, use } = require('./composer-icons');

const NONCE_PATTERN = /^[A-Za-z0-9]{16,64}$/;
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** `value` safe in element text and in a double-quoted attribute. O(length). */
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/**
 * The icon sprite holds only the icons the page's markup uses (about 14 of 67: a symbol and its path are 2 elements each, and the budget counts
 * elements); the others travel as data in an attribute of the sprite (no extra element) and `ensureIcon` of panel.js adds a symbol when a script first draws it. O(length + icons).
 */
function withSprite(page) {
  const used = usedIcons(page);
  return page.replace('<!--sprite-->', () => sprite(used, JSON.stringify(spareIcons(used))));
}

/** `value` as JSON that is safe inside a script element: `<`, `>` and `&` and the two line separators are written as escapes, so no text can close the element. O(length). */
const jsonForPage = (value) => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** The directives a later epic may widen (transcript images, fonts), and nothing else: `default-src 'none'` and the script rule stay. */
const EXTRA_DIRECTIVES = Object.freeze(['img-src', 'font-src']);
/** The sources a widening may name besides the page's own `cspSource`: inline data, blob URLs and the page's own origin. Never a wildcard, a remote host or a bare scheme such as `https:`. */
const EXTRA_SOURCES = Object.freeze(['data:', 'blob:', "'self'"]);
/** The webview's own source: ONE token made of URL characters (no space, newline, quote, `;` or `,`), never a keyword. */
const SOURCE_TOKEN = /^[A-Za-z0-9*.:/_+%@-]+$/;

/**
 * True when `value` is one CSP source token (the webview's `cspSource`): a list, a newline, an `unsafe-` keyword, a bare wildcard and a
 * bare scheme (`https:`, `file:`) are refused, not split or trimmed, because the page's own source must name one origin.
 */
const isSourceToken = (value) => typeof value === 'string' && SOURCE_TOKEN.test(value) && !/unsafe/i.test(value) && value !== '*' && !value.endsWith(':');
/** At most this many tokens in the webview's own source list (VS Code gives one or two, e.g. `'self' https://*.vscode-cdn.net`). */
const MAX_SOURCE_TOKENS = 4;

/**
 * The webview's own `cspSource` as its tokens, or undefined when it is not a short list of CSP sources: tokens separated by single
 * spaces, each `'self'` or one source token as `isSourceToken` defines it; no newline, tab, leading or trailing space. O(length).
 */
function sourceTokens(value) {
  if (typeof value !== 'string' || value === '' || /[^\x21-\x7e ]/.test(value) || value !== value.trim() || value.includes('  ')) return undefined;
  const tokens = value.split(' ');
  if (tokens.length > MAX_SOURCE_TOKENS) return undefined;
  return tokens.every((t) => t === "'self'" || isSourceToken(t)) ? tokens : undefined;
}

/**
 * The policy: nothing by default; scripts only with the nonce; styles from the extension's own folder and the nonce'd tokens.
 * `extra` widens one of EXTRA_DIRECTIVES at a time with a list drawn only from `data:`, `blob:`, `'self'` and `cspSource` itself, for
 * example `{ 'img-src': [cspSource, 'data:'] }`; any other directive and any other source (a wildcard, `https:`, a remote host, a
 * scheme, a keyword) is refused.
 */
function policy(cspSource, nonce, extra = {}) {
  const directives = [
    "default-src 'none'",
    `style-src ${cspSource} 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
    "base-uri 'none'",
    "form-action 'none'",
  ];
  const allowed = [...EXTRA_SOURCES, ...(sourceTokens(cspSource) || [])];
  for (const [name, sources] of Object.entries(extra)) {
    if (!EXTRA_DIRECTIVES.includes(name) || !Array.isArray(sources) || !sources.length || !sources.every((t) => allowed.includes(t))) {
      throw new Error(`the policy cannot be widened with ${name}`);
    }
    directives.push(`${name} ${sources.join(' ')}`);
  }
  return directives.join('; ');
}

/** A header icon button: the name is on the button, the glyph is decorative. `cls` adds classes (`ui-icon-button` for a dialog's close). */
function iconButton({ id, icon, label, cls = '', extra = '' }) {
  return `<button type="button" class="${cls ? `${cls} ` : ''}icon-button" id="${id}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"${extra}>${svg(icon)}</button>`;
}

const menuButton = (t) => iconButton({ id: 'session-menu-button', icon: 'ellipsis', label: t('smn.button'), extra: ' aria-haspopup="menu" aria-expanded="false" aria-controls="session-menu"' });

/** The items of the session menu in order; `null` is a separator. `gate` names the `controls` field that can switch the item off. */
const MENU = Object.freeze([
  ['terminal', 'terminal'], ['shell'], ['rename', 'session'], ['fork', 'fork'], ['dismiss', 'dismiss'], ['changeDir', 'move'], ['addDir', 'addDir'], ['manageDir', 'session'], ['wideChat'], ['fullWidth'], null,
  ['compact', 'compact'], null,
  ['copyTitle'], ['copyId'], ['copyDir'], null,
  ['report'],
  ['delete', 'session'],
]);

/** The shortcut of Open Claude TUI on its item: hidden until the page says which platform it runs on (webview/session-menu.js). */
const terminalKey = (t) => `<span class="smn-key" aria-hidden="true" data-other="${escapeHtml(t('smn.terminal.key'))}" data-mac="${escapeHtml(t('smn.terminal.key.mac'))}" hidden></span>`;

/** The two rows that give the chat another width: checked while it has it, and one press takes it back to normal. */
const WIDTH_ITEMS = Object.freeze({ wideChat: 'wide', fullWidth: 'full' });

/** One row of the session menu. */
function menuItem(t, [name, gate], width) {
  const choice = WIDTH_ITEMS[name];
  const role = choice ? `role="menuitemcheckbox" aria-checked="${choice === width}" data-choice="${choice}"` : 'role="menuitem"';
  const end = choice ? svg('check', 'smn-check') : name === 'terminal' ? terminalKey(t) : '';
  return `<button type="button" ${role} tabindex="-1" class="ui-row smn-item${name === 'delete' ? ' smn-danger' : ''}" data-item="${name}"${name === 'report' ? ' data-report="other" hidden' : ''}${gate ? ` data-gate="${gate}"` : ''}>${escapeHtml(t(`smn.${name}`))}${end}</button>`;
}

/** The session menu (the page switches items off with the reasons below, fills in the shortcut of one and posts the item's name). */
function sessionMenu(t, width) {
  const reasons = ['notBackground', 'terminal', 'elsewhere', 'session', 'noLive', 'soon', 'compact', 'fork', 'untrusted', 'outside', 'forking'].map((name) => ` data-off-${name.toLowerCase()}="${escapeHtml(t(`smn.off.${name}`))}"`).join('');
  const items = MENU.map((row) => (row ? menuItem(t, row, width) : '<div role="separator" class="smn-sep"></div>')).join('');
  return `<div class="session-menu" id="session-menu" role="menu" aria-label="${escapeHtml(t('smn.button'))}" hidden${reasons}>${items}</div>
    <p class="smn-toast" id="smn-toast" role="status" aria-live="polite" data-copied="${escapeHtml(t('smn.copied'))}"></p>`;
}

/** Manage Directory: a modal with the primary folder, the added ones and how to remove one. The page fills the list. */
function dirsDialog(t) {
  const data = ['primary', 'primary.tip', 'session', 'settings', 'none', 'loading'].map((name) => ` data-${name.replace('.', '-')}="${escapeHtml(t(`dirs.${name}`))}"`).join('');
  return `<div class="dirs-layer" id="dirs-layer" hidden>
    <div class="ui-dialog dirs-dialog" id="dirs-dialog" role="dialog" aria-modal="true" aria-labelledby="dirs-title" tabindex="-1"${data}>
      <div class="ui-head dirs-head"><h2 class="ui-title dirs-title" id="dirs-title">${escapeHtml(t('dirs.title'))}</h2>${iconButton({ id: 'dirs-close', icon: 'close', label: t('dirs.close'), cls: 'ui-icon-button' })}</div>
      <ul class="dirs-list" id="dirs-list" aria-live="polite"></ul>
      <p class="dirs-hint" id="dirs-hint">${escapeHtml(t('dirs.hint'))}</p>
      <div class="ui-foot dirs-actions">
        <button type="button" class="dgs-btn" id="dirs-terminal">${escapeHtml(t('smn.terminal'))}</button>
        <button type="button" class="dgs-btn dgs-rec" id="dirs-add">${escapeHtml(t('smn.addDir'))}</button>
      </div>
    </div>
  </div>`;
}

/** The History popover: a search field, the list of this chat's messages and one status line; the page fills the list, the strings with `{n}` or `{query}` are templates. */
function historyPopover(t) {
  const templates = {
    count: 'hist.count', 'count-one': 'hist.count.one', 'count-more': 'hist.count.more', 'no-match': 'hist.noMatch', loading: 'hist.loading', searching: 'hist.searching',
    empty: 'hist.empty', error: 'hist.error', you: 'hist.you', ai: 'hist.ai', pics: 'hist.pics', 'pics-n': 'hist.pics.n',
  };
  const data = Object.entries(templates).map(([name, key]) => ` data-${name}="${escapeHtml(t(key))}"`).join('');
  return `<div class="history" id="history-pop" role="dialog" aria-label="${escapeHtml(t('hist.aria'))}" hidden${data}>
      <div class="history-search-row">${svg('search')}<input class="history-search" id="history-search" type="text" role="combobox" aria-expanded="true" aria-controls="history-list" aria-autocomplete="list" aria-label="${escapeHtml(t('hist.search'))}" placeholder="${escapeHtml(t('hist.search'))}" autocomplete="off" spellcheck="false"></div>
      <ul class="history-list" id="history-list" role="listbox" aria-label="${escapeHtml(t('hist.aria'))}"></ul>
      <p class="history-status" id="history-status" role="status"></p>
    </div>`;
}

/**
 * The HTML of one panel. `title` is the session label shown until the `init` message arrives. Throws when the nonce is not a
 * random-looking token, `cspSource` is not a short list of CSP source tokens, or an address holds anything that could leave its attribute.
 * `csp` is the optional widening of `policy`; `client` names the chat's copy on the client (client-store.js `storeScript`), without it the page keeps none.
 * O(length).
 */
function buildHtml({ cspSource, nonce, scriptUri, styleUri, composerUris = {}, cardUris = {}, sqStyleUri, agentsStyleUri, historyUri, motionUri, title, copy = webviewCopy(), lang = 'en', csp = {}, transcript, reserveApprovals = false, starting = false, lineHeight, width = 'normal', client }) {
  if (!NONCE_PATTERN.test(nonce)) throw new Error('the nonce must be 16 to 64 letters and digits');
  if (!sourceTokens(cspSource)) throw new Error('the webview source of the page holds a character that is not allowed');
  const extraUris = transcript ? [transcript.scriptUri, transcript.styleUri, transcript.assetBase] : [];
  for (const value of [scriptUri, styleUri, ...Object.values(composerUris), ...Object.values(cardUris), ...(sqStyleUri === undefined ? [] : [sqStyleUri]), ...(agentsStyleUri === undefined ? [] : [agentsStyleUri]), ...extraUris, ...(historyUri === undefined ? [] : [historyUri]), ...(motionUri === undefined ? [] : [motionUri])]) if (typeof value !== 'string' || /["'<>\s;]/.test(value)) throw new Error('an address of the page holds a character that is not allowed');
  const t = (key) => copy[key];
  const chosen = normalizeWidth(width);
  const bookmark = iconButton({
    id: 'bookmark', icon: 'bookmark', label: t('hdr.bookmark'),
    extra: ` aria-pressed="false" aria-controls="pane" data-label="${escapeHtml(t('hdr.bookmark'))}" data-label-on="${escapeHtml(t('hdr.bookmark.on'))}"`,
  });
  // Ours: the state of the session's approvals. Both glyphs are in the markup and the state shows one (and the dot); the button stays unseen until the host says which state it is (`card.approvals`), so it never claims one on a guess.
  const cardText = cardCopy.webviewCopy();
  const approvals = `<button type="button" class="icon-button" id="approvals" data-state="unknown"${reserveApprovals ? ' data-reserve="true"' : ''} aria-label="${escapeHtml(cardText['card.appr.watching'])}" title="${escapeHtml(cardText['card.appr.watching'])}" aria-haspopup="dialog" aria-expanded="false">${svg('shield-check', 'appr-ok')}${svg('shield-slash', 'appr-off')}<span class="appr-dot" aria-hidden="true"></span></button>`;
  // The task list button: hidden until the session has a list (the page script shows it, names it with the summary and opens its popover).
  const todo = iconButton({
    id: 'todo', icon: 'checklist', label: t('hdr.todo'), extra: ' hidden aria-haspopup="dialog" aria-expanded="false" data-state="none"',
  });
  // Ours: the decision digest (questions that wait for the user, decisions made for them). Hidden until the host counts at least one; it takes no room while hidden.
  const decisions = iconButton({
    id: 'decisions', icon: 'decisions', label: digestCopy.COPY['digest.menu'], extra: ' hidden aria-haspopup="dialog" aria-expanded="false" data-state="none"',
  }).replace('</button>', '<span class="dec-badge" aria-hidden="true" hidden></span></button>');
  const history = iconButton({
    id: 'history', icon: 'history', label: t('hdr.history'), extra: ' aria-haspopup="dialog" aria-expanded="false" aria-controls="history-pop"',
  });
  const newChat = iconButton({
    id: 'new-chat', icon: 'add', label: t('hdr.new.soon'),
    extra: ` aria-disabled="true" data-label="${escapeHtml(t('hdr.new'))}" data-label-soon="${escapeHtml(t('hdr.new.soon'))}"`,
  });
  const page = `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}"${chosen === 'normal' ? '' : ` data-width="${chosen}"`}>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy(cspSource, nonce, csp)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style nonce="${nonce}">
${toCss()}${lineHeightCss(lineHeight)}</style>
<style nonce="${nonce}">
${bootCss()}</style>
<script nonce="${nonce}">${bootScript(PROTOCOL_VERSION)}</script>
${client ? `<script nonce="${nonce}">${storeScript(client)}</script>\n` : ''}<link rel="stylesheet" href="${styleUri}">${composerUris.style ? `\n<link rel="stylesheet" href="${composerUris.style}">` : ''}${cardUris.style ? `\n<link rel="stylesheet" href="${cardUris.style}">` : ''}
${sqStyleUri ? `<link rel="stylesheet" href="${sqStyleUri}">\n` : ''}${transcript ? `<link rel="stylesheet" href="${transcript.styleUri}">\n<link rel="stylesheet" href="${transcript.assetBase}/renderers.css">\n` : ''}${agentsStyleUri ? `<link rel="stylesheet" href="${agentsStyleUri}">\n` : ''}${motionUri ? `<link rel="stylesheet" href="${motionUri}">\n` : ''}</head>
<body data-protocol="${PROTOCOL_VERSION}">
<!--sprite-->
${bootMarkup({ aria: escapeHtml(t('st.loading.aria') || ''), line: escapeHtml(t(starting ? 'st.loading.starting' : 'st.loading') || ''), failed: escapeHtml(t('st.boot.failed') || ''), reload: escapeHtml(t('st.boot.reload') || '') })}
<div class="panel" id="panel" role="region" data-pane="closed">
  <header class="header" id="header">
    <!-- Header order, left to right (owner, 2026-12-23). Left group: session folder, worktree ("wtree"), branch, diff pill, pull request. The title is not drawn (the tab shows the session name) and takes the room in between. Right group: task list, decisions (ours), bookmark, history, approvals (ours), new chat, session menu. A hidden button takes no room. -->
    <div class="header-inner">
      <button type="button" class="dir" id="dir" aria-label="${escapeHtml(t('hdr.dir'))}" title="${escapeHtml(t('hdr.dir'))}" hidden>${use('folder')}<span class="dir-parent" id="dir-parent"></span><span class="dir-name" id="dir-name"></span></button>
      <div class="gtags" id="gtags">
        <span class="gtag gtag-wt" id="gt-wt" role="img" hidden>${use('repo-forked')}<span class="gtag-text">${escapeHtml(t('hdr.git.worktree'))}</span></span>
        <button type="button" class="gtag" id="gt-branch" aria-label="${escapeHtml(t('hdr.git.branch'))}" title="${escapeHtml(t('hdr.git.branch'))}" hidden>${use('git-branch')}<span class="gtag-text" id="gt-branch-text"></span></button>
        <button type="button" class="pill" id="pill" hidden><span class="figure added" id="pill-added"></span><span class="figure removed" id="pill-removed" hidden></span></button>
        <button type="button" class="gtag" id="gt-pr" aria-label="${escapeHtml(t('hdr.git.pr'))}" title="${escapeHtml(t('hdr.git.pr'))}" hidden>${use('git-pull-request')}<span class="gtag-text" id="gt-pr-text"></span></button>
      </div>
      <h1 class="title" id="title">${escapeHtml(title)}</h1>
      ${todo}
      ${decisions}
      <div class="actions">
        ${bookmark}
        ${history}
        ${approvals}
        ${newChat}
        ${menuButton(t)}
      </div>
    </div>
    ${historyPopover(t)}
    ${sessionMenu(t, chosen)}
    <div class="load-bar" id="load-bar" role="progressbar" aria-label="${escapeHtml(copy['st.loading.aria'] || '')}" hidden></div>
  </header>
  <div class="body">
    <main class="column" id="column">
${transcript ? transcriptMarkup(transcript, copy) : ''}    </main>
    <div class="sq" id="sq" hidden></div>
    <aside class="pane" id="pane" aria-labelledby="pane-title" tabindex="-1" hidden>
      <div class="pane-header">
        ${svg('bookmark')}
        <h2 class="pane-title" id="pane-title">${escapeHtml(t('bm.title'))}</h2>
        ${iconButton({ id: 'pane-close', icon: 'close', label: t('bm.close') })}
      </div>
      <div class="pane-body bm-body" id="pane-body"></div>
    </aside>
  </div>
  <div class="dock" id="dock">
    ${cardHtml((key) => cardText[key])}
    ${composerHtml(t, transcript ? pluginMarkup(t) : undefined)}
  </div>
  ${dirsDialog(t)}
</div>
<script type="application/json" id="familiar-copy" nonce="${nonce}">${jsonForPage(copy)}</script>${transcript ? `\n<script type="application/json" id="familiar-tx-copy" nonce="${nonce}">${jsonForPage(transcriptCopy())}</script>` : ''}
${copyBlock(nonce, cardText)}
<script nonce="${nonce}" src="${scriptUri}"></script>${composerUris.logic ? `\n<script nonce="${nonce}" src="${composerUris.logic}"></script>` : ''}${composerUris.recall ? `\n<script nonce="${nonce}" src="${composerUris.recall}"></script>` : ''}${composerUris.outbox ? `\n<script nonce="${nonce}" src="${composerUris.outbox}"></script>` : ''}${composerUris.script ? `\n<script nonce="${nonce}" src="${composerUris.script}"></script>` : ''}${cardUris.logic ? `\n<script nonce="${nonce}" src="${cardUris.logic}"></script>` : ''}${cardUris.script ? `\n<script nonce="${nonce}" src="${cardUris.script}"></script>` : ''}
${historyUri === undefined ? '' : `<script nonce="${nonce}" src="${historyUri}"></script>\n`}${transcript ? `<script nonce="${nonce}" src="${transcript.assetBase}/shared.js"></script>\n<script nonce="${nonce}" src="${transcript.scriptUri}"></script>\n` : ''}</body>
</html>
`;
  return withSprite(page);
}

/**
 * The plugin tray and its button (webview/plugin-panel.js fills the tray, and shows both while there is something to show). The button stands at
 * the corner of the message box and the tray comes out from behind it. Not a live region: it changes as often as a plugin draws.
 */
function pluginMarkup(t) {
  const copy = (key) => escapeHtml(t(key) || '');
  const states = ['done', 'running', 'waiting', 'failed', 'warning', 'paused'].map((state) => ` data-${state}="${copy(`plugin.state.${state}`)}"`).join('');
  return {
    tray: `<section class="plg" id="plugin-panel" aria-label="${copy('plugin.title')}" data-drawn="${copy('plugin.drawn')}"${states} hidden>
    <div class="plg-in" role="group" aria-label="${copy('plugin.title')}" tabindex="0"></div>
  </section>`,
    toggle: `<button type="button" class="plg-toggle" id="plg-toggle" aria-controls="plugin-panel" aria-pressed="true" data-show="${copy('plugin.show')}" data-hide="${copy('plugin.hide')}" hidden><svg class="plg-tray" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" d="M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM2.5 7.5h11"/><path class="plg-fill" fill="currentColor" d="M3 3h10v4.5H3z"/></svg><svg class="plg-dial" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" hidden><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-opacity="0.28" stroke-width="2.5"/><circle class="plg-dial-arc" cx="8" cy="8" r="5.5" fill="none" stroke-width="2.5" pathLength="100" stroke-dasharray="0 100" transform="rotate(-90 8 8)"/></svg></button>`,
  };
}

/**
 * The mount of the transcript (epic E3): a status line, the scrolling list (a `log` region: new turns are announced politely), the
 * jump-to-latest button and the working line. The page script fills the rows; every string reaches the page as text. `assetBase`
 * is the folder of the bundled language and diagram files.
 */
function transcriptMarkup(transcript, copy) {
  return `      <div class="transcript" id="transcript" data-assets="${transcript.assetBase}">
        <div class="tx-status" id="tx-status" role="status" aria-live="polite" hidden></div>
        <div class="tx-scroller" id="tx-scroller" tabindex="0" role="log" aria-live="off" aria-relevant="additions" aria-label="${escapeHtml(copy['trn.list.aria'] || '')}">
          <div class="tx-pinned" id="tx-pinned" hidden></div>
          <div class="tx-spacer" id="tx-spacer"><div class="tx-rows" id="tx-rows"></div></div>
        </div>
        <button type="button" class="tx-latest" id="tx-latest" hidden aria-label="${escapeHtml(copy['trn.scrollEnd'] || '')}" title="${escapeHtml(copy['trn.scrollEnd'] || '')}">${svg('arrow-down')}<span class="tx-dot" id="tx-dot" hidden></span></button>
      </div>
`;
}

module.exports = { buildHtml, escapeHtml, jsonForPage, policy, transcriptMarkup, sourceTokens, NONCE_PATTERN };
