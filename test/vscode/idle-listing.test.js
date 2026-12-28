'use strict';
// How often the extension runs `claude agents` (each run is a process): not at all by its timer while nothing works and nothing is written, and yet a
// session that starts, waits, works, ends or is killed shows within SHOWN_MS. The real extension on the fake editor; the sessions folder is really watched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { window, job, sid, FOLDER } = require('./folders-fixture');
const { waitFor } = require('./harness');

/** The shortest poll the setting allows, so three turns of it fit in a test. */
const POLL_SECONDS = 2;
const TURNS_MS = 3.4 * POLL_SECONDS * 1000;
/** What the user is promised for a change on screen. */
const SHOWN_MS = 2000;
/** Each window lists once, 12 s after its start, to recover the chats of a reload (extension.js RECOVER_DELAY_MS): counting begins after that. */
const RECOVERED_MS = 12500;

/** A window whose sidebar is on screen and whose first listings are over; `write(pid, status, more)` is the CLI's own session file. */
async function idleWindow(rows) {
  const w = window({ rows, settings: { 'familiar.pollSeconds': POLL_SECONDS } });
  const { state } = w.run.fake;
  for (const v of Object.values(state.views)) { v.visible = true; v.visibility.fire({ visible: true }); }
  const dir = path.join(w.run.configDir, 'sessions');
  fs.mkdirSync(dir);
  const file = (pid) => path.join(dir, `${pid}.json`);
  const write = (pid, sessionId, status, more = {}) => fs.writeFileSync(file(pid), JSON.stringify({ pid, sessionId, status, statusUpdatedAt: Date.now(), ...more }));
  const listings = () => w.stub.listings();
  /** Wait for one whole turn of the poll without a listing. */
  const rest = async () => {
    for (let turn = 0; turn < 6; turn += 1) {
      const n = listings();
      await delay(1.2 * POLL_SECONDS * 1000);
      if (n === listings()) return;
    }
    assert.fail('the timer never stops listing');
  };
  const provider = w.view('background').options.treeDataProvider;
  const labels = async () => (await provider.getChildren()).map((n) => n.label);
  return { ...w, state, file, write, listings, rest, labels, badge: () => (w.view('background').badge || {}).value };
}

test('nothing works: the timer lists nothing; a session that starts, waits and ends shows within two seconds', async () => {
  const rows = [job(1, { cwd: FOLDER }), job(2, { cwd: FOLDER, state: 'stopped' })];
  const started = Date.now();
  const w = await idleWindow(rows);
  try {
    await delay(started + RECOVERED_MS - Date.now());
    await w.rest();
    const before = w.listings();
    await delay(TURNS_MS);
    assert.equal(w.listings(), before, 'three turns of the poll, no listing');

    const row = job(3, { cwd: FOLDER, name: 'Started outside', state: 'working', status: 'busy', pid: process.pid });
    rows.push(row);
    w.write(process.pid, sid(3), 'busy');
    await waitFor(async () => (await w.labels()).includes('Started outside'), 'the new session', SHOWN_MS);

    Object.assign(row, { state: 'blocked', status: 'waiting', waitingFor: 'permission prompt' });
    w.write(process.pid, sid(3), 'waiting', { waitingFor: 'permission prompt' });
    await waitFor(() => w.badge() === 1, 'the badge of a session that needs input', SHOWN_MS);

    Object.assign(row, { state: 'done', status: 'idle', waitingFor: undefined });
    w.write(process.pid, sid(3), 'idle');
    await waitFor(() => w.badge() === undefined, 'the badge to go', SHOWN_MS);

    rows.pop();
    fs.unlinkSync(w.file(process.pid));
    await waitFor(async () => !(await w.labels()).includes('Started outside'), 'the ended session to go', SHOWN_MS);
  } finally {
    w.cleanup();
  }
});

test('a transcript or job file that is written, a killed process and Refresh each list again; a session that works is polled', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const rows = [job(1, { cwd: FOLDER, status: 'idle', pid: child.pid })];
  const w = await idleWindow(rows);
  const nextTurn = (n, what) => waitFor(() => w.listings() > n, what, 1.5 * POLL_SECONDS * 1000);
  try {
    const [projects, jobs] = w.state.watchers.filter((x) => /jsonl$|^\*\*$/.test(x.pattern.pattern));
    const uri = (...parts) => w.run.fake.vscode.Uri.file(path.join(w.run.configDir, ...parts));
    for (const [what, act] of [
      ['a transcript', () => projects.changed.fire(uri('projects', 'p', `${sid(1)}.jsonl`))],
      ['a job state', () => jobs.changed.fire(uri('jobs', rows[0].id, 'state.json'))],
      ['a killed process', () => child.kill('SIGKILL')],
    ]) {
      await w.rest();
      const n = w.listings();
      act();
      await nextTurn(n, what);
    }
    Object.assign(rows[0], { pid: undefined, status: undefined });
    await w.rest();
    const n = w.listings();
    await w.command('familiar.refresh');
    await waitFor(() => w.listings() > n, 'Refresh', 1000);

    Object.assign(rows[0], { pid: process.pid, state: 'working', status: 'busy' });
    w.write(process.pid, sid(1), 'busy');
    await waitFor(() => w.listings() > n + 1, 'the start of work', SHOWN_MS);
    const working = w.listings();
    await delay(TURNS_MS);
    assert.ok(w.listings() >= working + 2, 'polled while it works');
  } finally {
    child.kill('SIGKILL');
    w.cleanup();
  }
});
