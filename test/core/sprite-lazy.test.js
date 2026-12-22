'use strict';
// The icon sprite holds only the icons the page's markup uses (DOM budget: a symbol and its path are two elements each); the rest is data on the
// sprite, and every icon is either a symbol in the page or in that data, never lost.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildHtml } = require('../../src/core/panel-html');
const { ICONS, sprite, usedIcons, spareIcons } = require('../../src/core/composer-icons');

const NONCE = 'abcDEF0123456789xyz';
const page = () => buildHtml({ cspSource: 'https://*.vscode-cdn.net', nonce: NONCE, scriptUri: 'https://x.vscode-cdn.net/p.js', styleUri: 'https://x.vscode-cdn.net/p.css', title: 'Docs' });
const symbols = (html) => [...html.matchAll(/<symbol id="ci-([\w-]+)"/g)].map((m) => m[1]);

test('the page sprite has a symbol for every icon its markup uses and fewer than all of them', () => {
  const html = page();
  const inSprite = symbols(html);
  const used = usedIcons(html.replace(/<svg class="sprite"[\s\S]*?<\/svg>/, ''));
  assert.ok(used.length > 0);
  assert.deepEqual([...inSprite].sort(), [...used].sort());
  assert.ok(inSprite.length < Object.keys(ICONS).length);
  assert.doesNotMatch(html, /<!--sprite-->/);
});

test('every icon is a symbol or in the data attribute, exactly one of the two', () => {
  const html = page();
  const data = JSON.parse(html.match(/data-spare="([^"]*)"/)[1].replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))));
  const inSprite = new Set(symbols(html));
  for (const name of Object.keys(ICONS)) assert.equal(inSprite.has(name) !== Object.hasOwn(data, name), true, name);
  assert.deepEqual(Object.keys(data).sort(), Object.keys(spareIcons([...inSprite])).sort());
});

test('usedIcons ignores unknown names and repeats; spareIcons keeps the evenodd flag; sprite() with no argument holds all', () => {
  assert.deepEqual(usedIcons('<use href="#ci-add"/><use href="#ci-add"/><use href="#ci-nope"/>'), ['add']);
  const evenodd = Object.keys(ICONS).find((n) => ICONS[n].evenodd);
  if (evenodd) assert.equal(spareIcons([])[evenodd].evenodd, true);
  assert.equal(symbols(sprite()).length, Object.keys(ICONS).length);
  assert.doesNotMatch(sprite(), /data-spare/);
});
