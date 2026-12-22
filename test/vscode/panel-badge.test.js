'use strict';
// The "needs you" badge of a chat panel tab (src/vscode/panel-badge.js): the tab's icon and title follow the open cards, a waiting session and a
// digest question, in real time, per tab, and come back after a reload. Plus the two badge icons (small, valid, no script, the colours of the sessions view).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid, DOCS } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { cleanup, NO_APPROVAL_HOOK } = require('../core/helpers');
const { Transcript } = require('../core/transcript-fixture');
const hook = require('../../src/core/hook-protocol');
const { waitingNeed, DOT } = require('../../src/vscode/panel-badge');

/** A test of the approval hook's cards: skipped on Windows, where Familiar builds no hook. */
const hookTest = (name, fn) => test(name, { skip: NO_APPROVAL_HOOK }, fn);

test.after(cleanup);

const REPO = path.resolve(__dirname, '..', '..');
const media = (name) => path.join(REPO, 'media', name);
const PLAIN = { light: media('chat-panel-light.svg'), dark: media('chat-panel-dark.svg') };
const BADGED = { light: media('chat-panel-needs-light.svg'), dark: media('chat-panel-needs-dark.svg') };
const iconOf = (panel) => ({ light: panel.iconPath.light.fsPath, dark: panel.iconPath.dark.fsPath });
const badged = (title) => `${DOT} ${title} (needs you)`;
const job = (n, extra = {}) => ({ sessionId: sid(n), kind: 'background', id: `aa00000${n}`, name: `Session ${n}`, cwd: DOCS, pid: 4000 + n, state: 'working', ...extra });
const WAITS = { state: 'blocked', status: 'waiting', waitingFor: 'permission prompt' };
const request = (paths, id, session = sid(1)) => fs.writeFileSync(paths.req(id), JSON.stringify({ session_id: session, cwd: DOCS, tool_name: 'Bash', tool_input: { command: 'ls' } }), { mode: 0o600 });
const cardId = () => `${Date.now() - 1000}${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}-${process.pid}`;

test('waitingNeed: every waiting kind needs the user; a working, idle or dead job does not', () => {
  for (const waitingFor of ['permission prompt', 'input needed', 'sandbox request', 'worker request', 'dialog open', 'a kind this build does not know']) {
    assert.equal(waitingNeed([job(1, { ...WAITS, waitingFor })]), true, waitingFor);
  }
  assert.equal(waitingNeed([job(1, { state: 'blocked', status: 'waiting' })]), true, 'status waiting without a kind');
  assert.equal(waitingNeed([job(1, { state: 'blocked', pid: 0 })]), true, 'the blocked kind has no process by definition');
  assert.equal(waitingNeed([job(1)]), false, 'working');
  assert.equal(waitingNeed([job(1, { state: 'blocked', status: 'idle' })]), false, 'idle after a turn');
  assert.equal(waitingNeed([job(1, { ...WAITS, pid: 0 })]), false, 'a waiting record whose process is gone');
  assert.equal(waitingNeed([{ sessionId: sid(1), cwd: DOCS }]), false, 'a saved conversation');
  for (const none of [[], undefined, null]) assert.equal(waitingNeed(none), false);
});

test('a tab starts with the plain mark and its clean title', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    assert.deepEqual(iconOf(panel), PLAIN);
    assert.equal(panel.title, 'Session 1');
  } finally {
    t.cleanup();
  }
});

test('a waiting session badges its tab and clears when it is answered; the page and the saved state keep the clean title', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    const panel = await t.open(1);
    t.data.sessions = [job(1, WAITS)];
    t.panels.sync();
    assert.deepEqual(iconOf(panel), BADGED);
    assert.equal(panel.title, badged('Session 1'));
    assert.equal(panel.got('title').length, 0, 'the page was never sent the marker');
    assert.equal(panel.got('init')[0].state.title, 'Session 1');
    assert.equal(t.panels.entries.get(sid(1)).state.title, 'Session 1');
    t.panels.sync();
    t.data.sessions = [job(1)];
    t.panels.sync();
    assert.deepEqual(iconOf(panel), PLAIN);
    assert.equal(panel.title, 'Session 1');
  } finally {
    t.cleanup();
  }
});

test('a rename while the badge shows keeps the marker around the new title', async () => {
  const t = setup({ rows: { sessions: [job(1, WAITS)] } });
  try {
    const panel = await t.open(1);
    assert.equal(panel.title, badged('Session 1'));
    t.data.sessions = [job(1, { ...WAITS, name: 'Renamed' })];
    t.panels.sync();
    assert.equal(panel.title, badged('Renamed'));
    assert.equal(panel.got('title').at(-1).title, 'Renamed');
  } finally {
    t.cleanup();
  }
});

