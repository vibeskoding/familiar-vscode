'use strict';
// A session the Claude Code panel holds: opening it only reads it, Continue here closes this window's tab and continues it once, and
// a tab title alone never makes a session held or a tab ours to close. Fake editor and scratch folders only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { handoffs, SESSION_ID } = require('./handoff-fixture');
const { FakeTabInputWebview } = require('./fake-vscode');
const { DEAD_PID } = require('./folders-fixture');

const panelTab = (label) => ({ label, input: new FakeTabInputWebview('mainThreadWebview-claudeVSCodePanel') });

/** `rows` and tab `labels` of this window; closing a tab ends the chat row of its title, `--bg` lists the job. */
function world({ rows = [], labels = [], settings = {}, deps = {} } = {}) {
  const h = handoffs();
  Object.assign(h.fake.state.userSettings, { 'familiar.officialPanel.enabled': false, ...settings });
  const group = { viewColumn: 1, tabs: labels.map(panelTab) };
  h.fake.state.tabGroups.push(group);
  h.fake.vscode.window.tabGroups.close = async (tab) => {
    h.fake.state.closedTabs.push(tab.label);
    group.tabs.splice(group.tabs.indexOf(tab), 1);
    h.rows.splice(0, h.rows.length, ...h.rows.filter((r) => !(r.inPanel && r.name === tab.label)));
    return true;
  };
  h.rows.push(...rows.map((r) => ({ ...chat(), cwd: h.session.cwd, ...r })));
  const opened = [];
  const handoff = h.make({
    runClaude: async (args) => {
      h.started.push(args);
      h.rows.push({ kind: 'background', id: 'aa000001', sessionId: SESSION_ID, pid: process.pid, cwd: h.session.cwd, state: 'done' });
      return '';
    },
    deps: { openInFamiliarPanel: async (s) => { opened.push(s); }, ...deps },
  });
  const { ClaudeHold } = require('../../src/vscode/claude-hold');
  const hold = new ClaudeHold({ handoff, agents: handoff.deps.agents, life: handoff.deps.life, jobWaitMs: 500 });
  const session = { sessionId: SESSION_ID, cwd: h.session.cwd, name: 'Chat' };
  return { ...h, handoff, hold, session, opened, group };
}

const chat = (over = {}) => ({ kind: 'interactive', sessionId: SESSION_ID, pid: DEAD_PID, name: 'Chat', status: 'idle', inPanel: true, ...over });
const elsewhere = { inPanel: false, inOtherWindow: true };
const untouched = (w) => {
  assert.deepEqual(w.started, [], 'no process is started or attached');
  assert.deepEqual(w.fake.state.closedTabs, []);
  assert.deepEqual(w.fake.state.opened, []);
};

for (const [name, mark] of [['this window', {}], ['another window', elsewhere]]) {
  for (const official of [false, true]) {
    test(`opening a session held by the Claude Code panel of ${name} (hand-off ${official ? 'on' : 'off'}) opens the Familiar panel and nothing else`, async () => {
      const w = world({ rows: [chat(mark)], labels: ['Chat'], settings: { 'familiar.officialPanel.enabled': official } });
      try {
        await w.handoff.open({ ...w.session, kind: 'interactive', ...chat(mark) });
        assert.equal(w.opened.length, 1);
        assert.deepEqual(w.fake.state.messages, [], 'no toast');
        untouched(w);
      } finally {
        w.cleanup();
      }
    });
  }
}

test('inspect: this window with its one tab is closable; another window has none', async () => {
  const here = world({ rows: [chat()], labels: ['Chat'] });
  try {
    const found = await here.hold.inspect(SESSION_ID);
    assert.deepEqual([found.where, found.tab.label], ['here', 'Chat']);
  } finally {
    here.cleanup();
  }
  const other = world({ rows: [chat(elsewhere)], labels: ['Chat'] });
  try {
    const found = await other.hold.inspect(SESSION_ID);
    assert.deepEqual([found.where, found.tab], ['other', undefined]);
  } finally {
    other.cleanup();
  }
});

