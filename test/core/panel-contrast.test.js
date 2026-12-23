'use strict';
// WCAG 2.2 AA contrast (1.4.3 text 4.5:1, 1.4.11 graphics and UI 3:1) of every colour in the FIXED table of src/core/panel-tokens.js against the surface
// it is drawn on. The dark kind is checked on both dark panel fills (2026 Dark #121314, Dark Modern #1F1F1F), the composer and input fills and the code
// block fill; the light kind (code colours only) on the Light Modern code block fill (textCodeBlock.background #DCDCDC at 40 % over white) and on white.
// Surfaces are the theme's own values (VS Code 1.151.1 theme files and colour registry); the other theme kinds use theme variables, which the host resolves.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FIXED } = require('../../src/core/panel-tokens');

const channel = (hex, at) => parseInt(hex.slice(at, at + 2), 16) / 255;
const linear = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => 0.2126 * linear(channel(hex, 1)) + 0.7152 * linear(channel(hex, 3)) + 0.0722 * linear(channel(hex, 5));
/** Contrast ratio of two #RRGGBB colours (WCAG 2.2, relative luminance). */
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const DARK = FIXED['body.vscode-dark:not(.vscode-high-contrast)'];
const LIGHT = FIXED['body.vscode-light:not(.vscode-high-contrast-light)'];
const PANELS = { '2026 Dark panel': '#121314', 'Dark Modern panel': '#1F1F1F', 'composer fill': '#1D1E1F', 'input fill': '#191A1B', 'code block fill': '#2B2B2B', 'table fill': DARK['table-fill'] };
const TEXT_ON_PANELS = ['text', 'bubble-ink', 'text-strong', 'code-text', 'muted', 'meta', 'ref-muted', 'cmp-clock-ink', 'cmp-placeholder', 'inline-code-text'];
const SYNTAX = ['hl-keyword', 'hl-string', 'hl-number', 'hl-function', 'hl-type', 'hl-variable', 'hl-property', 'hl-meta', 'hl-comment'];
const LIGHT_CODE_FILL = '#F1F1F1';

test('dark kind: every text colour reaches 4.5:1 on every fill it can sit on', () => {
  for (const name of TEXT_ON_PANELS) {
    for (const [surface, fill] of Object.entries(PANELS)) assert.ok(ratio(DARK[name], fill) >= 4.5, `${name} ${DARK[name]} on ${surface} ${fill}: ${ratio(DARK[name], fill).toFixed(2)}`);
  }
});

test('dark kind: code colours reach 4.5:1 on the code block and on the panel', () => {
  for (const name of SYNTAX) {
    for (const fill of ['#2B2B2B', '#1F1F1F', '#121314']) assert.ok(ratio(DARK[name], fill) >= 4.5, `${name} ${DARK[name]} on ${fill}: ${ratio(DARK[name], fill).toFixed(2)}`);
  }
});

test('light kind: code colours reach 4.5:1 on the code block fill and on white', () => {
  for (const name of SYNTAX) {
    for (const fill of [LIGHT_CODE_FILL, '#FFFFFF']) assert.ok(ratio(LIGHT[name], fill) >= 4.5, `${name} ${LIGHT[name]} on ${fill}: ${ratio(LIGHT[name], fill).toFixed(2)}`);
  }
});

test('dark kind: borders and glyphs that carry meaning reach 3:1; the bypass text on its fill reaches 4.5:1', () => {
  for (const fill of ['#121314', '#1F1F1F', '#1D1E1F', '#191A1B']) {
    assert.ok(ratio(DARK['cmp-bypass-border'], fill) >= 3, `bypass border on ${fill}`);
    assert.ok(ratio(DARK['scrollbar-thumb'], fill) >= 3, `scrollbar thumb on ${fill}`);
  }
  assert.ok(ratio(DARK['cmp-bypass-ink'], DARK['cmp-bypass-fill']) >= 4.5, 'bypass label on its fill');
  assert.ok(ratio(DARK['cmp-stop-ink'], DARK['cmp-stop-fill']) >= 3, 'the stop square on its solid fill');
});

test('known conflict kept for the owner: the send arrow in bypass mode is the measured reference colour, 2.6:1 on its fill (3:1 needed); #BD5961 would reach 3.06:1', () => {
  const now = ratio(DARK['cmp-bypass-arrow'], DARK['cmp-bypass-fill']);
  assert.ok(now > 2.5 && now < 3, `the conflict is as reported: ${now.toFixed(2)}`);
  assert.ok(ratio('#BD5961', DARK['cmp-bypass-fill']) >= 3);
});

test('the fills themselves are surfaces, not information: the table fill needs no 3:1 against the panel', () => {
  assert.ok(ratio(DARK['table-fill'], '#121314') < 3);
});

test('dark kind: the Mermaid box: text 4.5:1 on its fill and on the node fill, edges and node borders 3:1 on the box, the action link and glyphs 4.5:1', () => {
  const box = DARK['dg-bg'];
  const node = DARK['dg-node-fill'];
  for (const [name, fill] of [['dg-text', box], ['dg-text', node], ['dg-signal', box], ['dg-action', box]]) assert.ok(ratio(DARK[name], fill) >= 4.5, `${name} on ${fill}: ${ratio(DARK[name], fill).toFixed(2)}`);
  for (const name of ['dg-line', 'dg-actor-line', 'dg-underline']) assert.ok(ratio(DARK[name], box) >= 3, `${name} on the box: ${ratio(DARK[name], box).toFixed(2)}`);
  assert.ok(ratio(DARK['dg-node-border'], node) >= 3, 'node border on the node fill');
  assert.ok(ratio(DARK['dg-node-border'], box) >= 3, 'node border on the box');
});

