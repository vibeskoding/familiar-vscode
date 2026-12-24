'use strict';
// What the host does with every row of the composer's `/` menu (owner, 2026-12-23: nothing in it may silently do nothing). The page half
// is test/page/slash-menu.test.js. Fake editor and input channel; no terminal, no CLI, no real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { setup, sid, DOCS } = require('./panel-fixture');
const menu = require('../../src/core/composer-menu');

test.after(cleanup);

/** Rows that type a command into the session, and rows whose command the panel answers with its own view (nothing is typed). */
const COMMANDS = { compact: '/compact', styles: '/output-style' };
const VIEWS = { rewind: '/rewind', fast: '/fast', mcp: '/mcp', plugins: '/plugin', hooks: '/hooks', instr: '/memory', memory: '/memory', perms: '/permissions', sandbox: '/sandbox', usage: '/usage', status: '/status' };

function makeInput(result = { status: 'sent' }) {
  const sent = [];
  const row = { jobId: 'aa000001', cwd: DOCS, state: 'done', row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1), cwd: DOCS } };
  return {
    available: true, sent, result, tracking: false,
    agentRow: async () => row, records: async () => [], commands: async () => undefined, poll: async () => undefined,
    send: async (sessionId, text) => { sent.push(text); return result; },
    reveal: async () => 'shown', rewind: async () => 'shown',
  };
}

async function open(input) {
  const t = setup({ input });
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
  return { t, panel };
}

const notes = (panel) => panel.got('composer.notice').map((m) => m.text);
const run = (panel, id) => panel.send({ v: 1, type: 'composer.command', id });

for (const [id, command] of Object.entries(COMMANDS)) {
  test(`row ${id} types ${command}`, async () => {
    const input = makeInput();
    const { t, panel } = await open(input);
    try {
      run(panel, id);
      await waitFor(() => input.sent.includes(command), command);
    } finally {
      t.cleanup();
    }
  });
}

for (const [id, command] of Object.entries(VIEWS)) {
  test(`row ${id} opens the view of ${command} and types nothing`, async () => {
    const input = makeInput();
    const { t, panel } = await open(input);
    try {
      run(panel, id);
      await waitFor(() => panel.got('command.view').length > 0, command);
      assert.equal(panel.got('command.view')[0].title, command);
      assert.deepEqual(input.sent, []);
    } finally {
      t.cleanup();
    }
  });
}

// A slow machine (CI, windows-latest): the page has its optimistic footer and Compact is pressed before the session was read.
for (const [name, listed, sent] of [['a running session types /compact', true, ['/compact']], ['an ended session says so and types nothing', false, []]]) {
  test(`Compact pressed before the session was read waits for the reading: ${name}`, async () => {
    const input = makeInput();
    const read = input.agentRow;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    input.agentRow = async () => { await gate; return listed ? read() : undefined; };
    const { t, panel } = await open(input);
    try {
      panel.send({ v: 1, type: 'composer.compact' });
      assert.deepEqual([input.sent, notes(panel)], [[], []], 'nothing is decided before the session is known');
      release();
      await waitFor(() => input.sent.length + notes(panel).length > 0, 'the command or a note');
      assert.deepEqual(input.sent, sent);
      assert.equal(notes(panel).length, listed ? 0 : 1);
    } finally {
      release();
      t.cleanup();
    }
  });
}

test('a command queued behind a turn, or not confirmed by the session, is said, never silent', async () => {
  for (const [result, text] of [[{ status: 'queued' }, /^\/output-style is queued until this turn ends/], [{ status: 'failed' }, /^\/output-style was not confirmed by the session/], [{ status: 'noLive' }, /./]]) {
    const { t, panel } = await open(makeInput(result));
    try {
      run(panel, 'styles');
      await waitFor(() => notes(panel).length > 0, `a note for ${result.status}`);
      assert.match(notes(panel)[0], text);
    } finally {
      t.cleanup();
    }
  }
});

test('a terminal step names the command whose screen it shows', async () => {
  const { t, panel } = await open(makeInput());
  try {
    t.panels.composer.onStep(sid(1), 'shown', '/mcp');
    await waitFor(() => notes(panel).length > 0, 'the note');
    assert.equal(notes(panel)[0], '/mcp opened a screen that only the terminal shows. Close it here, or press Esc there');
  } finally {
    t.cleanup();
  }
});

test('export asks how, clear asks first, help opens a page, terminal and settings open', async () => {
  const input = makeInput();
  const { t, panel } = await open(input);
  try {
    run(panel, 'export');
    await waitFor(() => t.fake.state.quickPicks.length === 1, 'the export question');
    run(panel, 'clear');
    await waitFor(() => t.fake.state.messages.length > 0, 'the clear question');
    run(panel, 'help');
    await waitFor(() => t.fake.state.opened.length === 1, 'the help page');
    run(panel, 'extSettings');
    await waitFor(() => t.fake.state.executed.some((c) => c[0] === 'workbench.action.openSettings'), 'the settings');
    assert.deepEqual(input.sent, [], 'nothing was typed: clear waits for its answer');
  } finally {
    t.cleanup();
  }
});

test('Report a problem opens the Report Issue dialog in the chat it was chosen in; with reporting off, the plain issue page', async () => {
  const { t, panel } = await open(makeInput());
  const { Reporter } = require('../../src/vscode/report'); // needs the fake editor setup() installed
  const reporter = new Reporter({ context: t.context, probe: {}, panels: t.panels });
  t.panels.reporter = reporter;
  try {
    const other = await t.open(2);
    run(panel, 'report');
    await waitFor(() => panel.got('report.show').length === 1, 'the dialog');
    assert.equal(panel.got('report.show')[0].feature, 'other');
    assert.equal(other.got('report.show').length, 0);
    assert.deepEqual(t.fake.state.opened, []);
    t.fake.state.userSettings['familiar.reportIssue.enabled'] = false;
    reporter.apply();
    run(panel, 'report');
    await waitFor(() => t.fake.state.opened.length === 1, 'the issue page');
    assert.deepEqual(t.fake.state.opened, ['https://github.com/vibeskoding/familiar-vscode/issues/new']);
    assert.equal(panel.got('report.show').length, 1);
  } finally {
    reporter.dispose();
    t.cleanup();
  }
});

test('the fallback switch says its new state', async () => {
  const { t, panel } = await open(makeInput());
  try {
    run(panel, 'fallback');
    await waitFor(() => notes(panel).length > 0, 'the note');
    assert.equal(notes(panel)[0], 'Switching models on flagged messages is off');
  } finally {
    t.cleanup();
  }
});

test('every row of the table is covered here or acts in the page', () => {
  const page = ['attach', 'mention', 'shell', 'bookmarks', 'model', 'effort', 'slash', 'focus', 'signin'];
  const host = ['export', 'clear', 'agents', 'digest', 'btw', 'workflows', 'fallback', 'terminal', 'extSettings', 'help', 'report'];
  assert.deepEqual(Object.values(menu.ROWS).flat().map((r) => r.id).sort(), [...page, ...host, ...new Set([...Object.keys(COMMANDS), ...Object.keys(VIEWS)])].sort());
});
