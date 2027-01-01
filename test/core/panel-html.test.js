'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buildHtml, escapeHtml, policy } = require('../../src/core/panel-html');
const icons = require('../../src/core/panel-icons');
const tokens = require('../../src/core/panel-tokens');
const protocol = require('../../src/core/panel-protocol');

const NONCE = 'abcDEF0123456789xyz';
const base = { cspSource: 'https://*.vscode-cdn.net', nonce: NONCE, scriptUri: 'https://x.vscode-cdn.net/media/panel/panel.js', styleUri: 'https://x.vscode-cdn.net/media/panel/panel.css', title: 'Docs sweep' };
const html = (extra) => buildHtml({ ...base, ...extra });
const ids = (page) => [...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);

test('the policy forbids everything by default and allows scripts only with the nonce, no unsafe keyword', () => {
  const csp = policy(base.cspSource, NONCE);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, new RegExp(`script-src 'nonce-${NONCE}'(;|$)`));
  assert.doesNotMatch(csp, /unsafe-|\*(?!\.vscode)|data:|https?:(?!\/\/)/, 'no unsafe-inline, unsafe-eval, wildcard source or data: scheme');
  const page = html();
  assert.match(page, /<meta http-equiv="Content-Security-Policy" content="[^"]*script-src 'nonce-/);
});

