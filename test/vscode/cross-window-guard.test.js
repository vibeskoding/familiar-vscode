'use strict';
// A chat that runs as an interactive process Familiar cannot place (a terminal `claude`, or a window without Familiar's
// heartbeat) is never opened a second time: that would start a second process on one conversation and fork it. The first
// tests are the spike: what each entry point does for such a row, and what it does for the rows Familiar does know.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { handoffs, SESSION_ID } = require('./handoff-fixture');
const { DEAD_PID } = require('./folders-fixture');

const LINES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'vscode-1.151.1', 'process-lines.json'), 'utf8'));
const NOTICE = /^"Chat" already runs \(pid \d+\) in a terminal or in a window Familiar cannot identify, so it is not opened a second time: two processes on one conversation would fork it\. Focus the window or terminal that runs it, or stop it there first and then open it again\.$/;
const ATTACH = 'Attach to Terminal';

/** A Handoff whose listing and data are `rows`, with every outward action recorded in `calls`. */
function setup(rows, { elsewhere = false, deps = {} } = {}) {
  const t = handoffs();
  t.fake.state.folders.push(t.session.cwd);
  t.fake.state.claudeInstalled = true;
  const calls = { window: [], terminal: [], claude: [], jobs: [], stopped: [] };
  const cwd = elsewhere ? path.join(path.dirname(t.session.cwd), 'another-folder') : t.session.cwd;
  const all = typeof rows === 'function' ? rows({ cwd, t }) : rows;
  const handoff = t.make({
    deps: {
      verifyTimeoutMs: 30,
      agents: { list: async () => all },
      data: { sessions: all },
      inFolderWindow: async (...args) => { calls.window.push(args); },
      terminals: { open: (...args) => { calls.terminal.push(args); } },
      runClaude: async (args) => { calls.claude.push(args); return 'claude attach ab12cd34\n'; },
      runJob: async (...args) => { calls.jobs.push(args); return ''; },
      stopJob: async (row) => { calls.stopped.push(row.id); return true; },
      ...deps,
    },
  });
  return { ...t, handoff, calls, rows: all, cwd };
}

/** The live interactive row of the conversation; `process.pid` is a process that surely runs. */
const live = (cwd, over = {}) => ({ kind: 'interactive', sessionId: SESSION_ID, cwd, name: 'Chat', pid: process.pid, ...over });

function assertRefused(t, { messages = 1 } = {}) {
  assert.deepEqual(t.fake.state.opened, [], 'no chat panel URI');
  assert.deepEqual(t.calls, { window: [], terminal: [], claude: [], jobs: [], stopped: [] }, 'no terminal, no claude call, no job call, no window request');
  assert.equal(t.fake.state.messages.length, messages);
  const notice = t.fake.state.messages.at(-1);
  assert.match(notice.message, NOTICE);
  assert.equal(notice.level, 'info');
  assert.equal(notice.modal, false);
  assert.deepEqual(notice.items, [], 'a notice, no buttons');
}

// ---------- the spike: every entry point, for a live interactive row of unknown home ----------

for (const [entry, call] of [
  ['Open (click)', (h, s) => h.open(s)],
  ['Open from a request of another window or a notice (openWithoutStopping)', (h, s) => h.openWithoutStopping(s)],
  ['Retry in Chat Panel', (h, s) => h.openInChatPanel(s)],
  ['Attach', (h, s) => h.openInTerminal(s)],
]) {
  test(`${entry} on a live interactive row of unknown home opens nothing and names the options`, async () => {
    const t = setup(({ cwd }) => [live(cwd)]);
    try {
      await call(t.handoff, t.rows[0]);
      assertRefused(t);
    } finally {
      t.cleanup();
    }
  });
}

test('Attach to Terminal in the question for another folder\'s session is refused the same way', async () => {
  const t = setup(({ cwd }) => [live(cwd)], { elsewhere: true });
  try {
    t.fake.state.answers.push(ATTACH);
    await t.handoff.open(t.rows[0]);
    assert.equal(t.fake.state.messages[0].items.includes(ATTACH), false, 'the guard comes before the question: the process already runs');
    assertRefused(t);
  } finally {
    t.cleanup();
  }
});

test('the question for another folder, answered with Attach after the chat started elsewhere meanwhile, is refused at the click', async () => {
  const rows = [];
  const t = setup(rows, { elsewhere: true });
  try {
    const saved = { sessionId: SESSION_ID, cwd: t.cwd, name: 'Chat' };
    rows.push(saved);
    t.fake.state.answers.push(ATTACH);
    const asked = t.handoff.offerOtherFolder(saved);
    rows.splice(0, rows.length, live(t.cwd));
    await asked;
    assert.deepEqual(t.calls.terminal, []);
    assert.deepEqual(t.calls.claude, []);
    assert.match(t.fake.state.messages.at(-1).message, NOTICE);
  } finally {
    t.cleanup();
  }
});

