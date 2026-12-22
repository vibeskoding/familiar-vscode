'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { themeVariables, themeCss, diagramLayout, fontFamily, tokenReader, COLOUR_VARIABLES } = require('../../src/webview/diagram-theme');
const { COLOURS, SIZES } = require('../../src/core/diagram-tokens');
const tokens = require('../../src/core/panel-tokens');

const reader = (values) => (name) => values[name] || '';
const DARK = { 'dg-bg': '#1C1D1E', 'dg-node-fill': '#2A2B2C', 'dg-node-border': '#7E7E7F', 'dg-text': '#BFBFBF', 'dg-line': '#7E7E7F', 'dg-actor-line': '#7E7E7F', 'dg-signal': '#BFBFBF', 'dg-note-fill': '#2A2B2C', 'dg-note-border': '#7E7E7F', 'dg-font-size': '14px', 'chat-font-family': '"Segoe UI", sans-serif' };

test('themeVariables: every mapped variable is filled from its token; the reference mapping of the measured table holds', () => {
  const v = themeVariables(reader(DARK), true);
  assert.equal(v.darkMode, true);
  for (const name of ['primaryColor', 'mainBkg', 'actorBkg']) assert.equal(v[name], '#2A2B2C', name);
  for (const name of ['primaryBorderColor', 'actorBorder', 'lineColor', 'actorLineColor']) assert.equal(v[name], '#7E7E7F', name);
  for (const name of ['primaryTextColor', 'textColor', 'actorTextColor', 'signalColor', 'signalTextColor']) assert.equal(v[name], '#BFBFBF', name);
  for (const name of ['background', 'edgeLabelBackground']) assert.equal(v[name], '#1C1D1E', name);
  assert.equal(v.fontSize, '14px');
  assert.equal(v.fontFamily, '"Segoe UI", sans-serif');
  assert.equal(v.dropShadow, 'none');
});

test('themeVariables: a token that resolves to nothing is left out (the library keeps its default); light is not dark', () => {
  const v = themeVariables(reader({ 'dg-text': ' #111 ' }), false);
  assert.equal(v.darkMode, false);
  assert.equal(v.textColor, '#111');
  assert.equal('primaryColor' in v, false);
  assert.equal('fontSize' in v, false);
});

test('every token the theme reads exists, with a theme-variable fallback; the dark kind has the measured value of each colour it maps', () => {
  const used = new Set(Object.values(COLOUR_VARIABLES));
  const fixed = tokens.FIXED['body.vscode-dark:not(.vscode-high-contrast)'];
  for (const name of used) {
    assert.ok(name in COLOURS, `${name} in COLOURS`);
    assert.match(COLOURS[name], /^var\(--vscode-[A-Za-z0-9-]+\)$/, name);
  }
  for (const name of ['dg-bg', 'dg-node-fill', 'dg-node-border', 'dg-text', 'dg-line', 'dg-actor-line', 'dg-signal']) assert.ok(name in fixed, `${name} measured in dark`);
  assert.ok('dg-font-size' in SIZES && 'dg-node-radius' in SIZES);
});

test('fontFamily: a clean list passes; anything with a brace, a semicolon, a url or nothing falls back to sans-serif', () => {
  assert.equal(fontFamily(reader({ 'chat-font-family': "-apple-system, 'Segoe UI', sans-serif" })), "-apple-system, 'Segoe UI', sans-serif");
  assert.equal(fontFamily(reader({ 'chat-font-family': 'x; background: url(https://evil.test/f)' })), 'sans-serif');
  assert.equal(fontFamily(reader({ 'chat-font-family': 'a}b' })), 'sans-serif');
  assert.equal(fontFamily(reader({})), 'sans-serif');
});

test('themeCss: rounded nodes, the border and line widths from the tokens, and no shadow; nothing without tokens but the shadow rule', () => {
  const css = themeCss(reader({ 'dg-node-radius': '4px', 'dg-node-border-width': '1px', 'dg-line-width': '1.5px' }));
  assert.match(css, /rx: 4px; ry: 4px/);
  assert.match(css, /stroke-width: 1px/);
  assert.match(css, /stroke-width: 1\.5px/);
  assert.match(css, /filter: none !important/);
  assert.doesNotMatch(themeCss(reader({})), /rx:|stroke-width/);
  assert.doesNotMatch(css, /url\(|@import|expression/i);
});

test('tokenReader reads the computed custom property of the body', () => {
  const win = { getComputedStyle: () => ({ getPropertyValue: (name) => (name === '--familiar-dg-line' ? '#7E7E7F' : '') }) };
  assert.equal(tokenReader({}, win)('dg-line'), '#7E7E7F');
  assert.equal(tokenReader({}, win)('dg-text'), '');
});

test('themeCss: an edge label sits on the box fill and masks the line; a hostile fill value is dropped', () => {
  assert.match(themeCss(reader({ 'dg-bg': '#1C1D1E' })), /\.edgeLabel rect, \.labelBkg \{ fill: #1C1D1E; opacity: 1; \}/);
  assert.doesNotMatch(themeCss(reader({ 'dg-bg': 'red;} body{x:url(https://evil.test)' })), /edgeLabel/);
});

test('diagramLayout: spacing from the tokens, actors fitted to their text and not repeated at the bottom', () => {
  const l = diagramLayout(reader({ 'dg-node-pad': '10px', 'dg-node-min': '0px', 'dg-node-gap': '28px', 'dg-rank-gap': '37px', 'dg-actor-height': '36px', 'dg-actor-pad': '12px', 'dg-diagram-pad': '0px', 'dg-sequence-pad-y': '6px', 'dg-message-gap': '45px' }));
  assert.deepEqual(l.flowchart, { padding: 10, minNodeWidth: 0, diagramPadding: 0, nodeSpacing: 28, rankSpacing: 37 });
  assert.deepEqual(l.sequence, { mirrorActors: false, width: 1, diagramMarginX: 0, diagramMarginY: 6, messageMargin: 45, height: 36, wrapPadding: 12 });
  assert.deepEqual(diagramLayout(reader({})), { flowchart: {}, sequence: { mirrorActors: false, width: 1 } });
});
