'use strict';
// The activity role (running marks, working dots, running disc and halo) is Familiar's amber, held in ONE token of the FIXED table. These tests pin the
// value, its contrast (WCAG 2.2 1.4.11: 3:1 for UI marks) and its distance from the reference's brand orange, so nobody drifts into it by accident.
// The distance is CIEDE2000 (Sharma, Wu, Dalal 2005) between sRGB (D65) colours; the hue angle is the CIELAB hue h_ab.
const test = require('node:test');
const { PALETTE } = require('../../tools/status-icons/generate');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { FIXED, COLOURS, ALL, literalColours } = require('../../src/core/panel-tokens');

const TERRACOTTA = '#D97757';
/** Smallest accepted CIEDE2000 distance from the terracotta (a just-noticeable difference is about 2; 15 is a clearly different colour). */
const MIN_DELTA_E = 15;
/** Smallest accepted CIELAB hue angle difference in degrees. */
const MIN_HUE_DEGREES = 15;
const DARK_KEY = 'body.vscode-dark:not(.vscode-high-contrast)';
const LIGHT_KEY = 'body.vscode-light:not(.vscode-high-contrast-light)';
const DARK_SURFACES = ['#121314', '#1F1F1F', '#1D1E1F', '#191A1B'];
const LIGHT_SURFACES = ['#FFFFFF', '#F3F3F3'];