for (const [name, options] of [
  ['a tab of that title while another chat of this window carries it', { rows: [chat(), chat({ sessionId: 'other', pid: 2 })], labels: ['Chat'] }],
  ['two tabs of that title', { rows: [chat()], labels: ['Chat', 'Chat'] }],
  ['no tab of that title', { rows: [chat()], labels: ['Chat 2'] }],
  ['a chat with no name', { rows: [chat({ name: undefined })], labels: ['Chat'] }],
]) {
  test(`inspect: ${name} gives no tab to close, and Continue here starts nothing`, async () => {
    const w = world(options);
    try {
      assert.equal((await w.hold.inspect(SESSION_ID)).tab, undefined);
      assert.deepEqual(await w.hold.continueHere(w.session), { ok: false, reason: 'noTab' });
      untouched(w);
    } finally {
      w.cleanup();
    }
  });
}

for (const [name, options] of [
  ['its tab was closed and its process ended', { rows: [] }],
  ['only a same-title tab is open', { rows: [chat({ sessionId: 'other' })], labels: ['Chat'] }],
  ['it runs in a terminal', { rows: [chat({ inPanel: false })], labels: ['Chat'] }],
  ['a panel row without a process', { rows: [chat({ pid: undefined })], labels: ['Chat'] }],
]) {
  test(`inspect: a session is not held when ${name}`, async () => {
    const w = world(options);
    try {
      assert.equal(await w.hold.inspect(SESSION_ID), null);
    } finally {
      w.cleanup();
    }
  });
}

test('Continue here (idle): the tab is closed without a question and one background job resumes the conversation, with the switch off', async () => {
  const w = world({ rows: [chat()], labels: ['Chat'] });
  try {
    assert.deepEqual(await w.hold.continueHere(w.session), { ok: true });
    assert.deepEqual(w.fake.state.closedTabs, ['Chat']);
    assert.equal(w.started.length, 1);
    assert.ok(w.started[0].includes('--bg') && w.started[0].includes(SESSION_ID));
    assert.equal(w.started[0].includes('--'), false, 'no prompt');
    assert.deepEqual(w.fake.state.messages, []);
  } finally {
    w.cleanup();
  }
});

test('Continue here (busy): declined leaves the tab and starts nothing; accepted closes it, with no prompt even when a turn was running', async () => {
  const w = world({ rows: [chat({ status: 'busy' })], labels: ['Chat'] });
  try {
    assert.deepEqual(await w.hold.continueHere(w.session), { ok: false, reason: 'cancelled' });
    assert.equal(w.fake.state.messages.length, 1);
    untouched(w);
    w.fake.state.answers.push('Continue here');
    assert.deepEqual(await w.hold.continueHere(w.session), { ok: true });
    assert.equal(w.started.length, 1);
    assert.equal(w.started[0].includes('--'), false);
  } finally {
    w.cleanup();
  }
});

test('Continue here: another window is refused; a session already let go is continued, and one with a job is left alone', async () => {
  const other = world({ rows: [chat(elsewhere)], labels: ['Chat'] });
  try {
    assert.deepEqual(await other.hold.continueHere(other.session), { ok: false, reason: 'other' });
    untouched(other);
  } finally {
    other.cleanup();
  }
  const free = world();
  try {
    assert.deepEqual(await free.hold.continueHere(free.session), { ok: true });
    assert.equal(free.started.length, 1);
    assert.deepEqual(await free.hold.continueHere(free.session), { ok: true });
    assert.equal(free.started.length, 1, 'never a second job');
  } finally {
    free.cleanup();
  }
});

// The stdout of CLI 2.1.348 when it starts a copy (checked 2026-12-23): the `note:` line that says so goes to stderr, which is not read, so the
// copy is known by the job the output names: the listing has it under another session id.
const BACKGROUNDED = 'backgrounded · cccfa59c (idle — send a prompt to start)\n  claude attach cccfa59c    open in this terminal\n';
for (const [name, output, copy, expected] of [
  ['names a job that holds another session id and records no source', BACKGROUNDED, true, 'forkedKept'],
  ['names a job the listing does not show', BACKGROUNDED, false, 'failed'],
  ['printed nothing and lists no job', '', false, 'failed'],
]) {
  test(`Continue here of a session nobody runs, when the CLI ${name}: ${expected}`, async () => {
    const w = world();
    try {
      w.handoff.deps.runClaude = async (args) => {
        w.started.push(args);
        if (copy) w.rows.push({ kind: 'background', id: 'cccfa59c', sessionId: 'cccfa59c-0000-4000-8000-000000000000', pid: process.pid, state: 'blocked' });
        return output;
      };
      assert.deepEqual(await w.hold.continueHere(w.session), { ok: false, reason: expected });
      assert.deepEqual(w.started.map((args) => args.slice(0, 3)), [['--resume', SESSION_ID, '--bg']]);
    } finally {
      w.cleanup();
    }
  });
}

