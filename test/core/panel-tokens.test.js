'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const tokens = require('../../src/core/panel-tokens');
const { PANE_OVERLAY_BELOW_PX } = tokens;

const MEDIA = path.resolve(__dirname, '..', '..', 'media', 'panel');
// The header and the transcript each have a stylesheet; both follow the same rules.
const css = ['panel.css', 'transcript.css'].map((f) => fs.readFileSync(path.join(MEDIA, f), 'utf8')).join('\n');
const composerTokens = require('../../src/core/composer-tokens');
const px = (name) => Number.parseFloat(tokens.SIZES[name]);

test('the measured values of the layout contract (LC rows) are the token values', () => {
  const expected = {
    'header-height': 36, 'header-pill-height': 22, 'header-pill-radius': 4, 'header-pill-size': 12, 'header-figure-gap': 8,
    'header-pill-gap': 6, 'header-button-size': 28, 'header-button-pitch': 30, 'header-icon-size': 16, 'header-title-size': 13,
    'column-max': 775, 'column-margin': 25, 'pane-width': 362, 'pane-header-height': 30,
    'header-glyph-inset-column': 7, 'header-glyph-inset-wide': 28, 'header-title-inset-wide': 11,
  };
  for (const [name, value] of Object.entries(expected)) assert.equal(px(name), value, name);
  assert.equal(tokens.SIZES['header-title-weight'], '600');
  assert.equal(PANE_OVERLAY_BELOW_PX, 640);
});

test('geometry derived from the tokens matches the contract (buttons 30 apart, glyph centres, pane icon and title)', () => {
  assert.equal(px('header-button-pitch') - px('header-button-size'), 2, 'a 2 px gap gives centres 30 apart');
  assert.equal(px('header-glyph-inset-column') - px('header-button-size') / 2, -7, 'LC-012: the last box reaches 7 past the column edge');
  assert.equal(px('header-glyph-inset-wide') - px('header-button-size') / 2, 14, 'LC-025: the last box ends 14 from the panel edge');
  assert.equal(px('pane-icon-inset') + px('header-icon-size') + px('pane-title-gap'), 39, 'LC-121: the pane title starts 39 from the pane left');
  assert.equal(px('pane-icon-inset') + px('header-icon-size') / 2, 25, 'LC-121: the pane glyph centre is 25 from the pane left');
});

test('every colour is a Visual Studio Code theme variable, none a value', () => {
  for (const [name, value] of Object.entries(tokens.COLOURS)) assert.match(value, /^var\(--vscode-[A-Za-z0-9-]+\)$/, name);
  for (const [name, value] of Object.entries(tokens.ALL)) assert.deepEqual(tokens.literalColours(value), [], name);
});

test('toCss: one --familiar- property per token, in a :root rule, and nothing else', () => {
  const out = tokens.toCss();
  assert.match(out, /^:root \{\n[\s\S]*\n\}\n$/);
  const names = [...out.matchAll(/^ {2}(--familiar-[a-z-]+): /gm)].map((m) => m[1]);
  assert.deepEqual(names, Object.keys(tokens.ALL).map(tokens.prop));
  assert.equal(new Set(names).size, names.length, 'no token twice');
  assert.equal(Object.keys(tokens.SIZES).filter((k) => k in tokens.COLOURS).length, 0, 'a name is a size or a colour, not both');
});

test('fixedCss: the ONE emitter; the stylesheets still hold no literal colour', () => {
  const out = tokens.fixedCss();
  const kinds = Object.entries(tokens.FIXED);
  assert.deepEqual(kinds.map(([selector]) => selector), ['body.vscode-dark:not(.vscode-high-contrast)', 'body.vscode-light:not(.vscode-high-contrast-light)'], 'dark and light; high contrast keeps the theme variables');
  const emitted = [...out.matchAll(/^ {2}(--familiar-[a-z-]+): (#[0-9A-F]{6});$/gm)].map((m) => m[1]);
  assert.deepEqual(emitted, kinds.flatMap(([, v]) => Object.keys(v)).map(tokens.prop));
  for (const [, values] of kinds) {
    for (const name of Object.keys(values)) {
      assert.ok(name in tokens.ALL, `${name} has a theme-variable fallback for other themes`);
      assert.match(tokens.ALL[name], /^var\(--vscode-[A-Za-z0-9-]+\)$/, name);
      assert.deepEqual(tokens.literalColours(tokens.ALL[name]), [], name);
    }
  }
  const values = kinds[0][1];
  assert.equal(tokens.toCss().includes('#'), false, 'the :root block holds no literal colour');
  assert.deepEqual(values, { text: '#D6D6D6', 'text-strong': '#E9E9E9', 'code-text': '#DEDEDE', muted: '#989899', meta: '#989899', 'ref-muted': '#989899', 'table-fill': '#1C1D1E', 'chip-bg': '#28292A', 'table-border': '#323334', 'scrollbar-thumb': '#737373', 'cmp-bypass-border': '#F75C66', 'cmp-bypass-ink': '#FFB1B0', 'cmp-bypass-fill': '#40282A', 'cmp-bypass-arrow': '#B64951', 'cmp-clock-ink': '#989899', 'cmp-placeholder': '#989899', 'hl-keyword': '#569CD6', 'hl-string': '#CE9178', 'hl-number': '#B5CEA8', 'hl-function': '#DCDCAA', 'hl-type': '#4EC9B0', 'hl-variable': '#9CDCFE', 'hl-property': '#9CDCFE', 'hl-meta': '#4EC9B0', 'hl-comment': '#6A9955' });
  assert.deepEqual(Object.keys(kinds[1][1]), ['hl-keyword', 'hl-string', 'hl-number', 'hl-function', 'hl-type', 'hl-variable', 'hl-property', 'hl-meta', 'hl-comment']);
});