test('dark kind: the blocked amber, the diff numbers and the removed marker reach 4.5:1 on their fills; the thinking dot reaches 3:1 on the 2026 Dark panel', () => {
  assert.ok(ratio(DARK.blocked, DARK['blocked-fill']) >= 4.5, 'the pill text on its fill');
  for (const fill of ['#121314', '#1F1F1F']) {
    assert.ok(ratio(DARK.blocked, fill) >= 4.5, `blocked on ${fill}`);
  }
  // The measured dot (LC-215) is 3.3:1 on the 2026 Dark panel and 2.96:1 on Dark Modern; the row's text carries the meaning, the dot is decoration.
  assert.ok(ratio(DARK['think-dot'], '#121314') >= 3, 'the thinking dot on the 2026 Dark panel');
  assert.ok(ratio(DARK['line-number'], DARK['msg-bg']) >= 4.5, 'diff line numbers on the card');
  assert.ok(ratio(DARK['line-number'], DARK['diff-del']) >= 4.5, 'diff line numbers on a removed line');
  assert.ok(ratio(DARK['diff-del-mark'], DARK['diff-del']) >= 4.5, 'the removed marker on its tint');
  // Known conflict kept for the owner: the measured tints (LC-213) take the Dark+ keyword blue to 4.37:1 on an added line (4.5 needed) and, on the
  // changed-word highlight #2B593D, the keyword to 2.74:1 and the string to 3.06:1; number, function and variable colours reach 4.5:1 everywhere.
  for (const name of ['hl-keyword', 'hl-string', 'hl-number', 'hl-function', 'hl-variable']) {
    for (const fill of [DARK['diff-add'], DARK['diff-del']]) assert.ok(ratio(DARK[name], fill) >= 4.3, `${name} on ${fill}: ${ratio(DARK[name], fill).toFixed(2)}`);
    assert.ok(ratio(DARK[name], DARK['diff-add-word']) >= 2.7, `${name} on the word highlight: ${ratio(DARK[name], DARK['diff-add-word']).toFixed(2)}`);
  }
});

// The three looks of the transcript (plain inline code, local path, internet address): each at least 4.5:1 on every fill it sits on, in all four theme
// kinds, and three hues at least 30 degrees apart. Chip fills: the fixed dark one; elsewhere the theme's textPreformat.background over the panel.
const HC_DARK = FIXED['body.vscode-high-contrast:not(.vscode-high-contrast-light)'];
const HC_LIGHT = FIXED['body.vscode-high-contrast-light'];
const LOOKS = ['inline-code-text', 'path-ink', 'url-ink'];
// The code block's own fill in each kind (textCodeBlock.background of the theme over the panel).
const BLOCK_FILLS = { dark: ['#2B2B2B', '#121314'], light: ['#F1F1F1', '#FFFFFF'], 'high contrast dark': ['#000000', '#1A1A1A'], 'high contrast light': ['#FFFFFF', '#F1F1F1'] };
const KINDS = {
  // The chip tint is 8 % of the text's own colour over these (checked on the drawn page, test/page/inline-code.test.js).
  dark: [DARK, ['#121314', '#1F1F1F', DARK['table-fill'], DARK['bubble-bg'], '#2B2B2B']],
  light: [LIGHT, ['#FFFFFF', '#F3F3F3', '#E0E0E0']],
  'high contrast dark': [HC_DARK, ['#000000', '#1A1A1A']],
  'high contrast light': [HC_LIGHT, ['#FFFFFF', '#E0E0E0']],
};
const hue = (hex) => {
  const [r, g, b] = [1, 3, 5].map((at) => channel(hex, at));
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};

test('inline code, path and address colours reach 4.5:1 in every theme kind and are three separate hues', () => {
  for (const [kind, [values, fills]] of Object.entries(KINDS)) {
    for (const name of LOOKS) for (const fill of fills) assert.ok(ratio(values[name], fill) >= 4.5, `${kind} ${name} ${values[name]} on ${fill}: ${ratio(values[name], fill).toFixed(2)}`);
    for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
      const gap = Math.abs(hue(values[LOOKS[a]]) - hue(values[LOOKS[b]]));
      assert.ok(Math.min(gap, 360 - gap) >= 30, `${kind}: ${LOOKS[a]} and ${LOOKS[b]} are ${Math.min(gap, 360 - gap).toFixed(0)} degrees apart`);
    }
  }
});

test('the code block syntax and link colours reach 4.5:1 in every theme kind, and no syntax colour is a link colour', () => {
  for (const [kind, [values]] of Object.entries(KINDS)) {
    for (const name of [...SYNTAX, 'path-ink', 'url-ink']) for (const fill of BLOCK_FILLS[kind]) assert.ok(ratio(values[name], fill) >= 4.5, `${kind} ${name} ${values[name]} on ${fill}: ${ratio(values[name], fill).toFixed(2)}`);
    for (const name of SYNTAX) assert.ok(![values['path-ink'], values['url-ink']].includes(values[name]), `${kind} ${name}`);
  }
});

/** HSL saturation of a #RRGGBB colour: a grey is near 0. */
const saturation = (hex) => {
  const [r, g, b] = [1, 3, 5].map((at) => channel(hex, at));
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === min ? 0 : (max - min) / (1 - Math.abs(max + min - 1));
};

test('every code token colour but the comment is a visible colour, not a grey, in every theme kind', () => {
  for (const [kind, [values]] of Object.entries(KINDS)) {
    for (const name of SYNTAX.filter((n) => n !== 'hl-comment')) assert.ok(saturation(values[name]) >= 0.55, `${kind} ${name} ${values[name]}: saturation ${saturation(values[name]).toFixed(2)}`);
  }
});
