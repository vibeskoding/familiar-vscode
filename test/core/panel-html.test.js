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

test('every script and style element carries the nonce; there is one script, from a file', () => {
  const page = html();
  const scripts = [...page.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0], new RegExp(`nonce="${NONCE}"`));
  assert.match(scripts[0], /src="https:\/\/x\.vscode-cdn\.net\/media\/panel\/panel\.js"/);
  for (const style of page.matchAll(/<style\b[^>]*>/g)) assert.match(style[0], new RegExp(`nonce="${NONCE}"`));
  assert.equal([...page.matchAll(/<style\b/g)].length, 1);
});

test('no inline event handler, no style attribute, no javascript: address, no iframe or object', () => {
  const page = html({ title: 'x' });
  assert.doesNotMatch(page, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(page, /\sstyle\s*=/i);
  assert.doesNotMatch(page, /javascript:|<iframe|<object|<embed|<form/i);
});

test('the page carries the protocol version and the tokens, and no literal colour anywhere', () => {
  const page = html();
  assert.match(page, new RegExp(`<body data-protocol="${protocol.PROTOCOL_VERSION}">`));
  assert.ok(page.includes(tokens.toCss()));
  assert.deepEqual(tokens.literalColours(page), []);
});

test('the header has the buttons in the contract order: title, pill, bookmark, history, add folder, new chat', () => {
  const page = html();
  const order = ['title', 'pill', 'bookmark', 'history', 'add-dir', 'new-chat'].map((id) => page.indexOf(` id="${id}"`));
  assert.ok(order.every((i) => i > 0), 'all present');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in order');
  assert.equal(new Set(ids(page)).size, ids(page).length, 'ids are unique');
});

test('every icon button has an accessible name and a tooltip, its glyph is decorative, and the pane has a name', () => {
  const page = html();
  const buttons = [...page.matchAll(/<button\b[^>]*class="icon-button"[^>]*>/g)].map((m) => m[0]);
  assert.equal(buttons.length, 5);
  for (const b of buttons) {
    assert.match(b, /type="button"/);
    assert.match(b, /aria-label="[^"]+"/);
    assert.match(b, /title="[^"]+"/);
  }
  assert.equal([...page.matchAll(/<svg\b[^>]*aria-hidden="true"/g)].length, 6);
  assert.match(page, /<aside class="pane" id="pane" aria-labelledby="pane-title" hidden>/);
  assert.match(page, /id="bookmark"[^>]*aria-pressed="false"[^>]*aria-controls="pane"/);
  assert.match(page, /id="add-dir"[^>]*aria-disabled="true"/, 'add folder starts disabled until the host says a chat is live');
});

test('the tooltips are the catalogue strings, including the toggled and disabled variants', () => {
  const page = html();
  for (const text of ['Bookmarks', 'Hide bookmarks', 'History', 'New chat', 'Add a folder to this chat', 'No live chat to add a folder to', 'Bookmarked replies', 'Close bookmarked replies', 'No bookmarks in this chat yet']) {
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

test('a weak nonce or an address that could leave its attribute is refused', () => {
  for (const nonce of ['', 'short', 'a'.repeat(15), 'a'.repeat(65), 'has space aaaaaaaaaaaa', "quote'aaaaaaaaaaaaaaa", undefined]) assert.throws(() => html({ nonce }), /nonce/, String(nonce));
  for (const key of ['cspSource', 'scriptUri', 'styleUri']) {
    for (const bad of ['a" onload="x', "a' b", 'a>b', 'a b', 'a;b', undefined, 5]) assert.throws(() => html({ [key]: bad }), /not allowed/, `${key} ${bad}`);
  }
  assert.doesNotThrow(() => html({ nonce: 'a'.repeat(16) }));
  assert.doesNotThrow(() => html({ nonce: 'a'.repeat(64) }));
});

test('every icon exists with a path, draws in currentColor, and is not a spark, star or asterisk', () => {
  for (const name of ['bookmark', 'history', 'add', 'root-folder', 'close']) {
    const markup = icons.svg(name);
    assert.match(markup, /fill="currentColor"/);
    assert.match(markup, / d="M[^"]+"/);
  }
  assert.throws(() => icons.svg('sparkle'), /unknown icon/);
  assert.equal(Object.keys(icons.ICONS).length, 5);
});

test('the webview script reads the version from the page, builds no markup from messages and uses no eval', () => {
  const js = fs.readFileSync(path.resolve(__dirname, '..', '..', 'media', 'panel', 'panel.js'), 'utf8');
  assert.match(js, /document\.body\.dataset\.protocol/);
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setTimeout\(\s*['"`]/);
  for (const type of Object.keys(protocol.INBOUND)) assert.ok(js.includes(`'${type}'`), `the script sends ${type}`);
  for (const type of protocol.OUTBOUND) assert.match(js, new RegExp(`\\b${type}\\b`), `the script handles ${type}`);
});
