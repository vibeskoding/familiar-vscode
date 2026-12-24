'use strict';
// What opening and showing a chat tab may wait for: never the first read of every agent file, and not a second read of a session whose
// files were read before. The panel container on a fake editor with fake session files under .cache (never the real ~/.claude).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { createFake, installFake } = require('./fake-vscode');

test.after(cleanup);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('slow agent counts do not hold the footer: the last counts come at once and the new ones are told when read', async () => {
  const hook = installFake(createFake());
  const { PanelStatus } = require('../../src/vscode/panel-status');
  let finish;
  const rows = new Promise((resolve) => { finish = resolve; });
  const told = [];
  const status = new PanelStatus({ panels: { post() {} }, git: {}, agentRows: () => rows, onCounts: (entry) => told.push(entry), readWaitMs: 20 });
  const entry = { state: {}, disposed: false };
  try {
    const first = await Promise.race([status.read(entry), delay(500).then(() => 'held')]);
    assert.deepEqual(first, { agents: 0, tasks: 0 });
    // A second reader meanwhile does not ask for a second telling.
    await status.read(entry);
    finish([{ kind: 'agent', state: 'running' }, { kind: 'command', state: 'done' }]);
    await waitFor(() => told.length > 0, 'the late counts');
    await delay(30);
    assert.equal(told.length, 1);
    assert.deepEqual(await status.read(entry), { agents: 1, tasks: 0 });
  } finally {
    hook.uninstall();
  }
});

test('a tab that is closed and opened again reads its agents with the readers of before', async () => {
  const t = setup();
  try {
    const project = path.join(t.configDir, 'projects', '-work-docs');
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, `${sid(1)}.jsonl`), `${JSON.stringify({ type: 'user', uuid: '00000000-0000-4000-9000-000000000001', parentUuid: null, timestamp: '2026-12-22T06:00:00.000Z', message: { role: 'user', content: 'start' } })}\n`);
    const pane = t.panels.agentsPanes;
    const openOne = async () => {
      const panel = await t.open(1);
      await waitFor(() => panel.got('transcript.init').some((m) => m.status === 'ready'), 'the transcript');
      const entry = t.panels.entries.get(sid(1));
      await pane.refresh(entry);
      return { panel, entry };
    };
    const first = await openOne();
    const ledger = first.entry.agents.ledger;
    assert.ok(ledger);
    first.panel.dispose();
    await waitFor(() => !t.panels.entries.get(sid(1)), 'the tab is gone');
    const second = await openOne();
    assert.equal(second.entry.agents.ledger, ledger, 'the same readers: only what was written since is read');
  } finally {
    t.cleanup();
  }
});

test('a tab that is shown again gets its footer before anything is read', async () => {
  const hang = { on: false };
  const input = {
    available: true, tracking: false,
    agentRow: () => (hang.on ? new Promise(() => {}) : Promise.resolve(undefined)),
    records: async () => [],
    commands: async () => undefined,
    addDir: async () => ({ status: 'sent' }),
    poll: async () => {},
  };
  const t = setup({ input });
  try {
    const panel = await t.open(1);
    const entry = t.panels.entries.get(sid(1));
    await waitFor(() => entry.composer && entry.composer.facts, 'the footer facts');
    panel.hide();
    hang.on = true;
    const before = panel.got('composer.session').length;
    panel.show();
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('composer.session').length > before, 'the footer of the shown tab');
  } finally {
    t.cleanup();
  }
});
