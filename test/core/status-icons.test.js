'use strict';
// The session bullets (owner's sheet, 2026-12-22): colour = status, shape = location and fork. Expected names and hues come from
// the sheet, not from the code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { model } = require('../../src/core');
const { PALETTE, images } = require('../../tools/status-icons/generate');

const ROOT = path.join(__dirname, '..', '..');
const STATUS_DIR = path.join(ROOT, 'media', 'status');
// A folder as this platform writes it (Windows paths carry a drive, without which they are not absolute).
const folder = (p) => path.resolve(p);
const FOLDERS = [folder('/w/repo'), folder('/w/other')];
const PARENT = '00000000-0000-4000-8000-000000000001';

const bg = (extra) => ({ kind: 'background', id: 'abc12345', sessionId: 'abc12345-u', ...extra });
const PLACES = {
  root: { cwd: folder('/w/repo') },
  'root-fork': { cwd: folder('/w/other'), forkedFrom: [PARENT] },
  inside: { cwd: folder('/w/repo/sub/deep') },
  'inside-fork': { cwd: folder('/w/repo/sub'), forkedFrom: [PARENT] },
  outside: { cwd: folder('/elsewhere') },
  'outside-fork': { cwd: folder('/w/repo2'), forkedFrom: [PARENT] },
};
const STATUSES = {
  idle: [{ endState: undefined }, {}],
  running: [bg({ state: 'working', pid: 2 }), {}],
  input: [bg({ state: 'blocked', pid: 2 }), {}],
  done: [bg({ state: 'done' }), {}],
  killed: [bg({ state: 'stopped' }), {}],
  archived: [bg({ state: 'done' }), { archived: true }],
};

for (const [place, at] of Object.entries(PLACES)) {
  for (const [status, [row, options]] of Object.entries(STATUSES)) {
    test(`matrix: ${place} x ${status}`, () => {
      const session = { sessionId: 's', ...row, ...at };
      const name = model.iconNameOf(session, { folders: FOLDERS, ...options });
      assert.equal(name, status === 'running' ? 'running' : `${place}-${status}`);
      assert.equal(model.statusOf(session, options), status);
      for (const theme of ['light', 'dark']) assert.ok(fs.existsSync(path.join(STATUS_DIR, `${name}-${theme}.svg`)), `${name}-${theme}.svg`);
    });
  }
}

test('status: what each kind of session data shows', () => {
  const panel = (extra) => ({ kind: 'interactive', sessionId: 's', inPanel: true, pid: 3, ...extra });
  const cases = [
    ['saved, no turn', { sessionId: 's' }, 'idle'],
    ['saved, interrupted', { sessionId: 's', endState: 'interrupted' }, 'idle'],
    ['saved, completed', { sessionId: 's', endState: 'done' }, 'done'],
    ['saved, unanswered question', { sessionId: 's', endState: 'waiting' }, 'input'],
    ['saved, unfinished turn', { sessionId: 's', endState: 'failed' }, 'killed'],
    ['live job with nothing pending', bg({ pid: 2 }), 'idle'],
    ['busy job', bg({ pid: 2, status: 'busy' }), 'running'],
    ['failed job', bg({ state: 'failed' }), 'killed'],
    ['job gone without a state', bg({}), 'killed'],
    ['panel, busy, turn in flight', panel({ status: 'busy', endState: 'failed' }), 'running'],
    ['panel, waiting', panel({ status: 'waiting' }), 'input'],
    ['panel, waitingFor', panel({ waitingFor: 'permission prompt' }), 'input'],
    ['panel, idle after a turn', panel({ status: 'idle', endState: 'done' }), 'done'],
    ['panel, idle after a failed turn', panel({ status: 'idle', endState: 'failed' }), 'killed'],
    ['panel, no status, unfinished turn', panel({ endState: 'failed' }), 'idle'],
    ['other window', { kind: 'interactive', sessionId: 's', inOtherWindow: true, pid: 3, status: 'busy' }, 'running'],
    ['rewound original', { sessionId: 's', endState: 'done', rewoundTo: PARENT }, 'archived'],
    ['compacted original', bg({ state: 'stopped', continued: true, rewoundTo: PARENT }), 'archived'],
    ['nothing', undefined, 'idle'],
  ];
  for (const [name, session, expected] of cases) assert.equal(model.statusOf(session), expected, name);
});

