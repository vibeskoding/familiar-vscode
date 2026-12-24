'use strict';
// Static checks of the digest's page files: the stylesheet uses only tokens that exist and no literal colour or length, every copy key the page
// asks for exists and reaches the transcript page, the chip markup is in the composer, and no file builds markup from a string.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const tokens = require('../../src/core/panel-tokens');
const copy = require('../../src/core/panel-copy');
const { composerHtml } = require('../../src/core/composer-html');

const ROOT = path.join(__dirname, '..', '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const digestCss = (css) => css.slice(css.indexOf('The decision digest')).replace(/\/\*[\s\S]*?\*\//g, '');

test('the digest rules of agents.css and composer.css use only tokens that exist; no literal colour; no literal length in the dialog rules', () => {
  const known = new Set(Object.keys(tokens.ALL).map(tokens.prop));
  for (const file of ['agents.css', 'panel.css']) {
    const css = file === 'panel.css' ? read('media', 'panel', file).slice(read('media', 'panel', file).indexOf('Decisions button')).replace(/\/\*[\s\S]*?\*\//g, '') : digestCss(read('media', 'panel', file));
    assert.ok(css.includes('dgs-'), `${file} holds the digest rules`);
    assert.deepEqual(tokens.literalColours(css), [], file);
    const used = new Set([...css.matchAll(/var\((--familiar-[a-z0-9-]+)/g)].map((m) => m[1]));
    assert.deepEqual([...used].filter((name) => !known.has(name)), [], `${file}: every custom property is a token`);
  }
  assert.ok(!/\b\d+(\.\d+)?px\b/.test(digestCss(read('media', 'panel', 'agents.css'))), 'no literal length in the dialog rules');
});

test('every digest. key the page asks for exists, reaches the transcript page and names no trademark; the header button is left of the bookmark and the footer chip is gone', () => {
  const sources = ['digest.js', 'digest-row.js'].map((f) => read('src', 'webview', f)).join('\n');
  const messages = /^digest\.(open|answer|other|undo\.(arm|cancel|send)|seen|retry|counts|items|show)$/;
  const asked = new Set([...sources.matchAll(/'(digest\.[a-z.]+)'/g)].map((m) => m[1]).filter((key) => !messages.test(key)));
  const { strings } = copy.transcriptCopy();
  assert.ok(asked.size > 25, `found ${asked.size} keys`);
  for (const key of asked) assert.ok(key in strings || `${key}.one` in strings, key);
  for (const key of Object.keys(strings).filter((k) => k.startsWith('digest.'))) assert.doesNotMatch(strings[key], /claude|anthropic/i, key);
  const page = require('../../src/core/panel-html').buildHtml({ cspSource: 'https://x.vscode-cdn.net', nonce: 'abcdef0123456789abcdef0123456789', scriptUri: 'a.js', styleUri: 'a.css', title: 't' });
  assert.match(page, /id="decisions"[^>]*hidden/);
  assert.match(page, /id="decisions"[^>]*aria-haspopup="dialog"/);
  assert.doesNotMatch(composerHtml((key) => copy.copy(key)), /cmp-digest/, 'the footer chip is gone');
  assert.ok(page.indexOf('id="decisions"') < page.indexOf('id="bookmark"') && page.indexOf('id="history"') < page.indexOf('id="approvals"'), 'decisions is left of the bookmark; approvals sits after history');
});

test('the digest page files never set markup from a string and never build a sent text', () => {
  for (const file of ['digest.js', 'digest-row.js']) {
    const source = strip(read('src', 'webview', file));
    assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(|new Function/, file);
  }
  const rowAndPage = strip(read('src', 'webview', 'digest.js')) + strip(read('src', 'webview', 'digest-row.js'));
  assert.doesNotMatch(rowAndPage, /\$\{[^}]*\b(?:id|label)\}\s*:\s*\$\{[^}]*\b(?:id|label)\}/, 'no template that builds "{id}: {label}"');
  assert.doesNotMatch(rowAndPage, /post\('digest\.[a-z.]+',\s*\{[^}]*text/, 'no message carries text');
});
