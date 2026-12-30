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

/** A window whose sidebar is on screen and whose first listings are over; `doing(pid, sessionId, status, more)` is the CLI's own session file. */
async function idleWindow(rows) {
  const w = window({ rows, settings: { 'familiar.pollSeconds': POLL_SECONDS } });
  const { state } = w.run.fake;
  for (const v of Object.values(state.views)) { v.visible = true; v.visibility.fire({ visible: true }); }
  const dir = path.join(w.run.configDir, 'sessions');
  fs.mkdirSync(dir);
  const file = (pid) => path.join(dir, `${pid}.json`);
  const doing = (pid, sessionId, status, more = {}) => fs.writeFileSync(file(pid), JSON.stringify({ pid, sessionId, status, statusUpdatedAt: Date.now(), ...more }));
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
  return { ...w, state, file, doing, listings, rest, labels, badge: () => (w.view('background').badge || {}).value };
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
    w.doing(process.pid, sid(3), 'busy');
    await waitFor(async () => (await w.labels()).includes('Started outside'), 'the new session', SHOWN_MS);

    Object.assign(row, { state: 'blocked', status: 'waiting', waitingFor: 'permission prompt' });
    w.doing(process.pid, sid(3), 'waiting', { waitingFor: 'permission prompt' });
    await waitFor(() => w.badge() === 1, 'the badge of a session that needs input', SHOWN_MS);

    Object.assign(row, { state: 'done', status: 'idle', waitingFor: undefined });
    w.doing(process.pid, sid(3), 'idle');
    await waitFor(() => w.badge() === undefined, 'the badge to go', SHOWN_MS);

    rows.pop();
    fs.unlinkSync(w.file(process.pid));
    await waitFor(async () => !(await w.labels()).includes('Started outside'), 'the ended session to go', SHOWN_MS);
  } finally {
    w.cleanup();
  }
});

/** The chat tab of `row`, with its transcript read: what is written from now on is growth. */
async function openChat(w, row) {
  w.write(FOLDER, row.sessionId);
  await w.command('familiar.openPanel', { session: row });
  await waitFor(() => w.state.panels.length > 0, 'the chat tab');
  const panel = w.state.panels.at(-1);
  panel.send({ v: 1, type: 'ready' });
  await waitFor(() => panel.got('transcript.init').some((m) => m.n > 0), 'the transcript');
  return panel;
}

test('at rest a chat still takes its second look at a prompt that no call explains, and nothing is listed for it', async () => {
  const rows = [job(1, { cwd: FOLDER, state: 'done', status: 'idle', pid: process.pid })];
  const started = Date.now();
  const w = await idleWindow(rows);
  try {
    w.doing(process.pid, sid(1), 'idle');
    const panel = await openChat(w, rows[0]);
    await delay(started + RECOVERED_MS - Date.now());
    await w.rest();
    Object.assign(rows[0], { state: 'blocked', status: 'waiting', waitingFor: 'permission prompt' });
    w.doing(process.pid, sid(1), 'waiting', { waitingFor: 'permission prompt' });
    await waitFor(() => w.badge() === 1, 'the listing that says so', SHOWN_MS);
    await waitFor(() => panel.got('card.upsert').length > 0, 'the card', 2 * POLL_SECONDS * 1000);
    await w.rest();
    const before = w.listings();
    await delay(TURNS_MS);
    assert.equal(w.listings(), before, 'the chat goes on looking at the listing it has');
  } finally {
    w.cleanup();
  }
});

test('at rest the working line of a turn that ended right after a read said "working" goes', async () => {
  const rows = [job(1, { cwd: FOLDER, state: 'done', status: 'idle', pid: process.pid })];
  const w = await idleWindow(rows);
  try {
    w.doing(process.pid, sid(1), 'idle');
    const panel = await openChat(w, rows[0]);
    const line = () => (panel.got('transcript.working').at(-1) || {}).working;
    Object.assign(rows[0], { state: 'working', status: 'busy' });
    const file = w.transcriptIn(FOLDER, sid(1));
    fs.appendFileSync(file, `${JSON.stringify({ type: 'user', uuid: 'u2', sessionId: sid(1), cwd: FOLDER, timestamp: new Date().toISOString(), message: { role: 'user', content: 'go on' } })}\n`);
    await waitFor(line, 'the working line', SHOWN_MS);
    // The reads that this record caused are over: none comes after the end of the turn.
    await delay(1500);
    Object.assign(rows[0], { state: 'done', status: 'idle' });
    fs.unlinkSync(w.file(process.pid));
    await delay(300);
    assert.ok(line(), 'the row does not outrank a read this young');
    // A read of the chat outranks the views' rows for six seconds (panel.js WORKING_FRESH_MS); the next turn of the poll then takes the line away.
    await waitFor(() => line() === null, 'the working line to go', 6000 + 2 * POLL_SECONDS * 1000);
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
    w.doing(process.pid, sid(1), 'busy');
    await waitFor(() => w.listings() > n + 1, 'the start of work', SHOWN_MS);
    const working = w.listings();
    // Two more turns of the poll, waited for and not timed: on a slow runner a listing takes longer than the turns it was given.
    await waitFor(() => w.listings() >= working + 2, 'polled while it works', 4 * TURNS_MS);
  } finally {
    child.kill('SIGKILL');
    w.cleanup();
  }
});