test('every script and style element carries the nonce; one script is from a file, one is the boot script in the head, and the copy is a data block', () => {
  const page = html();
  const all = [...page.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
  for (const script of all) assert.match(script, new RegExp(`nonce="${NONCE}"`));
  const scripts = all.filter((s) => !/type="application\/json"/.test(s));
  assert.equal(scripts.length, 2);
  assert.doesNotMatch(scripts[0], /src=/, 'the boot script is inline');
  assert.ok(page.indexOf(scripts[0]) < page.indexOf('<link'), 'before the stylesheets');
  assert.match(scripts[1], /src="https:\/\/x\.vscode-cdn\.net\/media\/panel\/panel\.js"/);
  for (const style of page.matchAll(/<style\b[^>]*>/g)) assert.match(style[0], new RegExp(`nonce="${NONCE}"`));
  assert.equal([...page.matchAll(/<style\b/g)].length, 2, 'the tokens and the critical boot rules');
});

test('the History popover is in the header after the buttons, named, closed, and its script carries the nonce and loads from a file', () => {
  const page = html({ historyUri: 'https://x.vscode-cdn.net/media/panel/history.js' });
  const scripts = [...page.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(scripts.length, 5, 'the boot script, the copy, the cards\' copy, the page script and history.js');
  assert.match(scripts[4], new RegExp(`nonce="${NONCE}"`));
  assert.match(scripts[4], /src="https:\/\/x\.vscode-cdn\.net\/media\/panel\/history\.js"/);
  assert.ok(page.indexOf('id="history-pop"') > page.indexOf('id="new-chat"') && page.indexOf('id="history-pop"') < page.indexOf('id="column"'), 'inside the header');
  assert.match(page, /id="history-pop" role="dialog" aria-label="Chat history" hidden/);
  assert.match(page, /id="history-search" type="text" role="combobox" aria-expanded="true" aria-controls="history-list" aria-autocomplete="list" aria-label="Search this chat…"/);
  assert.match(page, /id="history-list" role="listbox" aria-label="Chat history"/);
  assert.match(page, /id="history-status" role="status"/);
  assert.match(page, /id="history"[^>]*aria-haspopup="dialog" aria-expanded="false" aria-controls="history-pop"/);
  for (const text of ['data-no-match="Nothing in this chat matches &quot;{query}&quot;"', 'data-count="{n} messages"', 'data-count-more="{n}+ messages"', 'data-you="You"', 'data-ai="AI"']) assert.ok(page.includes(text), text);
  assert.equal(html().includes('history.js'), false, 'without an address there is no history script');
  assert.equal(ids(page).length, new Set(ids(page)).size);
  assert.throws(() => html({ historyUri: 'a" onload="x' }), /not allowed/);
  assert.throws(() => html({ historyUri: 5 }), /not allowed/);
});

test('no inline event handler, no style attribute, no javascript: address, no iframe or object', () => {
  const page = html({ title: 'x' });
  assert.doesNotMatch(page, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(page, /\sstyle\s*=/i);
  assert.doesNotMatch(page, /javascript:|<iframe|<object|<embed|<form/i);
});

test('the page carries the protocol version and the tokens, and no literal colour anywhere but the sampled fixed values', () => {
  const page = html();
  assert.match(page, new RegExp(`<body data-protocol="${protocol.PROTOCOL_VERSION}">`));
  assert.ok(page.includes(tokens.toCss()));
  assert.deepEqual(tokens.literalColours(page.replace(tokens.toFixedCss(), '')), [], 'the only literals are the fixed colours per theme kind');
});

test('the header has the buttons in the contract order: the left group (folder, worktree, branch, diff, pull request), then task list, wide chat, bookmark, history, approvals, new chat, menu (owner 2026-12-23)', () => {
  const page = html();
  const order = ['dir', 'gt-wt', 'gt-branch', 'pill', 'gt-pr', 'title', 'todo', 'wide', 'bookmark', 'history', 'approvals', 'new-chat', 'session-menu-button'].map((id) => page.indexOf(` id="${id}"`));
  assert.ok(order.every((i) => i > 0), 'all present');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in order');
  assert.equal(new Set(ids(page)).size, ids(page).length, 'ids are unique');
});

test('every icon button has an accessible name and a tooltip, its glyph is decorative, and the pane has a name', () => {
  const page = html();
  // A dialog's close also carries the shared .ui-icon-button class (glyph.js, panel.css UI primitives).
  const buttons = [...page.matchAll(/<button\b[^>]*class="(?:ui-icon-button )?icon-button"[^>]*>/g)].map((m) => m[0]);
  assert.equal(buttons.length, 10, 'task list, approvals, decisions, wide chat, bookmark, history, new chat, session menu, pane close and dialog close');
  for (const b of buttons) {
    assert.match(b, /type="button"/);
    assert.match(b, /aria-label="[^"]+"/);
    assert.match(b, /title="[^"]+"/);
  }
  const header = page.split('<footer')[0];
  assert.equal([...header.matchAll(/<svg class="icon"[^>]*aria-hidden="true"/g)].length, 14, 'the nine icon buttons, the pane close, the folder glyph and the three git tag glyphs');
  assert.match(page, /<aside class="pane" id="pane" aria-labelledby="pane-title" tabindex="-1" hidden>/);
  assert.ok(!page.includes('agents-pane'), 'the Agents popup is built on its first open: no markup, no element in the page at rest');
  assert.match(page, /id="bookmark"[^>]*aria-pressed="false"[^>]*aria-controls="pane"/);
});

test('wide chat is in the page from its first paint: the root carries it and the button says what a press does', () => {
  const normal = html();
  assert.match(normal, /<html lang="en">/);
  assert.match(normal, /id="wide" aria-label="Use the full width" title="Use the full width" aria-pressed="false"/);
  const wide = html({ wide: true });
  assert.match(wide, /<html lang="en" data-wide>/);
  assert.match(wide, /id="wide" aria-label="Use the normal width" title="Use the normal width" aria-pressed="true"/);
  for (const other of [undefined, 'true', 1]) assert.match(html({ wide: other }), /<html lang="en">/, String(other));
});

test('the widths below which the wide chat button hides are the column and pane tokens', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'media', 'panel', 'panel.css'), 'utf8');
  const px = (name) => Number.parseFloat(tokens.SIZES[name]);
  const narrow = px('column-max') + 2 * px('column-margin');
  assert.ok(css.includes(`@media (max-width: ${narrow}px) {\n  .header .actions [id="wide"]`));
  assert.ok(css.includes(`@media (min-width: 640px) and (max-width: ${narrow + px('pane-width')}px) {\n  .panel[data-pane="open"] .header .actions [id="wide"]`));
});

