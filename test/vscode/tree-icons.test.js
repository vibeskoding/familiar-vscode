'use strict';
// The status column of the session tree: every bullet is the same size, weight and centre. The dot and the ring are codicons
// (`circle-filled`, `circle-outline`); the working state is an own animated ring (media/working-*.svg) because no codicon spin matches the
// ring (`loading` is a 13 px arc against the 8 px ring). Expected values come from the owner's report (2026-12-22), not from the code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFake, installFake } = require('./fake-vscode');
const { model } = require('../../src/core');
const render = require('../../tools/tree-icons/sheet');

const MEDIA = path.join(__dirname, '..', '..', 'media');
const FOLDER = path.join(path.sep, 'w', 'repo');
const NOW = Date.now();
const MIN = 60 * 1000;
const bg = (extra) => ({ kind: 'background', id: 'abc12345', sessionId: 'abc12345-u', cwd: FOLDER, startedAt: NOW - 5 * MIN, ...extra });

// The allowed bullets of a state column: a codicon of the dot and ring family, or the own working ring.
const ALLOWED_CODICONS = new Set(['circle-filled', 'circle-outline']);
const INVENTORY = [
  // [name, session, icon, colour, asset]
  ['working', bg({ state: 'working', pid: 2 }), 'loading~spin', 'charts.blue', 'working'],
  ['waiting (process)', bg({ state: 'blocked', pid: 2 }), 'circle-filled', 'familiar.needsInput', undefined],
  ['waiting (no process)', bg({ state: 'blocked' }), 'circle-outline', 'familiar.needsInput', undefined],
  ['done (process)', bg({ state: 'done', pid: 2 }), 'circle-filled', 'charts.green', undefined],
  ['done (no process)', bg({ state: 'done' }), 'circle-outline', 'charts.green', undefined],
  ['failed (no process)', bg({ state: 'stopped' }), 'circle-outline', 'familiar.failed', undefined],
  ['saved', { sessionId: 's1', cwd: FOLDER, endState: 'done', lastActivity: NOW }, 'circle-outline', 'charts.green', undefined],
  ['in the Claude Code panel', { sessionId: 's2', cwd: FOLDER, inPanel: true, pid: 3, lastActivity: NOW }, 'circle-filled', 'charts.blue', undefined],
];

test('status inventory: every status bullet is a dot or ring codicon, or the own working ring', () => {
  for (const [name, session, icon, colour, asset] of INVENTORY) {
    const look = model.stateIconOf(session);
    assert.equal(look.icon, icon, `${name}: icon`);
    assert.equal(look.color, colour, `${name}: colour`);
    assert.equal(look.asset, asset, `${name}: asset`);
    if (!look.asset) assert.ok(ALLOWED_CODICONS.has(look.icon), `${name}: ${look.icon} is not in the dot and ring family`);
  }
  for (const [key, state] of Object.entries(model.STATES)) {
    assert.ok(state.asset || ALLOWED_CODICONS.has(state.icon), `state ${key} uses ${state.icon}`);
  }
});

function sessionItem(assets) {
  const hook = installFake(createFake());
  try {
    const { SessionItem } = require('../../src/vscode/views');
    return new SessionItem(bg({ state: 'working', pid: 2 }), 'background', [FOLDER], { assets });
  } finally {
    hook.uninstall();
  }
}

test('a working row shows the own ring as a light and dark pair of files; without the files it falls back to the codicon', () => {
  const pair = { working: { light: { path: '/x/working-light.svg' }, dark: { path: '/x/working-dark.svg' } } };
  assert.equal(sessionItem(pair).iconPath, pair.working);
  assert.equal(sessionItem(undefined).iconPath.id, 'loading~spin');
});

test('the render signature tells the own ring from the codicon, so a state change redraws the row', () => {
  const { listSignature } = require('../../src/vscode/render-signature');
  const pair = { working: { light: { path: '/x/working-light.svg' }, dark: { path: '/x/working-dark.svg' } } };
  const a = sessionItem(pair);
  const b = sessionItem(undefined);
  assert.notEqual(listSignature([a]), listSignature([b]));
});

for (const kind of ['light', 'dark']) {
  test(`working-${kind}.svg is small, valid, inert and in Familiar's activity amber`, () => {
    const text = fs.readFileSync(path.join(MEDIA, `working-${kind}.svg`), 'utf8');
    assert.ok(Buffer.byteLength(text) < 600, `${Buffer.byteLength(text)} bytes`);
    assert.match(text, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 16 16" width="16" height="16">/);
    assert.match(text.trim(), /<\/svg>$/);
    assert.equal((text.match(/<svg/g) || []).length, 1);
    for (const forbidden of [/<script/i, /<foreignObject/i, /\bon[a-z]+=/i, /href=/i, /url\(/i, /<image/i, /<use/i, /@import/i, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/i, /<!ENTITY/i]) {
      assert.doesNotMatch(text, forbidden, String(forbidden));
    }
    assert.match(text, /@media\(prefers-reduced-motion:reduce\)\{\.a\{animation:none\}\}/, 'reduced motion stops the turning arc');
    // ui-brand's activity token (feat/ui-brand, src/core/panel-tokens.js): #FF9A1F in dark themes, #BA6C00 in light ones.
    assert.match(text, kind === 'dark' ? /stroke="#FF9A1F"/ : /stroke="#BA6C00"/);
    const tags = [...text.matchAll(/<\/?([a-zA-Z]+)/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(tags)].sort(), kind === 'dark' ? ['circle', 'g', 'style', 'svg'] : ['circle', 'g', 'style', 'svg']);
  });
}

test('package.json ships media/ (the working rings are in the package)', () => {
  const ignore = fs.readFileSync(path.join(__dirname, '..', '..', '.vscodeignore'), 'utf8');
  assert.match(ignore, /^!media\/\*\*|^!media\//m);
});

// Headless render: needs Chrome and a codicon font, given by FAMILIAR_CHROME and FAMILIAR_CODICON_TTF (skipped without them).
const CHROME = process.env.FAMILIAR_CHROME;
const FONT = process.env.FAMILIAR_CODICON_TTF;
const SHOTS = process.env.FAMILIAR_TREE_ICON_SHOTS || path.join(os.tmpdir(), 'familiar-tree-icons');
const TOLERANCE_PX = 1;

test('painted size and centre of the working ring match the dot and ring within 1 px, in both themes, selected or not, at 1x and 2x', { skip: !(CHROME && FONT) && 'set FAMILIAR_CHROME and FAMILIAR_CODICON_TTF' }, () => {
  for (const r of render.run({ chrome: CHROME, font: FONT, out: SHOTS, media: MEDIA })) {
    const ring = r.icons['circle-outline'];
    const working = r.icons[Object.keys(r.icons).find((k) => k.startsWith('working'))];
    const where = `${r.theme}${r.selected ? ' selected' : ''} ${r.dpr}x`;
    assert.ok(ring && working, `${where}: both painted`);
    assert.ok(Math.abs(working.w - ring.w) <= TOLERANCE_PX && Math.abs(working.h - ring.h) <= TOLERANCE_PX, `${where}: size ${working.w}x${working.h} vs ring ${ring.w}x${ring.h}`);
    assert.ok(Math.abs(working.cx - ring.cx) <= TOLERANCE_PX, `${where}: centre x ${working.cx} vs ${ring.cx}`);
    assert.ok(Math.abs(working.cy - ring.cy) <= TOLERANCE_PX, `${where}: centre y ${working.cy} vs ${ring.cy}`);
  }
});
