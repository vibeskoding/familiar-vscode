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
/** The value of token `name`, following a `var(--familiar-*)` alias to the token it names (a surface token that points at its UI-standard value). */
const resolve = (name) => {
  const value = tokens.ALL[name];
  const alias = /^var\(--familiar-([a-z0-9-]+)\)$/.exec(value);
  return alias ? resolve(alias[1]) : value;
};
const px = (name) => Number.parseFloat(resolve(name));

test('the measured values of the layout contract (LC rows) are the token values', () => {
  const expected = {
    'header-height': 35, 'header-pill-height': 23, 'header-pill-radius': 4, 'header-pill-size': 12, 'header-figure-gap': 8,
    'header-pill-gap': 4, 'header-pill-gap-before': 2, 'header-button-size': 28, 'header-button-pitch': 30, 'header-icon-size': 16, 'header-title-size': 14,
    'column-max': 720, 'column-margin': 25, 'pane-width': 362, 'pane-header-height': 30,
    'header-glyph-inset-column': 6, 'header-glyph-inset-wide': 28, 'header-title-inset-wide': 11,
  };
  for (const [name, value] of Object.entries(expected)) assert.equal(px(name), value, name);
  assert.equal(resolve('header-title-weight'), '600');
  assert.equal(PANE_OVERLAY_BELOW_PX, 640);
});

test('geometry derived from the tokens matches the contract (buttons 30 apart, glyph centres, pane icon and title)', () => {
  assert.equal(px('header-button-pitch') - px('header-button-size'), 2, 'a 2 px gap gives centres 30 apart');
  assert.equal(px('header-glyph-inset-column') - px('header-button-size') / 2, -8, 'LC-276: the last box reaches 8 past the column edge (glyph centre 6 inside)');
  assert.equal(px('header-glyph-inset-wide') - px('header-button-size') / 2, 14, 'LC-025: the last box ends 14 from the panel edge');
  assert.equal(px('pane-icon-inset') + px('header-icon-size') + px('pane-title-gap'), 39, 'LC-121: the pane title starts 39 from the pane left');
  assert.equal(px('pane-icon-inset') + px('header-icon-size') / 2, 25, 'LC-121: the pane glyph centre is 25 from the pane left');
});

test('every colour is a Visual Studio Code theme variable, none a value', () => {
  for (const [name, value] of Object.entries(tokens.COLOURS)) assert.match(value, /^var\(--vscode-[A-Za-z0-9-]+(, var\(--vscode-[A-Za-z0-9-]+\))?\)$/, name);
  for (const [name, value] of Object.entries(tokens.ALL)) assert.deepEqual(tokens.literalColours(value), [], name);
});

test('toCss: one --familiar- property per token, in a :root rule, then only the fixed colours of the theme kinds', () => {
  const out = tokens.toCss().replace(tokens.toFixedCss(), '');
  assert.match(out, /^:root \{\n[\s\S]*\n\}\n$/);
  const names = [...out.matchAll(/^ {2}(--familiar-[a-z0-9-]+): /gm)].map((m) => m[1]);
  assert.deepEqual(names, Object.keys(tokens.ALL).map(tokens.prop));
  assert.equal(new Set(names).size, names.length, 'no token twice');
  assert.equal(Object.keys(tokens.SIZES).filter((k) => k in tokens.COLOURS).length, 0, 'a name is a size or a colour, not both');
});

test('literalColours: finds hex colours, colour functions and the reference terracotta; leaves variables and keywords', () => {
  for (const bad of ['#fff', '#D97757', '#d97757', 'color: #00112233;', 'rgb(1,2,3)', 'rgba(0 0 0 / 5%)', 'hsl(10 20% 30%)', 'oklch(0.5 0.1 20)', 'color(srgb 1 0 0)']) {
    assert.ok(tokens.literalColours(bad).length > 0, bad);
  }
  for (const fine of ['var(--vscode-foreground)', 'transparent', 'currentColor', 'ButtonText', 'inherit', '#anchor-id-too-long-but-not-hex', 'border: 1px solid']) {
    assert.deepEqual(tokens.literalColours(fine), [], fine);
  }
});