test('the tooltips are the catalogue strings, including the toggled and disabled variants', () => {
  const page = html();
  for (const text of ['Bookmarks', 'Hide bookmarks', 'Chat history', 'New session', 'Session actions', 'Close bookmarks']) {
    assert.ok(page.includes(text), text);
  }
});

test('an untrusted title is escaped in text and attributes (markup, quotes, ampersands, Unicode)', () => {
  const title = '<img src=x onerror=alert(1)> "q" \'s\' & 日本語 😀';
  const page = html({ title });
  assert.ok(!page.includes('<img'));
  assert.ok(page.includes('&lt;img src=x onerror=alert(1)&gt; &quot;q&quot; &#39;s&#39; &amp; 日本語 😀'));
  assert.equal(escapeHtml('a&b<c>"d\'e'), 'a&amp;b&lt;c&gt;&quot;d&#39;e');
});

test('a weak nonce, a webview source that is not one source token, or an address that could leave its attribute is refused', () => {
  for (const nonce of ['', 'short', 'a'.repeat(15), 'a'.repeat(65), 'has space aaaaaaaaaaaa', "quote'aaaaaaaaaaaaaaa", undefined]) assert.throws(() => html({ nonce }), /nonce/, String(nonce));
  const bad = ['a" onload="x', "a' b", 'a>b', 'a;b', 'a,b', '', ' ', undefined, 5, "'unsafe-inline'", 'https://x.net unsafe-eval',
    'https://a.net\nhttps://b.net', 'https://a.net\t', ' https://a.net', 'https://a.net ', 'https://a.net  https://b.net', '*', 'https:', 'file:', 'data:',
    "'self' *", "'self' https:", "'self' 'unsafe-inline'", 'a b c d e'];
  for (const cspSource of bad) assert.throws(() => html({ cspSource }), /not allowed/, `cspSource ${JSON.stringify(cspSource)}`);
  for (const key of ['scriptUri', 'styleUri']) {
    for (const value of ['a" onload="x', "a' b", 'a>b', 'a b', 'a;b', undefined, 5]) assert.throws(() => html({ [key]: value }), /not allowed/, `${key} ${value}`);
  }
  assert.doesNotThrow(() => html({ nonce: 'a'.repeat(16) }));
  assert.doesNotThrow(() => html({ nonce: 'a'.repeat(64) }));
  assert.doesNotThrow(() => html({ cspSource: 'https://file%2B.vscode-resource.vscode-cdn.net' }));
  // The value VS Code gives today: a list of `'self'` and its resource origin (the 2.0 panel showed "could not load" before this).
  assert.doesNotThrow(() => html({ cspSource: "'self' https://*.vscode-cdn.net" }));
  assert.doesNotThrow(() => html({ cspSource: 'https://a.net https://b.net' }));
});

test('the policy can be widened for images and fonts only, with data:, blob:, \'self\' and the page\'s own source, and nothing else', () => {
  const own = base.cspSource;
  const widened = policy(own, NONCE, { 'img-src': [own, 'data:'], 'font-src': [own] });
  assert.match(widened, /default-src 'none'/);
  assert.match(widened, /img-src https:\/\/\*\.vscode-cdn\.net data:/);
  assert.match(widened, /font-src https:\/\/\*\.vscode-cdn\.net/);
  assert.match(widened, new RegExp(`script-src 'nonce-${NONCE}'(;|$)`));
  assert.doesNotMatch(widened, /unsafe/);
  for (const source of ['data:', 'blob:', "'self'", own]) assert.match(policy(own, NONCE, { 'img-src': [source] }), new RegExp('img-src ' + source.replace(/[*.]/g, '\\$&')), source);
  assert.match(html({ csp: { 'img-src': ['data:', 'blob:'] } }), /img-src data: blob:/);
  assert.equal(policy(own, NONCE, {}), policy(own, NONCE), 'no extra, no change');
});