const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => { const [r, g, b] = rgb(hex).map(linear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

function lab(hex) {
  const [r, g, b] = rgb(hex).map(linear);
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
const DEG = Math.PI / 180;
const hueOf = (b, a) => { const h = Math.atan2(b, a) / DEG; return h < 0 ? h + 360 : h; };
/** CIELAB hue angle h_ab in degrees. */
const labHue = (hex) => { const [, a, b] = lab(hex); return hueOf(b, a); };
/** Smallest angle between two hue angles, in degrees. */
const hueGap = (h1, h2) => { const d = Math.abs(h1 - h2) % 360; return d > 180 ? 360 - d : d; };

/** CIEDE2000 colour difference of two #RRGGBB colours. */
function deltaE2000(hex1, hex2) {
  const [L1, a1, b1] = lab(hex1);
  const [L2, a2, b2] = lab(hex2);
  const cBar = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const g = 0.5 * (1 - Math.sqrt(cBar ** 7 / (cBar ** 7 + 25 ** 7)));
  const ap1 = (1 + g) * a1;
  const ap2 = (1 + g) * a2;
  const cp1 = Math.hypot(ap1, b1);
  const cp2 = Math.hypot(ap2, b2);
  const hp1 = b1 === 0 && ap1 === 0 ? 0 : hueOf(b1, ap1);
  const hp2 = b2 === 0 && ap2 === 0 ? 0 : hueOf(b2, ap2);
  let dh = 0;
  if (cp1 * cp2 !== 0) { dh = hp2 - hp1; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360; }
  const dL = L2 - L1;
  const dC = cp2 - cp1;
  const dH = 2 * Math.sqrt(cp1 * cp2) * Math.sin((dh * DEG) / 2);
  const lBar = (L1 + L2) / 2;
  const cpBar = (cp1 + cp2) / 2;
  let hBar = hp1 + hp2;
  if (cp1 * cp2 !== 0) hBar = Math.abs(hp1 - hp2) <= 180 ? (hp1 + hp2) / 2 : (hp1 + hp2 < 360 ? (hp1 + hp2 + 360) / 2 : (hp1 + hp2 - 360) / 2);
  const t = 1 - 0.17 * Math.cos((hBar - 30) * DEG) + 0.24 * Math.cos(2 * hBar * DEG) + 0.32 * Math.cos((3 * hBar + 6) * DEG) - 0.2 * Math.cos((4 * hBar - 63) * DEG);
  const dTheta = 30 * Math.exp(-(((hBar - 275) / 25) ** 2));
  const rc = 2 * Math.sqrt(cpBar ** 7 / (cpBar ** 7 + 25 ** 7));
  const sl = 1 + (0.015 * (lBar - 50) ** 2) / Math.sqrt(20 + (lBar - 50) ** 2);
  const sc = 1 + 0.045 * cpBar;
  const sh = 1 + 0.015 * cpBar * t;
  const rt = -Math.sin(2 * dTheta * DEG) * rc;
  return Math.sqrt((dL / sl) ** 2 + (dC / sc) ** 2 + (dH / sh) ** 2 + rt * (dC / sc) * (dH / sh));
}

test('CIEDE2000 helper reproduces published reference pairs (Sharma 2005, table 1)', () => {
  assert.equal(deltaE2000('#000000', '#000000'), 0);
  assert.ok(deltaE2000('#FFFFFF', '#000000') > 99, 'black to white is about 100');
  assert.ok(deltaE2000(TERRACOTTA, TERRACOTTA) === 0);
  assert.ok(Math.abs(deltaE2000('#FF0000', '#00FF00') - 86.6) < 1, 'red to green');
});

test('the activity role: the mascot amber in dark, a darker amber in light, the theme contrast colour in high contrast', () => {
  assert.equal(FIXED[DARK_KEY].activity, '#FF9A1F', 'the mascot fill of media/chat-panel-dark.svg');
  assert.equal(FIXED[LIGHT_KEY].activity, '#BA6C00');
  assert.match(fs.readFileSync(path.join(__dirname, '../../media/chat-panel-dark.svg'), 'utf8'), /fill="#FF9A1F"/, 'the dark amber is the mascot fill');
  assert.match(COLOURS.activity, /^var\(--vscode-contrastActiveBorder, var\(--vscode-progressBar-background\)\)$/, 'the fallback for every other kind keeps a theme variable');
  assert.equal(ALL.activity, COLOURS.activity);
});

test('the activity colours stay away from the reference terracotta: CIEDE2000 >= 15 and a CIELAB hue gap >= 15 degrees', () => {
  for (const key of [DARK_KEY, LIGHT_KEY]) {
    const value = FIXED[key].activity;
    assert.ok(deltaE2000(value, TERRACOTTA) >= MIN_DELTA_E, `${key}: ${value} is dE00 ${deltaE2000(value, TERRACOTTA).toFixed(1)} from ${TERRACOTTA}`);
    assert.ok(hueGap(labHue(value), labHue(TERRACOTTA)) >= MIN_HUE_DEGREES, `${key}: ${value} hue ${labHue(value).toFixed(1)} vs ${labHue(TERRACOTTA).toFixed(1)}`);
    assert.notEqual(value.toUpperCase(), TERRACOTTA);
  }
});

test('the guard fails for a colour that drifts toward the terracotta', () => {
  for (const near of ['#D97757', '#DB7A5A', '#E0805F', '#D6704F', '#E8845F']) {
    assert.ok(deltaE2000(near, TERRACOTTA) < MIN_DELTA_E, `${near} must count as too close`);
  }
  assert.ok(deltaE2000('#E86A00', TERRACOTTA) < MIN_DELTA_E, 'the mascot light fill is also within the guard, so light uses a darker amber');
});

test('the activity marks reach 3:1 on every surface they sit on', () => {
  for (const surface of DARK_SURFACES) assert.ok(ratio(FIXED[DARK_KEY].activity, surface) >= 3, `dark on ${surface}: ${ratio(FIXED[DARK_KEY].activity, surface).toFixed(2)}`);
  for (const surface of LIGHT_SURFACES) assert.ok(ratio(FIXED[LIGHT_KEY].activity, surface) >= 3, `light on ${surface}: ${ratio(FIXED[LIGHT_KEY].activity, surface).toFixed(2)}`);
});

test('no token role holds a literal colour: the amber lives only in the FIXED table', () => {
  assert.deepEqual(literalColours(Object.values(COLOURS).join(' ')), []);
  assert.deepEqual(literalColours(Object.values(ALL).join(' ')), []);
});

test('the running marks read the one token: no stylesheet names the activity amber or a second activity colour', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '../../media/panel', file), 'utf8');
  assert.match(read('composer.css'), /\.cmp-dots i \{[^}]*background: var\(--familiar-activity\)/, 'the agents chip dots');
  assert.match(read('transcript.css'), /\.dots i \{[^}]*background: var\(--familiar-activity\)/, 'the working-line dots');
  assert.match(read('transcript.css'), /\.mark\[data-state="running"\][^{]*\{[^}]*solid var\(--familiar-activity\)/, 'the group ring');
  // The Agents window states a session status by colour alone, so its running dots are the status orange of docs/status-icons.md (owner, 2026-12-22).
  assert.match(read('agents.css'), /\.agt-mark i \{[^}]*background: var\(--familiar-agt-running\)/, 'the three dots of a running agent (LC-326)');
});

test('the card accent (pending permission, question and plan cards) is the needs-input yellow of the bullets, not the running orange, and reaches 3:1 on the card surface', () => {
  assert.equal(FIXED[DARK_KEY]['crd-accent'], PALETTE.dark.input);
  assert.equal(FIXED[LIGHT_KEY]['crd-accent'], PALETTE.light.input);
  for (const key of [DARK_KEY, LIGHT_KEY]) assert.notEqual(FIXED[key]['crd-accent'], FIXED[key].activity, key);
  assert.equal(COLOURS['crd-accent'], 'var(--vscode-editorWarning-foreground)', 'high contrast and other kinds: the theme warning colour');
  for (const surface of ['#202122', '#202020', '#1F1F1F', '#121314']) assert.ok(ratio(FIXED[DARK_KEY]['crd-accent'], surface) >= 3, `dark on ${surface}`);
  for (const surface of ['#F3F3F3', '#FFFFFF']) assert.ok(ratio(FIXED[LIGHT_KEY]['crd-accent'], surface) >= 3, `light on ${surface}`);
});
