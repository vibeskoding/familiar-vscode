'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buildHtml } = require('../../src/core/panel-html');
const { cardHtml, copyBlock, jsonForPage } = require('../../src/core/card-html');
const { composerHtml } = require('../../src/core/composer-html');
const composerCopy = require('../../src/core/composer-copy');
const cardCopy = require('../../src/core/card-copy');
const cardTokens = require('../../src/core/card-tokens');
const tokens = require('../../src/core/panel-tokens');
const protocol = require('../../src/core/panel-protocol');

const NONCE = 'abcdefghijklmnop1234';
const MEDIA = path.resolve(__dirname, '..', '..', 'media', 'panel');
const base = { cspSource: 'https://x.vscode-cdn.net', nonce: NONCE, scriptUri: 'https://x.vscode-cdn.net/media/panel/panel.js', styleUri: 'https://x.vscode-cdn.net/media/panel/panel.css', title: 'T' };
const cardUris = { logic: 'https://x.vscode-cdn.net/media/panel/card-logic.js', script: 'https://x.vscode-cdn.net/media/panel/cards.js', style: 'https://x.vscode-cdn.net/media/panel/cards.css' };
const css = fs.readFileSync(path.join(MEDIA, 'cards.css'), 'utf8');
const js = fs.readFileSync(path.join(MEDIA, 'cards.js'), 'utf8');

test('the page loads the card scripts after the panel script, in order, each with the nonce, and the card style', () => {
  const page = buildHtml({ ...base, cardUris });
  const scripts = [...page.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*>/g)].map((m) => m[1].split('/').pop());
  assert.deepEqual(scripts, ['panel.js', 'card-logic.js', 'cards.js']);
  for (const tag of page.matchAll(/<script\b[^>]*>/g)) assert.match(tag[0], new RegExp(`nonce="${NONCE}"`));
  assert.match(page, /<link rel="stylesheet" href="https:\/\/x\.vscode-cdn\.net\/media\/panel\/cards\.css">/);
  assert.ok(page.indexOf('id="crd"') > page.indexOf('id="pane"') && page.indexOf('id="crd"') < page.indexOf('familiar-card-copy'), 'the region follows the body');
});

test('without card addresses the page still builds, and an address that could leave its attribute is refused', () => {
  assert.doesNotMatch(buildHtml(base), /cards\.js/);
  for (const bad of ['a b', 'a"b', "a'b", 'a<b', 'a;b']) assert.throws(() => buildHtml({ ...base, cardUris: { ...cardUris, script: bad } }), /not allowed/, bad);
});

test('the region has every element cards.js looks up, once each, and is hidden until there is something to show', () => {
  const html = cardHtml((key) => cardCopy.webviewCopy()[key]);
  const composer = composerHtml((key) => composerCopy.COPY[key] || key);
  for (const [markup, ids] of [[html, ['crd', 'crd-list', 'crd-bar', 'crd-bar-text', 'crd-review', 'crd-live']], [composer, ['cmp-log', 'cmp-log-count', 'crd-log', 'crd-notice', 'crd-history', 'crd-log-empty']]]) {
    for (const id of ids) {
      assert.equal([...markup.matchAll(new RegExp(`id="${id}"`, 'g'))].length, 1, id);
      assert.ok(js.includes(`'${id}'`), `cards.js looks up ${id}`);
    }
  }
  assert.doesNotMatch(composer, /\sstyle\s*=/i);
  assert.match(html, /<section class="crd" id="crd"[^>]*hidden>/);
  assert.match(html, /id="crd-bar"[^>]*hidden/);
  assert.match(html, /role="status" aria-live="polite"/);
  assert.doesNotMatch(html, /\son[a-z]+\s*=|\sstyle\s*=/i);
});

test('the copy block is JSON that cannot close its script element, and holds every key the page reads', () => {
  const block = copyBlock(NONCE, { ...cardCopy.webviewCopy(), evil: '</script><img src=x onerror=alert(1)> & \u2028' });
  assert.match(block, /^<script type="application\/json" id="familiar-card-copy" nonce="abcdefghijklmnop1234">/);
  assert.doesNotMatch(block.replace(/^<script[^>]*>|<\/script>$/g, ''), /<|>|&|\u2028/, 'no angle bracket, ampersand or line separator inside');
  assert.equal(JSON.parse(block.replace(/^<script[^>]*>|<\/script>$/g, '')).evil.startsWith('</script>'), true);
  assert.equal(jsonForPage('<>&'), '"\\u003c\\u003e\\u0026"');
  for (const key of cardCopy.WEBVIEW_KEYS) assert.ok(Object.prototype.hasOwnProperty.call(cardCopy.COPY, key), key);
  for (const match of js.matchAll(/\bt\('([a-z.]+)'/g)) assert.ok(cardCopy.WEBVIEW_KEYS.includes(match[1]), `cards.js reads ${match[1]} but the page is not given it`);
  for (const match of js.matchAll(/NOTICES = \{([^}]*)\}/g)) for (const key of match[1].matchAll(/'([a-z.]+)'/g)) assert.ok(cardCopy.WEBVIEW_KEYS.includes(key[1]), key[1]);
});

test('card copy: the catalogue words of the contract, filled in, and an unknown key is a mistake', () => {
  assert.equal(cardCopy.copy('card.edit.title', { file: 'a.md' }), 'Make this change to a.md?');
  assert.equal(cardCopy.copy('card.state.elsewhere', { client: 'phone' }), 'Answered on phone');
  assert.equal(cardCopy.copy('need.bar.n', { n: 3 }), 'Needs you · 3 waiting');
  assert.equal(cardCopy.copy('card.escape', { hex: '202E' }), 'U+202E');
  assert.throws(() => cardCopy.copy('card.nope'), /unknown card copy key/);
  assert.equal(cardCopy.COPY['card.risk.outside'], 'Outside the project');
  assert.equal(cardCopy.COPY['card.opt.tell'], 'Deny and say what to do instead…');
});

test('the card stylesheet and script use no literal colour, only tokens that exist, and the card tokens are in the page root', () => {
  assert.deepEqual(tokens.literalColours(css), []);
  assert.deepEqual(tokens.literalColours(js), []);
  const defined = new Set(Object.keys(tokens.ALL).map((n) => `--familiar-${n}`));
  const used = new Set([...css.matchAll(/var\((--[a-z-]+)/g)].map((m) => m[1]));
  for (const name of used) assert.ok(defined.has(name), `${name} is not a token`);
  assert.ok(!/var\(--vscode-/.test(css), 'colours reach the stylesheet only through tokens');
  for (const name of Object.keys({ ...cardTokens.SIZES, ...cardTokens.COLOURS })) assert.ok(defined.has(`--familiar-${name}`), name);
  for (const [name, value] of Object.entries(cardTokens.COLOURS)) assert.match(value, /^var\(--vscode-/, name);
  const verbatim = /\.crd-input,\s*\.crd-preview \{([^}]*)\}/.exec(css)[1];
  assert.doesNotMatch(verbatim, /overflow:|max-height:/, 'FC-CRD-10: the verbatim block is whole; the one scroller is what holds it');
});

test('the card script builds no markup from a message and uses no eval; it sends and handles every card message', () => {
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setTimeout\(\s*['"`]/);
  for (const type of Object.keys(protocol.INBOUND).filter((t) => t.startsWith('card.'))) assert.ok(js.includes(`'${type}'`), `cards.js sends ${type}`);
  for (const type of Object.keys(protocol.OUTBOUND).filter((t) => t.startsWith('card.'))) assert.ok(js.includes(`'${type}'`), `cards.js handles ${type}`);
});