test('Continue here of a session nobody runs, with a same-name chat tab no process owns: said at once, nothing started', async () => {
  const w = world({ labels: ['Chat'] });
  try {
    assert.deepEqual(await w.hold.continueHere(w.session), { ok: false, reason: 'tab' });
    untouched(w);
  } finally {
    w.cleanup();
  }
});

for (const status of ['waiting', undefined]) {
  test(`Continue here asks first when the turn state is ${status || 'unknown'}`, async () => {
    const w = world({ rows: [chat({ status })], labels: ['Chat'] });
    try {
      assert.deepEqual(await w.hold.continueHere(w.session), { ok: false, reason: 'cancelled' });
      untouched(w);
    } finally {
      w.cleanup();
    }
  });
}

// Real CLI 2.1.348 and 2.1.357 (spike, 2026-12-24): a session that has a job record keeps its saved options, so `--resume <id> --bg` with any
// flag starts an empty copy under a new id, and with no flag continues the session itself.
const RECORD_ID = SESSION_ID.slice(0, 8);
const COPY_ID = 'cccfa59c';
const COPY_SESSION = 'cccfa59c-0000-4000-8000-000000000000';
const NO_FLAGS = ['--resume', SESSION_ID, '--bg'];
const stoppedJob = (w) => ({ kind: 'background', id: RECORD_ID, sessionId: SESSION_ID, cwd: w.session.cwd, state: 'done', name: 'Chat' });

function record(id, job) {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'jobs', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(job));
}

function writeTranscript(sessionId) {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'any-folder');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), '{}\n');
}

/**
 * A CLI that makes a copy: its job record as 2.1.357 writes it (`mark` changes it), its row in the listing unless `listed` is false, and
 * the original running meanwhile when `originalRuns`. Returns the `claude <verb> <id>` calls.
 */
function copying(w, { mark = {}, listed = true, originalRuns = false, rm } = {}) {
  const calls = [];
  w.handoff.deps.runJob = async (verb, id) => {
    calls.push([verb, id]);
    if (rm) await rm();
    w.rows.splice(0, w.rows.length, ...w.rows.filter((r) => r.id !== id));
    return '';
  };
  w.handoff.deps.runClaude = async (args) => {
    w.started.push(args);
    record(COPY_ID, { sessionId: COPY_SESSION, copiedFromSessionId: SESSION_ID, createdAt: new Date().toISOString(), cwd: w.session.cwd, ...mark });
    if (listed) w.rows.push({ kind: 'background', id: COPY_ID, sessionId: COPY_SESSION, pid: process.pid, cwd: w.session.cwd, state: 'blocked', noTranscript: true });
    if (originalRuns) w.rows.push({ ...stoppedJob(w), pid: process.pid });
    return BACKGROUNDED;
  };
  return calls;
}

for (const [name, prepare] of [
  ['listed as a stopped job', (w) => w.rows.push(stoppedJob(w))],
  ['on disk only, not listed', () => record(RECORD_ID, { sessionId: SESSION_ID, state: 'done' })],
  ['listed under another job id', (w) => w.rows.push({ ...stoppedJob(w), id: 'bbbbbbbb' })],
]) {
  test(`a session with a job record (${name}) is continued with no flag at all, so under its own id`, async () => {
    const w = world();
    try {
      prepare(w);
      assert.deepEqual(await w.hold.continueHere(w.session), { ok: true });
      assert.deepEqual(w.started, [NO_FLAGS]);
    } finally {
      w.cleanup();
    }
  });
}

test('a session with no job record keeps its name: there are no saved options to keep', async () => {
  const w = world();
  try {
    assert.deepEqual(await w.hold.continueHere(w.session), { ok: true });
    assert.deepEqual(w.started, [[...NO_FLAGS, '--name=Chat']]);
  } finally {
    w.cleanup();
  }
});