test('the stylesheet has no literal colour, no literal length for the measured values, and uses only tokens that exist', () => {
  assert.deepEqual(tokens.literalColours(css), []);
  const used = new Set([...css.matchAll(/var\((--[a-z-]+)/g)].map((m) => m[1]));
  const known = new Set(Object.keys(tokens.ALL).map(tokens.prop));
  // A few properties are set by the page script at run time (a measured value), so they are not tokens.
  const web = path.join(__dirname, '..', '..', 'src', 'webview');
  const runtime = new Set(fs.readdirSync(web).filter((f) => f.endsWith('.js')).flatMap((f) => [...fs.readFileSync(path.join(web, f), 'utf8').matchAll(/setProperty\('(--[a-z-]+)'/g)].map((m) => m[1])));
  // panel.js sets the two measured heights of the floating bars; it names them as plain strings.
  for (const m of fs.readFileSync(path.join(MEDIA, 'panel.js'), 'utf8').matchAll(/'(--familiar-[a-z0-9-]+)'/g)) runtime.add(m[1]);
  // A property the stylesheet declares itself (a local sum of tokens, such as the dock's floors) is not a token either.
  const declared = new Set([...css.matchAll(/(--[a-z-]+)\s*:/g)].map((m) => m[1]));
  for (const name of used) assert.ok(known.has(name) || runtime.has(name) || declared.has(name), `${name} is not a token`);
  assert.ok(!/var\(--vscode-/.test(css), 'colours reach the stylesheet only through tokens');
  for (const [name, value] of Object.entries(tokens.SIZES)) {
    if (/px$/.test(value) && px(name) > 5) assert.ok(!new RegExp(`:\\s*${value}\\b`).test(css), `${name} (${value}) is written out in the stylesheet`);
  }
});

test('the pane overlay breakpoint in the stylesheet is the constant minus one pixel', () => {
  assert.match(css, new RegExp(`@container \\(max-width: ${PANE_OVERLAY_BELOW_PX - 1}px\\)`));
});

test('no spark, star or asterisk shape and no reference palette anywhere in the panel assets', () => {
  const files = ['panel.css', 'panel.js', 'transcript.css', 'composer.css', 'composer.js', 'composer-logic.js'].map((f) => fs.readFileSync(path.join(MEDIA, f), 'utf8'));
  for (const source of [...files, require('../../src/core/panel-icons').svg('bookmark')]) {
    assert.doesNotMatch(source, /sparkle|starburst|star-full|asterisk|d97757|terracotta|cream/i);
  }
});

test('E3 tokens: the contract values of the transcript are the token values (LC rows), code text keeps its fixed pitch and a starting size', () => {
  const expected = {
    'tx-body-line': 20, 'tx-bubble-pad-x': 12, 'tx-bubble-pad-y': 7, 'tx-bubble-radius': 12, 'tx-turn-gap': 32, 'tx-para-gap': 8, 'tx-leadin-gap': 11, 'tx-list-gap': 4,
    'tx-heading-gap': 14, 'tx-after-heading': 6, 'tx-reply-gap': 8, 'tx-group-gap': 6, 'tx-user-gap': 7, 'tx-table-after-gap': 8, 'tx-cell-pad-y': 3,
    'tx-block-pad-x': 11, 'tx-block-pad-y': 6, 'tx-block-radius': 5, 'tx-block-radius-lg': 6, 'tx-group-height': 24, 'tx-group-mark': 7, 'tx-group-text-start': 20,
    'tx-row-pitch': 24, 'tx-agent-pitch': 24, 'tx-dot': 8, 'tx-dot-center': 22.6, 'tx-label-start': 36.3, 'tx-desc-gap': 7.5, 'tx-path-line': 20.2, 'tx-badge-height': 15.5, 'tx-scroll-button': 29,
    'tx-scroll-gap': 9, 'tx-code-line': 18, 'tx-th-pad-y': 2.4, 'tx-working-mark': 12.5, 'tx-working-gap': 8, 'tx-working-elapsed-gap': 7, 'tx-new-dot': 7, 'tx-new-dot-dx': 10.7, 'tx-new-dot-dy': 10,
  };
  for (const [name, value] of Object.entries(expected)) assert.equal(px(name), value, name);
  // 2026-12-25 (owner: too loose, keep the ratios): every vertical gap of a reply is about 0.7 of the UI overhaul's, in whole pixels (0.66 to 0.75 of it).
  const before = { 'tx-para-gap': 12, 'tx-leadin-gap': 16, 'tx-heading-gap': 20, 'tx-after-heading': 8, 'tx-list-gap': 6, 'tx-reply-gap': 12, 'tx-group-gap': 8, 'tx-turn-gap': 48 };
  for (const [name, old] of Object.entries(before)) {
    assert.ok(Number.isInteger(px(name)) && px(name) / old >= 0.66 && px(name) / old <= 0.75, `${name}: ${px(name)} against ${old}`);
  }
  // A quiet row (group header, tool row, agent row) is never shorter than a click target, and no taller.
  for (const name of ['tx-group-height', 'tx-row-pitch', 'tx-agent-pitch']) assert.equal(px(name), px('target-min'), name);
  // docs/ui-standard.md section 1 (owner, 2026-12-25; replaces LC-231's 0.80): one mono line on the body's ratio, rounded up to a whole pixel.
  assert.equal(px('tx-code-line'), Math.ceil(px('tx-code-size') * px('tx-body-line') / px('font-size')));
  // LC-140, LC-203: the row dot centre is about 16 right of the group mark centre (7 from the column left); the contract's 22.6 minus 7 is 15.6.
  assert.ok(Math.abs(px('tx-dot-center') - px('tx-group-mark-center') - 16) <= 0.5);
  // LC-203: the kind label starts 13.7 after the dot centre.
  assert.ok(Math.abs(px('tx-label-start') - px('tx-dot-center') - 13.7) < 1e-9);
});

test('E3 tokens: syntax and diff colours are theme variables, and no token names a spark, a star or the reference palette', () => {
  for (const name of Object.keys(tokens.COLOURS).filter((n) => n.startsWith('hl-') || n.startsWith('diff-'))) assert.match(tokens.COLOURS[name], /^var\(--vscode-[A-Za-z0-9-]+\)$/, name);
  assert.doesNotMatch(JSON.stringify(tokens.ALL), /sparkle|starburst|d97757|terracotta|cream/i);
});

test('FIXED: the one table and toFixedCss the one emitter; the stylesheets still hold no literal colour', () => {
  const out = tokens.toFixedCss();
  const kinds = Object.entries(tokens.FIXED);
  assert.deepEqual(kinds.map(([selector]) => selector), ['body.vscode-dark:not(.vscode-high-contrast)', 'body.vscode-light:not(.vscode-high-contrast-light)', 'body.vscode-high-contrast:not(.vscode-high-contrast-light)', 'body.vscode-high-contrast-light'], 'dark, light and the two high contrast kinds (the code and link colours and the context pie)');
  const syntax = ['hl-keyword', 'hl-string', 'hl-number', 'hl-function', 'hl-type', 'hl-variable', 'hl-property', 'hl-meta', 'hl-comment'];
  for (const [, values] of kinds.slice(2)) assert.deepEqual(Object.keys(values), ['cmp-pie', 'cmp-busy', 'inline-code-text', 'path-ink', 'url-ink', ...syntax]);
  assert.deepEqual(kinds.slice(2).map(([, v]) => v['cmp-pie']), ['#8B6CF0', '#6A45D9'], 'the idle purple of the context pie');
  assert.deepEqual(kinds.map(([, v]) => v['cmp-busy']), ['#F27B21', '#B85A00', '#F27B21', '#B85A00'], 'the running orange of the busy ring, as the status icon in each kind');
  const emitted = [...out.matchAll(/^ {2}(--familiar-[a-z0-9-]+): (#[0-9A-F]{6});$/gm)].map((m) => m[1]);
  assert.deepEqual(emitted, kinds.flatMap(([, v]) => Object.keys(v)).map(tokens.prop));
  for (const [, values] of kinds) {
    for (const name of Object.keys(values)) {
      assert.ok(name in tokens.ALL, `${name} has a theme-variable fallback for other themes`);
      assert.match(tokens.ALL[name], /^var\(--vscode-[A-Za-z0-9-]+(, var\(--vscode-[A-Za-z0-9-]+\))?\)$/, name); // a theme variable, or one with a second variable as its fallback
      assert.deepEqual(tokens.literalColours(tokens.ALL[name]), [], name);
    }
  }
  const values = kinds[0][1];
  assert.ok(tokens.toCss().endsWith(out), 'the page carries the table after the :root rule');
  assert.equal(tokens.toCss().replace(out, '').includes('#'), false, 'the :root block holds no literal colour');
  assert.deepEqual(tokens.literalColours(css), []);
  assert.deepEqual(values, { text: '#D1D1D1', 'bubble-ink': '#D6D6D6', 'bubble-bg': '#232425', 'mention-bg': '#27343A', 'mention-text': '#73CAF3', 'text-strong': '#EDEDED', 'code-text': '#DEDEDE', muted: '#989899', meta: '#989899', 'ref-muted': '#989899', 'header-divider': '#252526', 'header-pill-border': '#252526', 'pill-added': '#86C69D', 'table-fill': '#1C1D1E', blocked: '#E1C08D', 'blocked-fill': '#352B1D', 'think-dot': '#686869', 'card-bg': '#1C1D1E', 'msg-bg': '#1C1D1E', 'card-border': '#323334', 'hook-bg': '#28292A', 'line-number': '#989899', 'diff-add': '#22362B', 'diff-add-word': '#2B593D', 'diff-del': '#392827', 'diff-del-mark': '#E7A3A2', 'inline-code-text': '#F48FB1', 'url-ink': '#64B5F6', 'path-ink': '#80CBC4', 'table-border': '#323334', 'table-divider': '#333334', 'table-head-divider': '#3A3B3C', 'table-text': '#D1D1D1', 'table-head-text': '#D6D6D6', 'scrollbar-thumb': '#737373', 'cmp-bypass-border': '#F75C66', 'cmp-bypass-ink': '#FFB1B0', 'cmp-bypass-fill': '#40282A', 'cmp-bypass-arrow': '#B64951', 'cmp-clock-ink': '#989899', 'cmp-placeholder': '#989899', 'header-dir': '#D6D6D6', 'qi-dash-colour': '#585959', 'qi-hover': '#2A2B2C', 'cmp-stop-fill': '#F75C66', 'cmp-stop-ink': '#121314', 'cmp-switch-on': '#3D8CAF', 'cmp-switch-off': '#262728', 'cmp-switch-knob-off': '#989899', 'cmp-slider-fill': '#3D8CAF', 'cmp-slider-rest': '#3B3C3D', 'cmp-dot-fill': '#A7CBDB', 'cmp-dot-rest': '#636565', 'cmp-title-checked': '#D6D6D6', 'cmp-level-ink': '#A1A2A2', 'dg-bg': '#1C1D1E', 'dg-border': '#323334', 'dg-node-fill': '#2A2B2C', 'dg-node-border': '#7E7E7F', 'dg-text': '#BFBFBF', 'dg-line': '#7E7E7F', 'dg-actor-line': '#7E7E7F', 'dg-signal': '#BFBFBF', 'dg-action': '#989899', 'dg-underline': '#79797A', 'done-ink': '#5FB983', 'dg-bar-fill': '#2D455F', 'dg-bar-border': '#57A3F8', 'dg-bar-active-fill': '#33506F', 'dg-bar-done-fill': '#2A2B2C', 'dg-bar-done-border': '#7E7E7F', 'dg-crit-fill': '#503733', 'dg-crit-border': '#EF8773', 'dg-today': '#EF8773', 'dg-grid': '#262729', 'dg-section-fill': '#1D1E1F', 'dg-section-fill-alt': '#1C1D1E', 'dg-axis-text': '#9D9D9E', 'dg-section-text': '#BFBFBF', 'dg-text-light': '#BFBFBF', 'dg-text-dark': '#1F1F1F', 'dg-s1': '#2D455F', 'dg-s2': '#33506F', 'dg-s3': '#503733', 'dg-s4': '#3C3F44', 'dg-s5': '#1F3A57', 'dg-s6': '#5A4540', 'hl-keyword': '#FF7AB8', 'hl-string': '#A5DC6E', 'hl-number': '#FFAB5E', 'hl-function': '#F2D15C', 'hl-type': '#EFA3F5', 'hl-variable': '#FF9C9C', 'hl-property': '#BCA8FF', 'hl-meta': '#F2D15C', 'hl-comment': '#9AA6AD', activity: '#FF9A1F', 'crd-accent': '#EBC000',
    'agt-surface': '#1D1E1F', 'agt-border': '#373839', 'agt-backdrop': '#000000', 'agt-title-ink': '#D6D6D6', 'agt-text-ink': '#BFBFBF', 'agt-muted-ink': '#A6A6A6', 'agt-hover-ink': '#BFBFBF', 'agt-hover': '#292A2B', 'agt-tree': '#414243', 'agt-divider': '#2E2F30', 'cmp-pie': '#8B6CF0', 'cmp-busy': '#F27B21', 'agt-idle': '#8B6CF0', 'agt-running': '#F27B21', 'agt-input': '#EBC000', 'agt-done': '#40A34D', 'agt-killed': '#E24C4B', 'agt-archived': '#8E8E8E',
    'agt-box-fill': '#171819', 'agt-box-border': '#323334', 'agt-prompt-fill': '#2E2E2F', 'agt-button-border': '#3B3C3D', 'agt-button-ink': '#CCCCCC', 'agt-underline': '#838383', 'agt-scroll-thumb': '#767676' });
  assert.deepEqual(Object.keys(kinds[1][1]), ['dg-bar-fill', 'dg-bar-border', 'dg-bar-active-fill', 'dg-bar-done-fill', 'dg-bar-done-border', 'dg-crit-fill', 'dg-crit-border', 'dg-today', 'dg-axis-text', 'dg-text-light', 'dg-text-dark', 'dg-s1', 'dg-s2', 'dg-s3', 'dg-s4', 'dg-s5', 'dg-s6', 'hl-keyword', 'hl-string', 'hl-number', 'hl-function', 'hl-type', 'hl-variable', 'hl-property', 'hl-meta', 'hl-comment', 'activity', 'crd-accent', 'cmp-pie', 'cmp-busy', 'agt-idle', 'agt-running', 'agt-input', 'agt-done', 'agt-killed', 'agt-archived', 'inline-code-text', 'path-ink', 'url-ink']);
});
