'use strict';
// How a chat of another window is recognised, over process lines recorded from Visual Studio Code 1.151.1 desktop
// (test/fixtures/vscode-1.151.1): that build has no `--type=extensionHost` process, so a chat in a window without Familiar's
// heartbeat is an unknown-home row, never "open in another window", and the guard (handoff.js) must never open it again.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sources = require('../../src/core/sources');
const model = require('../../src/core/model');
const h = require('./helpers');

test.after(h.cleanup);

const LINES = JSON.parse(fs.readFileSync(path.join(h.REPO, 'test', 'fixtures', 'vscode-1.151.1', 'process-lines.json'), 'utf8'));
const sid = (n) => `${String(n).repeat(8)}-2222-4333-8444-555555555555`;
const cwd = path.join(h.REPO, 'work', 'repo');
const asNul = (line) => line.split(' ').join('\0');

const tableOf = (rows) => ({
  async snapshot(pids) {
    const out = new Map();
    for (const p of pids.filter((x) => rows[x])) {
      out.set(p, rows[p]);
      if (rows[rows[p].ppid]) out.set(rows[p].ppid, rows[rows[p].ppid]);
    }
    return out;
  },
});

test('fixture: the recorded 1.151.1 lines are utility processes and none says --type=extensionHost', () => {
  for (const key of ['extensionHostLine', 'ptyHostLine']) {
    assert.match(LINES[key], /--type=utility --utility-sub-type=node\.mojom\.NodeService/);
    assert.doesNotMatch(LINES[key], /--type=extensionHost/);
    assert.doesNotMatch(LINES[key], /\/home\/(?!USER\b)/, 'no real home folder was recorded');
  }
});

test('isExtensionHost: false for the 1.151.1 lines (space and NUL separated), true for the older shape, false for look-alikes', () => {
  for (const key of ['extensionHostLine', 'ptyHostLine']) {
    assert.equal(model.isExtensionHost(LINES[key]), false, key);
    assert.equal(model.isExtensionHost(asNul(LINES[key])), false, `${key} as /proc/<pid>/cmdline`);
  }
  assert.equal(model.isExtensionHost(LINES.oldExtensionHostLine), true);
  assert.equal(model.isExtensionHost(asNul(LINES.oldExtensionHostLine)), true);
  for (const bad of ['', undefined, null, 'code --type=extensionHostX', 'code --type=utility --utility-sub-type=node.mojom.ExtensionHost']) {
    assert.equal(model.isExtensionHost(bad), false, String(bad));
  }
});

test('AgentsSource over the 1.151.1 lines: a chat under an unregistered NodeService host or a terminal is not "in another window"; a registered host and the old shape are', async () => {
  // Fake pids that are neither this process, its parent nor alive: a parent equal to `process.pid` would read as "this window's panel".
  const P = h.fakePid;
  const agents = [1, 2, 3, 4, 5].map((n) => ({ kind: 'interactive', pid: P(n * 100), sessionId: sid(n), cwd }));
  agents.push({ kind: 'background', id: '99ee0aa8', pid: P(600), sessionId: sid(6), cwd });
  const table = tableOf({
    [P(100)]: { ppid: P(1100), command: 'claude', startKey: 'K100' }, [P(1100)]: { ppid: P(1), command: LINES.extensionHostLine, startKey: 'H1100' },
    [P(200)]: { ppid: P(1200), command: 'claude', startKey: 'K200' }, [P(1200)]: { ppid: P(1300), command: '-zsh', startKey: 'H1200' }, [P(1300)]: { ppid: P(1), command: LINES.ptyHostLine, startKey: 'H1300' },
    [P(300)]: { ppid: P(1400), command: 'claude', startKey: 'K300' }, [P(1400)]: { ppid: P(1), command: LINES.extensionHostLine, startKey: 'H1400' },
    [P(400)]: { ppid: P(1500), command: 'claude', startKey: 'K400' }, [P(1500)]: { ppid: P(1), command: LINES.oldExtensionHostLine, startKey: 'H1500' },
    [P(500)]: { ppid: P(1100), command: 'claude', startKey: 'K500' },
    [P(600)]: { ppid: P(1100), command: 'claude --bg', startKey: 'K600' },
  });
  const registered = [{ pid: P(1400), startKey: 'H1400' }];
  const src = new sources.AgentsSource(() => 'claude', { table, configDir: h.tempDir(), runner: async () => JSON.stringify(agents), windows: () => registered });
  const rows = await src.list();
  const by = (n) => rows.find((r) => r.sessionId === sid(n));
  assert.equal(by(1).inOtherWindow, undefined, 'NodeService host with no registry entry: not recognised');
  assert.equal(by(2).inOtherWindow, undefined, 'a terminal under the pty host: not recognised');
  assert.equal(by(3).inOtherWindow, true, 'the same NodeService line, but registered with its start key');
  assert.equal(by(4).inOtherWindow, true, 'the old --type=extensionHost shape still works as the fallback');
  assert.equal(by(5).inOtherWindow, undefined, 'a second chat under the unregistered host');
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => model.runsInUnknownPlace(by(n))), [true, true, false, false, true]);
  assert.equal(model.runsInUnknownPlace(by(6)), false, 'a background job is Familiar\'s own');
});

test('runsInUnknownPlace: needs an interactive row with a session id and a live pid that is not in a panel or a recognised window', () => {
  const row = { kind: 'interactive', sessionId: sid(1), pid: 10 };
  assert.equal(model.runsInUnknownPlace(row), true);
  assert.equal(model.runsInUnknownPlace({ ...row, kind: undefined }), true, 'a row without kind is not a background job');
  for (const [name, over] of [['in a panel', { inPanel: true }], ['in another window', { inOtherWindow: true }], ['a background job', { kind: 'background' }],
    ['no process', { pid: undefined }], ['pid 0', { pid: 0 }], ['negative pid', { pid: -3 }], ['pid as text', { pid: '10' }], ['fractional pid', { pid: 1.5 }], ['no session id', { sessionId: undefined }]]) {
    assert.equal(model.runsInUnknownPlace({ ...row, ...over }), false, name);
  }
  assert.equal(model.runsInUnknownPlace(undefined), false);
  assert.equal(model.runsInUnknownPlace(null), false);
});