test('location and fork: the folder itself, below it, unrelated, a parent, none; marks that are not session ids do not count', () => {
  const at = (cwd, folders = FOLDERS) => model.locationOf({ cwd }, folders);
  assert.equal(at(`${folder('/w/repo')}${path.sep}`), 'root');
  assert.equal(at(folder('/w/repo/x')), 'inside');
  assert.equal(at(folder('/w/repo-x')), 'outside');
  assert.equal(at(folder('/w')), 'outside', 'a parent of an open folder is not inside it');
  assert.equal(at(undefined), 'outside');
  assert.equal(at(7), 'outside');
  assert.equal(at(folder('/w/repo'), []), 'outside');
  assert.equal(at(folder('/w/repo/in'), [folder('/w/repo'), folder('/w/repo/in')]), 'root', 'nested open folders: the folder itself wins');
  assert.equal(model.isForked({ forkedFrom: [PARENT] }), true);
  for (const forkedFrom of [undefined, [], ['x'], PARENT]) assert.equal(model.isForked({ forkedFrom }), false, String(forkedFrom));
  assert.equal(model.isForked({ continuedFrom: PARENT, continued: true }), false, 'a compaction is not a fork');
});

test('the tooltip and the screen-reader label say what colour and shape stand for', () => {
  const s = { kind: 'interactive', sessionId: 's', inPanel: true, pid: 3, status: 'busy', cwd: folder('/w/repo/sub'), forkedFrom: [PARENT], name: 'n' };
  const rows = Object.fromEntries(model.tooltipRows(s, Date.now(), { folders: FOLDERS }).rows);
  assert.equal(rows.State, 'Running');
  assert.equal(rows.Location, "Below this window's folder");
  assert.equal(rows.Forked, 'from session 00000000');
  assert.equal(rows['Claude Code panel'], 'open');
  assert.match(model.accessibleLabel(s, { folders: FOLDERS }), /^n, running, process running, forked, in Claude Code panel/);
  assert.equal(Object.fromEntries(model.tooltipRows({ sessionId: 's' }, Date.now(), { archived: true }).rows).State, 'Archived: saved conversation');
});

