'use strict';
// The "needs input" notice across windows: two fake windows that share one storage folder (the real registry and claim files under .cache).
// One popup per wait, in the focused window, else the window that holds the tab; a click shows the tab where it is; nothing repeats.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { WindowRegistry } = require('../../src/core/windows');
const { NoticeClaims, electNotifier, CLAIM_TTL_MS } = require('../../src/core/notice-owner');
const { NeedsNotice, OPEN, GO } = require('../../src/vscode/needs-notice');
const { tempDir, cleanup } = require('../core/helpers');
const { waitFor } = require('./harness');

test.after(cleanup);

const SID = '00000000-0000-4000-8000-0000000000a1';
const ROW = { sessionId: SID, name: 'dev/vk/familiar-mobile', summary: 'approve Bash: ls' };

/** Two windows of one machine: `a` and `b`, with their own tabs and focus, beating into one shared folder. */
function machine() {
  const shared = tempDir('test-needs-notice-');
  const registry = new WindowRegistry(path.join(shared, 'windows.json'));
  const claims = new NoticeClaims(path.join(shared, 'notices'));
  const make = (pid, folder) => {
    const win = { pid, folder, tabs: new Set(), visible: new Set(), focused: false, enabled: true, waiting: new Set(), shown: [], opened: [], revealedHere: [], asked: [], statuses: [], answer: undefined };
    win.notice = new NeedsNotice({
      pid, others: () => registry.others(pid), focused: () => win.focused, openIds: () => [...win.tabs], isVisible: (id) => win.visible.has(id),
      claims, enabled: () => win.enabled, stillWaits: (key) => win.waiting.has(key),
      show: async (text, button) => { win.shown.push({ text, button }); return win.answer; },
      open: async (row) => { win.opened.push(row.sessionId); },
      revealHere: async (id) => (win.tabs.has(id) ? (win.revealedHere.push(id), true) : undefined),
      revealIn: async (other, row) => { win.asked.push({ to: other.pid, folder: other.folder, sessionId: row.sessionId }); },
      status: (text) => win.statuses.push(text), labelOf: (row) => row.name, summaryOf: (row) => row.summary, life: { disposed: false },
    });
    win.beat = () => registry.beat({ pid, startKey: `k${pid}`, intervalMs: 5000, sessions: [...win.tabs], focused: win.focused, folder });
    return win;
  };
  return { a: make(4101, '/work/vibeskoding'), b: make(4102, '/work/familiar-vscode'), claims, shared };
}

/** Both windows see the session start to wait, as their polls would. */
async function waitStarts(m, row = ROW) {
  for (const w of [m.a, m.b]) w.waiting.add(row.sessionId);
  await m.a.beat();
  await m.b.beat();
  await m.a.notice.announce([row], m.a.waiting);
  await m.b.notice.announce([row], m.b.waiting);
  await new Promise((resolve) => setImmediate(resolve));
}

test('elect: the focused window tells; else the holder; else the lowest pid; the holder is the focused one when it holds the tab', () => {
  const s = SID;
  assert.deepEqual(electNotifier([{ pid: 9, sessions: [s] }, { pid: 3, focused: true }], s), { notifier: 3, holder: 9 });
  assert.deepEqual(electNotifier([{ pid: 9, sessions: [s] }, { pid: 3 }], s), { notifier: 9, holder: 9 });
  assert.deepEqual(electNotifier([{ pid: 9 }, { pid: 3 }], s), { notifier: 3, holder: undefined });
  assert.deepEqual(electNotifier([{ pid: 9, sessions: [s.toUpperCase()] }, { pid: 3, sessions: [s], focused: true }], s), { notifier: 3, holder: 3 });
  assert.deepEqual(electNotifier([], s), { notifier: undefined, holder: undefined });
});

test('the tab is in window A, the user is in window B: only B tells, names A, and its click asks A to show the tab', async () => {
  const m = machine();
  m.a.tabs.add(SID);
  m.b.focused = true;
  m.b.answer = GO;
  await waitStarts(m);
  assert.equal(m.a.shown.length, 0, 'no second popup in the holder');
  assert.equal(m.b.shown.length, 1);
  assert.equal(m.b.shown[0].button, GO);
  assert.match(m.b.shown[0].text, /needs input: approve Bash: ls\. It is open in another window \(vibeskoding\)\./);
  await waitFor(() => m.b.asked.length === 1, 'the request to window A');
  assert.deepEqual(m.b.asked, [{ to: 4101, folder: '/work/vibeskoding', sessionId: SID }]);
  assert.deepEqual(m.b.opened, [], 'never a second tab');
});

test('no window has the focus: the holder tells with Open and its click shows its own tab', async () => {
  const m = machine();
  m.b.tabs.add(SID);
  m.b.answer = OPEN;
  await waitStarts(m);
  assert.equal(m.a.shown.length, 0);
  assert.equal(m.b.shown.length, 1);
  assert.equal(m.b.shown[0].button, OPEN);
  await waitFor(() => m.b.revealedHere.length === 1, 'the tab shown');
  assert.deepEqual(m.b.revealedHere, [SID]);
  assert.deepEqual(m.b.opened, []);
});

