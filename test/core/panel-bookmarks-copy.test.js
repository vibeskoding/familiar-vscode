'use strict';
// The words of the Bookmarks pane (copy catalogue 0.3, section 9.5 and the Bookmarks rows of section 8) and where the page gets them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const panelCopy = require('../../src/core/panel-copy');
const { buildHtml } = require('../../src/core/panel-html');

const SRC = path.resolve(__dirname, '..', '..', 'src');

test('the catalogue words of the pane: the 0.3 text, with "session" as the noun and "reply" for a message', () => {
  const expected = {
    'bm.title': 'Bookmarks', 'bm.close': 'Close bookmarks', 'bm.show': 'Show in session', 'bm.remove': 'Remove bookmark', 'bm.ago': '{time} ago',
    'bm.empty': 'No bookmarks yet', 'bm.empty.hint': 'Use the bookmark icon under a reply to keep it here.', 'bm.list.aria': 'Bookmarks, oldest first',
    'bm.scope.this': 'This session', 'bm.scope.all': 'All sessions', 'bm.saved': 'Saved to Bookmarks', 'bm.removed': 'Bookmark removed', 'bm.undo': 'Undo',
    'bm.gone.reply': 'Response no longer available', 'bm.gone.session': 'Session no longer available', 'bm.empty.scope': 'No bookmarks in this session yet',
    'bm.showAll': 'Show all sessions', 'bm.pick.title': 'Bookmarks', 'bm.pick.placeholder': 'Search bookmarks', 'bm.meta': '{title} \u00b7 {time}',
    'bm.list.aria.all': 'Bookmarks in all sessions, newest first',
  };
  for (const [key, value] of Object.entries(expected)) assert.equal(panelCopy.COPY[key], value, key);
  for (const [key, value] of Object.entries(panelCopy.COPY).filter(([k]) => k.startsWith('bm.'))) assert.doesNotMatch(value, /\bchat\b/i, `${key} says "chat"`);
});

test('every key the pane script looks up reaches the page with transcript.init (the pane body is built by the script, from this copy)', () => {
  const source = fs.readFileSync(path.join(SRC, 'webview', 'bookmarks.js'), 'utf8') + fs.readFileSync(path.join(SRC, 'webview', 'bookmarks-model.js'), 'utf8');
  const keys = new Set([...source.matchAll(/\bt\(\s*['"]([a-z][A-Za-z.]+)['"]/g)].map((m) => m[1]));
  for (const key of ['bm.gone.reply', 'bm.gone.session']) keys.add(key);
  assert.ok(keys.size >= 12, `found ${keys.size} keys`);
  const { strings } = panelCopy.transcriptCopy();
  for (const key of keys) assert.ok(Object.prototype.hasOwnProperty.call(strings, key), `${key} is not sent to the page`);
  for (const key of ['bm.title', 'bm.close']) assert.equal(Object.prototype.hasOwnProperty.call(strings, key), false, `${key} is in the page's markup, not in the list`);
});

test('the page markup has the pane header and an empty body for the script: no pane text is baked in, and the body has an id', () => {
  const page = buildHtml({ cspSource: 'https://x.vscode-cdn.net', nonce: 'abcdef0123456789abcdef', scriptUri: 'https://x/p.js', styleUri: 'https://x/p.css', title: 'T' });
  assert.match(page, /<h2 class="pane-title" id="pane-title">Bookmarks<\/h2>/);
  assert.match(page, /<div class="pane-body bm-body" id="pane-body"><\/div>/);
  assert.doesNotMatch(page, /No bookmarks/);
});