test('a widening that opens a directive to the network is refused: wildcard, https:, a remote host, a scheme, a keyword', () => {
  const refused = (extra) => assert.throws(() => policy(base.cspSource, NONCE, extra), /cannot be widened/, JSON.stringify(extra));
  for (const source of ['*', 'https:', 'http:', 'file:', 'ws:', 'wss:', 'ftp:', 'https://example.com', 'http://example.com', 'example.com', '*.example.com', 'https://*.example.com',
    'https://*.vscode-cdn.net.evil.example', "'unsafe-inline'", "'unsafe-eval'", "'none'", "'strict-dynamic'", "'nonce-abc'", 'data', 'DATA:', 'data: https:', 'a b', 'data:;script-src *', 'x"y', 5, '']) {
    refused({ 'img-src': [source] });
    refused({ 'font-src': [source] });
    refused({ 'img-src': [base.cspSource, source] });
  }
  for (const extra of [{ 'script-src': ['data:'] }, { 'default-src': ["'self'"] }, { 'style-src': ['data:'] }, { 'connect-src': ['data:'] }, { 'frame-src': ['data:'] },
    { 'img-src': [] }, { 'img-src': 'data:' }, { 'img-src': undefined }, { 'img-src': null }]) refused(extra);
  assert.throws(() => html({ csp: { 'img-src': ['*'] } }), /cannot be widened/);
});

test('the New session button starts disabled, with the coming-soon tooltip, and carries every state label', () => {
  const page = html();
  assert.match(page, /id="new-chat" aria-label="New session is coming soon" title="New session is coming soon" aria-disabled="true"/);
  for (const text of ['data-label-soon="New session is coming soon"', 'data-off-nolive="No live session to add a directory to"']) assert.ok(page.includes(text), text);
});

test('every icon exists with a path, draws in currentColor, and is not a spark, star or asterisk', () => {
  for (const name of Object.keys(icons.ICONS)) {
    const markup = icons.svg(name);
    assert.match(markup, /(fill|stroke)="currentColor"/, 'drawn in currentColor, filled or (our own message-log) stroked');
    assert.match(markup, / d="M[^"]+"/);
  }
  assert.throws(() => icons.svg('sparkle'), /unknown icon/);
  assert.equal(Object.keys(icons.ICONS).length, 57, 'our own wide chat glyph, our own phone of the HTML view, five own glyphs of the tool bar of the viewer (minus, fit, source, preview, monitor), eleven own glyphs of the command views (plug, hook, sliders, gauge, pulse, server, compress, forward, lock, list, rewind), the wrap glyph of a code block, our own help glyph of the Explain button, our own picture marker of the History list, three own glyphs of the queue item (bin, pencil, arrow up), our own decisions fork of the header button, five header icons and nineteen of the transcript, with the solid bookmark, rewind, our own message-log, our own checklist glyph of the task list button, the diagram expand and copy-sheets glyphs, our own quote glyph and our own two shields of the approvals button');
  for (const name of ['bookmark', 'history', 'add', 'ellipsis', 'close', 'arrow-down', 'chevron-right', 'chevron-down', 'copy', 'error', 'info', 'check', 'file', 'edit', 'new-file', 'terminal', 'search', 'globe', 'hubot', 'tools', 'lightbulb', 'go-to-file', 'warning', 'discard', 'bookmark-solid', 'message-log', 'expand', 'copy-sheets', 'quote']) assert.ok(icons.ICONS[name], name);
  assert.match(icons.svg('add'), /viewBox="0 0 16 16"/);
});