test('nobody has the tab: one window tells, once per wait; the next wait is told again', async () => {
  const m = machine();
  await waitStarts(m);
  assert.equal(m.a.shown.length + m.b.shown.length, 1);
  // The same wait, seen again by the next polls: no repeat.
  await m.a.notice.announce([ROW], m.a.waiting);
  await m.b.notice.announce([ROW], m.b.waiting);
  assert.equal(m.a.shown.length + m.b.shown.length, 1);
  // The wait ends (answered): the claim goes; the next wait is a new popup.
  for (const w of [m.a, m.b]) {
    w.waiting.clear();
    await w.notice.announce([], w.waiting);
  }
  assert.deepEqual(fs.readdirSync(path.join(m.shared, 'notices')), []);
  await waitStarts(m);
  assert.equal(m.a.shown.length + m.b.shown.length, 2);
});

test('the user looks at the session\'s tab: no popup anywhere; the setting off: no popup either', async () => {
  const m = machine();
  m.a.tabs.add(SID);
  m.a.visible.add(SID);
  m.a.focused = true;
  await waitStarts(m);
  assert.equal(m.a.shown.length + m.b.shown.length, 0);
  const off = machine();
  off.a.enabled = false;
  off.b.enabled = false;
  await waitStarts(off);
  assert.equal(off.a.shown.length + off.b.shown.length, 0);
});

test('a click after the wait ended opens nothing new when no window has a tab; a tab here is still shown', async () => {
  const m = machine();
  await waitStarts(m);
  const teller = m.a.shown.length ? m.a : m.b;
  assert.equal(m.a.shown.length + m.b.shown.length, 1);
  teller.waiting.clear();
  await teller.notice.click(ROW);
  assert.deepEqual(teller.opened, []);
  assert.match(teller.statuses.at(-1), /no longer needs input/);
  teller.tabs.add(SID);
  await teller.notice.click(ROW);
  assert.deepEqual(teller.revealedHere.at(-1), SID);
});

test('claims: two windows that both think they tell: one wins; a claim of a window that stopped renewing is taken over after its time', async () => {
  const dir = path.join(tempDir('test-needs-claims-'), 'notices');
  let now = 1000;
  const claims = new NoticeClaims(dir, { clock: () => now });
  const [first, second] = await Promise.all([claims.claim(SID, 1), claims.claim(SID, 2)]);
  assert.equal(Number(first) + Number(second), 1, 'exactly one');
  const winner = first ? 1 : 2;
  const loser = first ? 2 : 1;
  assert.equal(await claims.claim(SID, winner), true, 'its own claim again');
  now += CLAIM_TTL_MS - 1;
  assert.equal(await claims.claim(SID, loser), false, 'not yet stale');
  now += 2;
  assert.equal(await claims.claim(SID, loser), true, 'stale: taken over');
  await claims.release(SID, winner);
  assert.equal(fs.readdirSync(dir).length, 1, 'only the holder releases');
  await claims.release(SID, loser);
  assert.equal(fs.readdirSync(dir).length, 0);
});

test('registry: a heartbeat carries the tabs, the focus and the folder; malformed ones are dropped, the beat itself stays valid', async () => {
  const registry = new WindowRegistry(path.join(tempDir('test-needs-reg-'), 'windows.json'));
  await registry.beat({ pid: 5001, startKey: 'k', intervalMs: 5000, sessions: [SID], focused: true, folder: '/work/x' });
  await registry.beat({ pid: 5002, startKey: 'k', intervalMs: 5000, sessions: ['not-an-id'], focused: 'yes', folder: 'relative/x' });
  const seen = await registry.others(1);
  const byPid = Object.fromEntries(seen.map((w) => [w.pid, w]));
  assert.deepEqual(byPid[5001].sessions, [SID]);
  assert.equal(byPid[5001].focused, true);
  assert.equal(byPid[5001].folder, '/work/x');
  assert.equal(byPid[5002].sessions, undefined);
  assert.equal(byPid[5002].focused, undefined);
  assert.equal(byPid[5002].folder, undefined);
});

test('the reveal request of another window shows an open tab only, and needs a session id', async () => {
  const { handleRequest } = require('../../src/vscode/requests');
  const pending = require('../../src/core/pending');
  const revealed = [];
  const deps = { reveal: async (id) => revealed.push(id), open: async () => assert.fail('never opens'), trusted: () => true, folders: () => ['/w'] };
  await handleRequest({ action: 'reveal', sessionId: SID, folder: '/w' }, deps);
  await handleRequest({ action: 'reveal', sessionId: 'nope', folder: '/w' }, deps);
  assert.deepEqual(revealed, [SID]);
  const now = Date.now();
  const parsed = pending.parsePending(JSON.stringify([{ action: 'reveal', sessionId: SID, folder: path.resolve('/w'), at: now }, { action: 'reveal', folder: path.resolve('/w'), at: now }]), { now });
  assert.deepEqual(parsed.map((p) => p.action), ['reveal']);
});