for (const [name, options] of [['listed', {}], ['not listed yet', { listed: false }]]) {
  test(`an empty copy the launch made (${name}) is removed, and a second Send starts no other one`, async () => {
    const w = world();
    try {
      const calls = copying(w, options);
      assert.deepEqual(await w.hold.continueHere(w.session), { ok: false, reason: 'forked' });
      assert.deepEqual(calls, [['rm', COPY_ID]]);
      assert.deepEqual(await w.hold.continueHere(w.session), { ok: false, reason: 'forked' });
      assert.equal(w.started.length, 1, 'no second launch');
      assert.equal(calls.length, 1);
    } finally {
      w.cleanup();
    }
  });
}

for (const [name, options, before] of [
  ['records no source', { mark: { copiedFromSessionId: undefined } }],
  ['was copied from another session', { mark: { copiedFromSessionId: COPY_SESSION } }],
  ['is older than the launch', { mark: { createdAt: '2026-01-01T00:00:00.000Z' } }],
  ['has no creation time', { mark: { createdAt: undefined } }],
  ['has a worktree of its own', { mark: { worktreePath: '/somewhere' } }],
  ['has a transcript', {}, () => writeTranscript(COPY_SESSION)],
  ['was listed before the launch', {}, (w) => w.rows.push({ kind: 'background', id: COPY_ID, sessionId: COPY_SESSION, state: 'done' })],
]) {
  test(`a copy that ${name} is never removed, and a second Send starts no other one`, async () => {
    const w = world();
    try {
      if (before) before(w);
      const calls = copying(w, options);
      assert.deepEqual(await w.hold.continueHere(w.session), { ok: false, reason: 'forkedKept' });
      assert.deepEqual(await w.hold.continueHere(w.session), { ok: false, reason: 'forkedKept' });
      assert.equal(w.started.length, 1);
      assert.deepEqual(calls, []);
    } finally {
      w.cleanup();
    }
  });
}

test('a copy that claude rm refuses is reported as still there', async () => {
  const w = world();
  try {
    const calls = copying(w, { rm: async () => { throw new Error('refused'); } });
    assert.deepEqual(await w.hold.continueHere(w.session), { ok: false, reason: 'forkedKept' });
    assert.deepEqual(calls, [['rm', COPY_ID]]);
  } finally {
    w.cleanup();
  }
});

test('when the original is running after all, the copy is removed and the message goes to the original', async () => {
  const w = world();
  try {
    const calls = copying(w, { originalRuns: true });
    assert.deepEqual(await w.hold.continueHere(w.session), { ok: true });
    assert.deepEqual(calls, [['rm', COPY_ID]]);
  } finally {
    w.cleanup();
  }
});

test('a copy made when a chat tab closed is removed and said in one sentence', async () => {
  const w = world({ settings: { 'familiar.officialPanel.enabled': true } });
  try {
    const calls = copying(w);
    await w.handoff.toBackground(w.session, 'Chat', false);
    assert.deepEqual(calls, [['rm', COPY_ID]]);
    assert.equal(w.fake.state.messages.length, 1);
    assert.match(JSON.stringify(w.fake.state.messages[0]), /started an empty copy of .*Familiar removed the copy/);
  } finally {
    w.cleanup();
  }
});

test('Open in Terminal: a copy is removed and not attached', async () => {
  const opened = [];
  const w = world({ deps: { terminals: { open: (...args) => opened.push(args) } } });
  try {
    const calls = copying(w);
    await w.handoff.openInTerminal({ ...w.session, pid: undefined, kind: 'project' });
    assert.deepEqual(calls, [['rm', COPY_ID]]);
    assert.deepEqual(opened, []);
  } finally {
    w.cleanup();
  }
});

test('Open in Terminal: a session whose job runs is attached, never resumed next to it', async () => {
  const opened = [];
  const w = world({ deps: { terminals: { open: (...args) => opened.push(args) } } });
  try {
    w.rows.push({ ...stoppedJob(w), pid: process.pid });
    await w.handoff.openInTerminal({ ...w.session, pid: undefined, kind: 'project' });
    assert.deepEqual(w.started, []);
    assert.deepEqual(opened.map((o) => o[2]), [['attach', RECORD_ID]]);
  } finally {
    w.cleanup();
  }
});