hookTest('an open card badges the tab, and resolving it clears the badge; a waiting session keeps it until both are gone', async () => {
  const t = setup();
  try {
    await t.panels.cards.ready;
    const { spoolDir } = await t.panels.cards.sessionSettings(sid(1));
    const panel = await t.open(1);
    const paths = hook.spoolPaths(spoolDir);
    const id = cardId();
    request(paths, id);
    await t.panels.cards.spool.scan();
    await waitFor(() => panel.got('card.upsert').length, 'the card');
    assert.deepEqual(iconOf(panel), BADGED);
    assert.equal(panel.title, badged('Session 1'));
    t.data.sessions = [job(1, WAITS)];
    t.panels.sync();
    t.panels.cards.onEvent({ what: 'end', id, reason: 'cancelled' });
    assert.equal(panel.got('card.upsert').at(-1).card.state, 'expired');
    assert.deepEqual(iconOf(panel), BADGED, 'the waiting session still needs you');
    t.data.sessions = [job(1)];
    t.panels.sync();
    assert.deepEqual(iconOf(panel), PLAIN);
    assert.equal(panel.title, 'Session 1');
  } finally {
    t.cleanup();
  }
});

const BLOCK = JSON.stringify({ v: 1, items: [{ kind: 'question', id: 'O-4', text: 'Allow writing a hook?', options: [{ label: 'yes' }, { label: 'no' }] }] });
const reply = `Here is the plan.\n\n\`\`\`familiar-digest\n${BLOCK}\n\`\`\`\n`;