test('the webview scripts read the version from the page, build no markup from messages and use no eval; every message type has a sender or a handler', () => {
  const read = (...parts) => fs.readFileSync(path.resolve(__dirname, '..', '..', ...parts), 'utf8');
  const header = read('media', 'panel', 'panel.js');
  const webviewDir = path.resolve(__dirname, '..', '..', 'src', 'webview');
  const files = fs.readdirSync(webviewDir, { recursive: true }).filter((f) => f.endsWith('.js'));
  const mediaDir = path.resolve(__dirname, '..', '..', 'media', 'panel');
  const mediaScripts = fs.readdirSync(mediaDir).filter((f) => f.endsWith('.js') && f !== 'panel.js').map((f) => read('media', 'panel', f));
  // One file is exempt, by its path and for one use: the HTML view's parser, whose result becomes only the document of its sandboxed
  // frame and never part of this page. The frame's sandbox and policy are the safety, not the parser (D-HTML; registry.test.js).
  const framed = path.join('renderers', 'html', 'document.js');
  const page = [...files.filter((f) => f !== framed).map((f) => read('src', 'webview', f)), ...mediaScripts, read('src', 'core', 'panel-boot.js')].join('\n');
  assert.match(header, /document\.body\.dataset\.protocol/);
  assert.doesNotMatch(header, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setTimeout\(\s*['"`]/);
  assert.doesNotMatch(page, /outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setTimeout\(\s*['"`]/);
  // innerHTML is set in exactly the places that make fixed or escaped markup: the Markdown output and fixed icons (dom.js),
  // the highlighter's output (colour.js); markdown.js only mentions it in a comment.
  const withInner = files.filter((f) => /innerHTML/.test(read('src', 'webview', f))).sort();
  assert.deepEqual(withInner, ['colour.js', 'dom.js', 'markdown.js']);
  const all = `${header}\n${page}`;
  for (const type of Object.keys(protocol.INBOUND)) assert.ok(all.includes(`'${type}'`), `a script sends ${type}`);
  for (const type of Object.keys(protocol.OUTBOUND)) assert.match(all, new RegExp(`\\b${type}\\b`), `a script handles ${type}`);
});

test('the header has the session folder button and the git tags in place of the drawn title; the heading stays, the region is named', () => {
  const page = html();
  const header = page.split('<footer')[0];
  const order = ['id="dir"', 'id="gtags"', 'id="gt-wt"', 'id="gt-branch"', 'id="pill"', 'id="gt-pr"', 'id="title"'].map((m) => header.indexOf(m));
  assert.ok(order.every((i) => i > 0) && [...order].sort((a, b) => a - b).join() === order.join(), `the folder, then its tags, then the heading that takes the room, then the context text: ${order}`);
  assert.match(page, /<div class="panel" id="panel" role="region" data-pane="closed">/);
  assert.match(page, /<button type="button" class="dir" id="dir" aria-label="[^"]+" title="[^"]+" hidden>/, 'hidden until the host names the folder');
  for (const id of ['gt-branch', 'gt-pr']) assert.match(page, new RegExp(`<button type="button" class="gtag" id="${id}" aria-label="[^"]+" title="[^"]+" hidden>`));
  assert.match(page, /<span class="gtag gtag-wt" id="gt-wt" role="img" hidden>/, 'the worktree tag is not a button; its name arrives with the worktree');
  assert.doesNotMatch(page, /hdr-ctx/, 'the context figure left the header: the composer ring is the one place');
  assert.doesNotMatch(page, /id="title" title=/, 'the heading has no tooltip: it is not drawn');
});

// G-12 (2026-12-24): the hidden Decisions button was built with the label and tooltip "undefined".
test('the Decisions button is named from the digest strings while it is still hidden; nothing on the page reads "undefined"', () => {
  const page = html();
  assert.match(page, /id="decisions" aria-label="Decisions" title="Decisions"/);
  assert.doesNotMatch(page, /="undefined"|>undefined</);
});
