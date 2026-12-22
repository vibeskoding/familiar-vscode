'use strict';
// The tab's need mark from the CLI's session files (src/vscode/panel-need-watch.js), over a fake configuration folder under .cache/.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { NeedWatch } = require('../../src/vscode/panel-need-watch');
const { Lifecycle } = require('../../src/vscode/lifecycle');

const ID = '00000000-0000-4000-8000-000000000001';
const SCRATCH = path.join(__dirname, '..', '..', '.cache');
const WITHIN_MS = 1000;

async function until(predicate, label) {
  const end = Date.now() + WITHIN_MS;
  while (!predicate()) {
    assert.ok(Date.now() < end, `${label}: not within ${WITHIN_MS} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test('a tab is marked and unmarked within a second of the session file, and a listing is asked for when a need ends', async () => {
  fs.mkdirSync(SCRATCH, { recursive: true });
  const configDir = fs.mkdtempSync(path.join(SCRATCH, 'need-watch-'));
  fs.mkdirSync(path.join(configDir, 'sessions'));
  const file = path.join(configDir, 'sessions', `${process.pid}.json`);
  const write = (status, waitingFor) => fs.writeFileSync(file, JSON.stringify({ pid: process.pid, sessionId: ID, status, waitingFor }));
  const life = new Lifecycle();
  const entry = { state: { sessionId: ID } };
  const marks = [];
  let refreshed = 0;
  const watch = new NeedWatch({ configDir, life, entries: () => [entry, { state: {} }], mark: (e, on) => marks.push(on), refresh: () => { refreshed += 1; } });
  try {
    write('busy');
    watch.start();
    await until(() => entry.fileNeeds === false, 'first look');
    assert.deepEqual(marks, [], 'a session that does not wait leaves the listing\'s mark alone');
    write('waiting', 'permission prompt');
    await until(() => marks.at(-1) === true, 'appears');
    write('busy');
    await until(() => marks.at(-1) === false, 'clears');
    assert.equal(refreshed, 1);
  } finally {
    watch.stop();
    life.dispose();
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('no sessions folder: nothing is watched and nothing throws', () => {
  const life = new Lifecycle();
  const watch = new NeedWatch({ configDir: path.join(SCRATCH, 'need-watch-absent'), life, entries: () => [], mark: () => assert.fail('no mark') });
  watch.start();
  assert.equal(watch.watcher, undefined);
  watch.stop();
});