test('a digest question badges the tab while it waits, and the answer in the session clears it', async () => {
  const t = setup();
  const tr = new Transcript();
  tr.user('start');
  tr.text(reply);
  const file = path.join(t.configDir, 'projects', '-work-docs', `${sid(1)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
  try {
    const panel = await t.open(1);
    await waitFor(() => panel.got('digest.counts').some((c) => c.waiting === 1 && !c.scanning), 'the waiting count');
    assert.deepEqual(iconOf(panel), BADGED);
    assert.equal(panel.title, badged('Session 1'));
    const more = new Transcript();
    more.leaf = tr.leaf;
    more.user('O-4: yes');
    fs.appendFileSync(file, more.text_());
    await waitFor(() => panel.got('digest.counts').at(-1).waiting === 0, 'the count drops', 8000);
    assert.deepEqual(iconOf(panel), PLAIN);
    assert.equal(panel.title, 'Session 1');
  } finally {
    t.cleanup();
  }
});

test('two tabs are independent, a hidden tab keeps its badge, and a closed tab leaves nothing behind', async () => {
  const t = setup({ rows: { sessions: [job(1, WAITS), job(2)] } });
  try {
    const first = await t.open(1);
    const second = await t.open(2);
    assert.deepEqual(iconOf(first), BADGED);
    assert.deepEqual(iconOf(second), PLAIN);
    first.hide();
    assert.deepEqual(iconOf(first), BADGED, 'hiding does not clear it');
    t.data.sessions = [job(1, WAITS), job(2, WAITS)];
    t.panels.sync();
    assert.deepEqual(iconOf(second), BADGED);
    t.data.sessions = [job(1), job(2, WAITS)];
    t.panels.sync();
    assert.deepEqual(iconOf(first), PLAIN, 'cleared while hidden');
    assert.deepEqual(iconOf(second), BADGED);
    second.dispose();
    assert.equal(t.panels.entries.has(sid(2)), false);
    assert.equal(t.panels.cards.recs.size, 1);
  } finally {
    t.cleanup();
  }
});

test('reload: a restored tab shows the badge from the session state at once, with the clean title saved', async () => {
  const t = setup({ rows: { sessions: [job(5, { ...WAITS, name: 'Docs sweep' })] } });
  try {
    const panel = await t.fake.restorePanel('familiar.panel', { v: 1, sessionId: sid(5), title: 'Docs sweep', cwd: DOCS, bookmarksOpen: false });
    assert.deepEqual(iconOf(panel), BADGED);
    assert.equal(panel.title, badged('Docs sweep'));
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length, 'init');
    assert.equal(panel.got('init')[0].state.title, 'Docs sweep', 'the saved state never holds the marker');
  } finally {
    t.cleanup();
  }
});

test('a restored tab of a session that does not wait shows the plain mark', async () => {
  const t = setup({ rows: { sessions: [job(5)] } });
  try {
    const panel = await t.fake.restorePanel('familiar.panel', { v: 1, sessionId: sid(5), title: 'Docs sweep', cwd: DOCS, bookmarksOpen: false });
    assert.deepEqual(iconOf(panel), PLAIN);
    assert.equal(panel.title, 'Docs sweep');
  } finally {
    t.cleanup();
  }
});

// ---- the icons ----


for (const [name, mascot, dot] of [['dark', '#FF9A1F', '#3794FF'], ['light', '#E86A00', '#005FB8']]) {
  test(`chat-panel-needs-${name}.svg: small, valid, no script or reference, mascot ${mascot}, blue dot ${dot}`, () => {
    const svg = fs.readFileSync(media(`chat-panel-needs-${name}.svg`), 'utf8');
    assert.ok(Buffer.byteLength(svg) < 1024, `${Buffer.byteLength(svg)} bytes`);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24" width="16" height="16">[\s\S]*<\/svg>\n?$/);
    assert.equal((svg.match(/<svg/g) || []).length, 1);
    assert.doesNotMatch(svg, /<script|<style|<foreignObject|<image|<use|<a[ >]|\bon\w+=|href=|@import|animate|javascript:/i);
    assert.deepEqual([...svg.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]), ['#k'], 'the only reference is the local mask');
    assert.deepEqual([...svg.matchAll(/fill="(#[0-9A-Fa-f]{6})"/g)].map((m) => m[1].toUpperCase()).filter((c) => !['#FFFFFF', '#000000'].includes(c)), [mascot, dot.toUpperCase()]);
    // The mascot paths are the tab icon's own, byte for byte.
    const plain = fs.readFileSync(media(`chat-panel-${name}.svg`), 'utf8');
    assert.equal(svg.match(/ d="([^"]+)"/)[1], plain.match(/ d="([^"]+)"/)[1]);
    assert.doesNotMatch(svg, /D97757/i);
    // The dot's centre is at 5 o'clock (150 degrees clockwise from 12), the dot lies inside the view box, and a gap is cut around it.
    const circles = [...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)" fill="(#[0-9A-Fa-f]+)"/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), r: Number(m[3]), fill: m[4] }));
    const [gap, mark] = circles;
    assert.ok(Math.abs((Math.atan2(mark.x - 12, 12 - mark.y) * 180) / Math.PI - 150) < 1, `${mark.x},${mark.y}`);
    assert.ok(mark.x + mark.r <= 24 && mark.y + mark.r <= 24, 'not clipped');
    assert.deepEqual([gap.x, gap.y, gap.fill], [mark.x, mark.y, '#000']);
    assert.ok(gap.r - mark.r >= 1, 'the gap is at least two thirds of a pixel at 16 px');
  });
}

// ---- one rule for the header button and the tab badge ----

const buttonState = (panel) => panel.got('card.approvals').at(-1).state;

hookTest('the header approvals button and the tab badge read one rule: pending means badged, in every state of a session', async () => {
  const t = setup();
  try {
    await t.panels.cards.ready;
    const { spoolDir } = await t.panels.cards.sessionSettings(sid(1));
    const panel = await t.open(1);
    const paths = hook.spoolPaths(spoolDir);
    const rows = [];
    const snap = (label, expectBadge, expectButton) => rows.push({ label, badge: JSON.stringify(iconOf(panel)) === JSON.stringify(BADGED), button: buttonState(panel), expectBadge, expectButton });
    await waitFor(() => panel.got('card.approvals').length, 'the first button state');
    snap('nothing waits', false, undefined);
    const id = cardId();
    request(paths, id);
    await t.panels.cards.spool.scan();
    await waitFor(() => panel.got('card.upsert').length, 'the card');
    snap('a card is open', true, 'pending');
    t.panels.cards.onEvent({ what: 'end', id, reason: 'cancelled' });
    snap('the card resolved', false, undefined);
    t.data.sessions = [job(1, WAITS)];
    t.panels.sync();
    snap('the session waits, no card (an extra source of the badge)', true, undefined);
    t.data.sessions = [job(1)];
    t.panels.sync();
    snap('the session works again', false, undefined);
    for (const r of rows) {
      assert.equal(r.badge, r.expectBadge, `${r.label}: badge`);
      if (r.expectButton) assert.equal(r.button, r.expectButton, `${r.label}: button`);
      else assert.notEqual(r.button, 'pending', `${r.label}: the button is not pending`);
      // The invariant: a pending button always has the badge; the badge without a pending button comes only from the waiting row or a digest question.
      if (r.button === 'pending') assert.equal(r.badge, true, `${r.label}: pending implies badge`);
    }
  } finally {
    t.cleanup();
  }
});