test('hand-off: a background row whose conversation also runs as a live interactive row of unknown home is not stopped or opened', async () => {
  const t = setup(({ cwd }) => [live(cwd)]);
  try {
    const job = { kind: 'background', id: 'ab12cd34', sessionId: SESSION_ID, cwd: t.cwd, name: 'Chat', pid: process.pid, state: 'working', status: 'idle' };
    await t.handoff.handToPanel(job);
    assert.deepEqual(t.fake.state.opened, []);
    assert.deepEqual(t.calls, { window: [], terminal: [], claude: [], jobs: [], stopped: [] });
  } finally {
    t.cleanup();
  }
});

test('Move already refuses a live terminal row (blockReason), unchanged by the guard', () => {
  const t = setup([]);
  try {
    const { blockReason } = require('../../src/vscode/moving');
    assert.match(blockReason([live(t.cwd)], 'Chat'), /^"Chat" is running in a terminal \(pid \d+\)\. Close it first, then move it\.$/);
  } finally {
    t.cleanup();
  }
});

// ---------- rows Familiar knows keep their behaviour; a process that is gone does not block ----------

test('control: the same row whose process is gone opens in the chat panel, with no notice', async () => {
  const t = setup(({ cwd }) => [live(cwd, { pid: DEAD_PID })]);
  try {
    await t.handoff.open(t.rows[0]);
    assert.equal(t.fake.state.opened.length, 1, 'the chat panel URI');
    assert.equal(t.fake.state.messages.some((m) => NOTICE.test(m.message)), false);
  } finally {
    t.cleanup();
  }
});

test('control: a saved row (no process) opens in the chat panel', async () => {
  const t = setup(({ cwd }) => [{ sessionId: SESSION_ID, cwd, name: 'Chat' }]);
  try {
    await t.handoff.open(t.rows[0]);
    assert.equal(t.fake.state.opened.length, 1);
    assert.equal(t.fake.state.messages.some((m) => NOTICE.test(m.message)), false);
  } finally {
    t.cleanup();
  }
});

test('control: a chat open in another window that Familiar recognises is focused there, with no notice and no second process', async () => {
  const t = setup(({ cwd }) => [live(cwd, { inOtherWindow: true })]);
  try {
    await t.handoff.open(t.rows[0]);
    assert.deepEqual(t.calls.window, [[t.cwd, { action: 'focus', name: 'Chat', sessionId: SESSION_ID }]]);
    assert.deepEqual(t.fake.state.opened, []);
    assert.deepEqual(t.fake.state.messages, []);
  } finally {
    t.cleanup();
  }
});

test('control: a chat open in this window\'s panel is only focused', async () => {
  const t = setup(({ cwd }) => [live(cwd, { inPanel: true })]);
  try {
    await t.handoff.open(t.rows[0]);
    assert.deepEqual(t.fake.state.opened, []);
    assert.deepEqual(t.fake.state.messages, []);
  } finally {
    t.cleanup();
  }
});

test('control: a background job is not an unknown-home row, so the guard leaves it to the hand-off', () => {
  const t = setup([]);
  try {
    assert.equal(t.handoff.refuseUnidentified({ kind: 'background', id: 'ab12cd34', sessionId: SESSION_ID, cwd: t.cwd, pid: process.pid }), false);
    assert.deepEqual(t.fake.state.messages, []);
  } finally {
    t.cleanup();
  }
});

test('the row is read as the latest listing shows it: a clicked row that has since lost its process opens, a saved one that since started elsewhere does not', async () => {
  const stale = setup(({ cwd }) => [{ sessionId: SESSION_ID, cwd, name: 'Chat' }]);
  try {
    await stale.handoff.open(live(stale.cwd));
    assert.equal(stale.fake.state.opened.length, 1, 'the listing no longer shows a process');
  } finally {
    stale.cleanup();
  }
  const fresh = setup(({ cwd }) => [live(cwd)]);
  try {
    await fresh.handoff.open({ sessionId: SESSION_ID, cwd: fresh.cwd, name: 'Chat' });
    assertRefused(fresh);
  } finally {
    fresh.cleanup();
  }
});

test('a title or folder with a Markdown link or control characters cannot form a link in the notice', async () => {
  const t = setup(({ cwd }) => [live(cwd, { name: '[x](command:evil) \u202e' })]);
  try {
    await t.handoff.open(t.rows[0]);
    assert.doesNotMatch(t.fake.state.messages[0].message, /\]\(|\u202e/);
  } finally {
    t.cleanup();
  }
});