test('the committed images are the generator\'s output, nothing more and nothing less', () => {
  const made = images();
  assert.deepEqual(fs.readdirSync(STATUS_DIR).sort(), Object.keys(made).sort());
  assert.equal(Object.keys(made).length, 2 * (6 * 5 + 1));
  for (const [name, text] of Object.entries(made)) {
    assert.equal(fs.readFileSync(path.join(STATUS_DIR, name), 'utf8'), text, name);
    assert.match(text, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 16 16" width="16" height="16">/, name);
    assert.doesNotMatch(text, /<script|<foreignObject|\son\w+=|href=|<image|<use|@import|javascript:/i, name);
  }
});

// Sidebar backgrounds of the default themes (the values of test/vscode/accessibility.test.js).
const SIDEBAR = { dark: ['#181818', '#252526'], light: ['#F8F8F8', '#FFFFFF', '#F3F3F3'] };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const luminance = (hex) => {
  const [r, g, b] = rgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('every bullet colour keeps 3:1 against the sidebar of its theme (WCAG 1.4.11)', () => {
  for (const [theme, colours] of Object.entries(PALETTE)) {
    for (const [status, colour] of Object.entries(colours)) {
      for (const background of SIDEBAR[theme]) assert.ok(ratio(colour, background) >= 3, `${theme} ${status} ${colour} on ${background}: ${ratio(colour, background).toFixed(2)}`);
    }
  }
});

/** True for a saturated blue: hue 180 to 245 degrees (purple starts above). */
function isBlue(hex) {
  const [r, g, b] = rgb(hex);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!max || d / max < 0.25) return false;
  const hue = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  return hue >= 180 && hue <= 245;
}

test('the only blue status mark is the needs-input dot of the tab icon', () => {
  assert.equal(isBlue('#3794FF') && isBlue('#005FB8') && !isBlue('#8B6CF0') && !isBlue('#6A45D9'), true, 'the detector tells blue from purple');
  const media = path.join(ROOT, 'media');
  const svgs = [...fs.readdirSync(media).filter((n) => n.endsWith('.svg')), ...fs.readdirSync(STATUS_DIR).map((n) => `status/${n}`)];
  const blue = svgs.filter((n) => (fs.readFileSync(path.join(media, n), 'utf8').match(/#[0-9A-Fa-f]{6}\b/g) || []).some(isBlue));
  assert.deepEqual(blue.sort(), ['chat-panel-needs-dark.svg', 'chat-panel-needs-light.svg']);
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const c of manifest.contributes.colors) for (const value of Object.values(c.defaults)) assert.equal(isBlue(value), false, `${c.id} ${value}`);
  for (const file of ['src/core/model.js', 'src/vscode/views.js', 'src/vscode/extension.js', 'src/vscode/status-icons.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /charts\.blue/, file);
  }
});

test('every glyph leaves 3 px to the tree guide on the box\'s first pixel, with one centre and diameter for all', () => {
  // Outer radius 5.5: left edge 4 (guide 1 px, then 3 px clear), right edge 15.
  const [x, y] = [9.5, 8];
  for (const [name, text] of Object.entries(images())) {
    const circles = [...text.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)"/g)];
    for (const c of circles) assert.deepEqual([Number(c[1]), Number(c[2])], [x, y], name);
  }
});

test('the running mark is the outline circle: a faint track and an arc of the same centre, radius and stroke', () => {
  const [x, y] = [9.5, 8];
  const made = images();
  for (const theme of ['light', 'dark']) {
    const text = made[`running-${theme}.svg`];
    const [, radius, width] = /<circle cx="9\.5" cy="8" r="([\d.]+)" fill="none" stroke="#\w{6}" stroke-width="([\d.]+)" opacity="0\.3"/.exec(text);
    assert.ok(made[`outside-idle-${theme}.svg`].includes(`r="${radius}" fill="none"`) && made[`outside-idle-${theme}.svg`].includes(`stroke-width="${width}"`), 'the outline glyph\'s circle');
    const arc = /<path d="M([\d.]+) ([\d.]+)A([\d.]+) \3 0 1 1 ([\d.]+) ([\d.]+)" fill="none" stroke="#\w{6}" stroke-width="([\d.]+)"/.exec(text).slice(1).map(Number);
    assert.deepEqual([arc[2], arc[5]], [Number(radius), Number(width)]);
    for (const [px, py] of [[arc[0], arc[1]], [arc[3], arc[4]]]) assert.ok(Math.abs(Math.hypot(px - x, py - y) - radius) < 0.01, `${px},${py} on the circle`);
    // 75:25 (owner, 2026-12-24): the clockwise sweep from the start to the end of the large arc is three quarters of the circle.
    const angle = (px, py) => (Math.atan2(px - x, y - py) * 180) / Math.PI;
    const sweep = (((angle(arc[3], arc[4]) - angle(arc[0], arc[1])) % 360) + 360) % 360;
    assert.ok(Math.abs(sweep - 270) < 0.5, `the bright arc is ${sweep} of 360 degrees`);
  }
});

test('the composer\'s busy ring is the running mark: the same share of bright arc and the same dim track', () => {
  const logic = require('../../src/core/composer-logic');
  const { ARC_SHARE, TRACK_OPACITY } = require('../../tools/status-icons/generate');
  assert.equal(ARC_SHARE, 0.75);
  assert.equal(logic.BUSY_ARC_PERCENT, ARC_SHARE * 100);
  assert.equal(logic.BUSY_TRACK_OPACITY, TRACK_OPACITY);
  const css = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'composer.css'), 'utf8');
  assert.match(css, /\.cmp-ring\[data-compacting="true"\] \.cmp-ring-track \{\s*stroke: var\(--familiar-cmp-busy\);\s*stroke-opacity: 0\.3;/);
  assert.match(css, /\.cmp-busy-track \{\s*stroke-opacity: 0\.3;/);
  assert.match(logic.busyArc(), /^M8\.5 1A7\.5 7\.5 0 1 1 1 8\.5$/, 'from 12 o\'clock over three quarters, the large arc');
  const tokens = require('../../src/core/panel-tokens');
  const text = JSON.stringify(tokens);
  for (const colour of [PALETTE.dark.running, PALETTE.light.running]) assert.ok(text.includes(`"cmp-busy":"${colour}"`), `the running orange ${colour} in the fixed themes`);
  assert.doesNotMatch(text + css, /#D97757/i, 'no terracotta');
});

// The editor redraws its window for a moving image as long as the row is on screen (measured 2026-12-29: 20 frames a second for one bullet).
test('no image the editor shows moves by itself', () => {
  const media = path.join(ROOT, 'media');
  const svgs = [...fs.readdirSync(media).filter((n) => n.endsWith('.svg')), ...fs.readdirSync(STATUS_DIR).map((n) => `status/${n}`)];
  assert.ok(svgs.length > 60);
  for (const name of svgs) assert.doesNotMatch(fs.readFileSync(path.join(media, name), 'utf8'), /@keyframes|animation|<animate|<set\b/i, name);
});