// ---------- recorded shapes: Visual Studio Code 1.151.1 process lines through the real AgentsSource ----------

/** The rows `claude agents` would give for a chat of this process, whose parent chain is `chain` ({ command, startKey } from the parent up). */
async function listedUnder(t, chain, { registered = [] } = {}) {
  const table = {};
  table[process.pid] = { ppid: 9001, command: 'claude', startKey: 'K-CHAT' };
  chain.forEach((p, i) => { table[9001 + i] = { ppid: i + 1 < chain.length ? 9002 + i : 1, command: p.command, startKey: p.startKey }; });
  const fakeTable = { async snapshot(pids) {
    const out = new Map();
    for (const pid of pids.filter((x) => table[x])) {
      out.set(pid, table[pid]);
      if (table[table[pid].ppid]) out.set(table[pid].ppid, table[table[pid].ppid]);
    }
    return out;
  } };
  const src = new t.core.sources.AgentsSource(() => 'claude', {
    table: fakeTable, configDir: process.env.CLAUDE_CONFIG_DIR, windows: () => registered,
    runner: async () => JSON.stringify([{ kind: 'interactive', pid: process.pid, sessionId: SESSION_ID, cwd: t.cwd, name: 'Chat' }]),
  });
  return src.list();
}

const SHAPES = [
  ['a chat under the 1.151.1 extension host of a window without Familiar (NodeService, no registry entry)', [{ command: LINES.extensionHostLine, startKey: 'H1' }]],
  ['a chat in a terminal: bash under the 1.151.1 pty host (NodeService)', [{ command: '-bash', startKey: 'H2' }, { command: LINES.ptyHostLine, startKey: 'H3' }]],
  ['a chat in a terminal whose direct parent is a wrapper process', [{ command: 'node wrapper.js', startKey: 'H4' }, { command: LINES.extensionHostLine, startKey: 'H5' }]],
  ['a chat whose parent is the 1.151.1 NodeService line of a window whose heartbeat has another start key (a reused pid)', [{ command: LINES.extensionHostLine, startKey: 'H-NEW' }], [{ pid: 9001, startKey: 'H-OLD' }]],
];

for (const [name, chain, registered] of SHAPES) {
  test(`recorded shape, ${name}: Open, Retry in Chat Panel and Attach never reach the chat panel or a terminal`, async () => {
    const t = setup([]);
    try {
      const [row] = await listedUnder(t, chain, { registered });
      assert.equal(row.inOtherWindow, undefined);
      assert.equal(row.inPanel, undefined);
      assert.equal(t.core.model.runsInUnknownPlace(row), true);
      t.handoff.deps.agents = { list: async () => [row] };
      t.handoff.deps.data = { sessions: [row] };
      for (const call of [(s) => t.handoff.open(s), (s) => t.handoff.openInChatPanel(s), (s) => t.handoff.openInTerminal(s)]) await call(row);
      assert.deepEqual(t.fake.state.opened, []);
      assert.deepEqual(t.calls.terminal, []);
      assert.deepEqual(t.calls.claude, []);
      assert.equal(t.fake.state.messages.length, 3);
      for (const m of t.fake.state.messages) assert.match(m.message, NOTICE);
    } finally {
      t.cleanup();
    }
  });
}

test('recorded shape, the older --type=extensionHost line is still recognised, so Open focuses that window instead of the guard speaking', async () => {
  const t = setup([]);
  try {
    const [row] = await listedUnder(t, [{ command: LINES.oldExtensionHostLine, startKey: 'H6' }]);
    assert.equal(row.inOtherWindow, true);
    t.handoff.deps.data = { sessions: [row] };
    await t.handoff.open(row);
    assert.equal(t.calls.window.length, 1);
    assert.deepEqual(t.fake.state.opened, []);
    assert.deepEqual(t.fake.state.messages, []);
  } finally {
    t.cleanup();
  }
});

test('recorded shape, a registered window is recognised even though its process line is the plain 1.151.1 NodeService line', async () => {
  const t = setup([]);
  try {
    const [row] = await listedUnder(t, [{ command: LINES.extensionHostLine, startKey: 'H7' }], { registered: [{ pid: 9001, startKey: 'H7' }] });
    assert.equal(row.inOtherWindow, true);
    t.handoff.deps.data = { sessions: [row] };
    await t.handoff.open(row);
    assert.equal(t.calls.window.length, 1);
    assert.deepEqual(t.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});
