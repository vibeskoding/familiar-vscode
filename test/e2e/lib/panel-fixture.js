'use strict';
// Shared setup of the chat panel suites: the fixture sessions the panel tests use, their transcripts, and the states of their fake jobs.
// The expected results come from the contract (docs/chat-panel/contract), never from what the panel draws.
const vscode = require('vscode');
const { BACKGROUND } = require('../fixtures/data');
const records = require('./records');
const session = require('./session');
const { cwdOf } = require('./panel');
const { waitFor } = require('./wait');

/** The fixture jobs: LOGIN works (a live process, state `working`), BILLING works too until a test makes it idle, NOTES is stopped (beta). */
const [LOGIN, BILLING, NOTES] = BACKGROUND;

/** Replaces the transcript of `row` with the records `build(transcript)` adds (uuid, parent and timestamp on each); resolves the file. */
const seed = (row, build) => records.writeSession(session.fixture, row, cwdOf(row), build);

/** The ordinary two-record conversation of a session. */
const basicConversation = (t) => {
  t.user('Why does the login fail?');
  t.text('The session cookie lacked SameSite.');
};

/** Makes the running job `row` idle: still a live process, no turn in progress (what a finished turn looks like). */
const makeIdle = (row) => session.setAgent(row.id, { state: 'done', status: 'idle' });

/** The text of the views' accessible label of a row that runs a turn (model.accessibleLabel: `<name>, <status>, ...`). */
const RUNNING_LABEL = /^[^,]*, running,/i;

/**
 * Waits until the sidebar draws `row` as not running: the views' listing has seen the state the test just gave the fake job. A panel opened
 * before that takes the session for working (reset() restores the fixture, where it works) and starts a screen reader of the reply, one
 * more `claude attach` the test did not ask for (CI and local runs, 2026-12-25).
 */
async function listedIdle(row) {
  await vscode.commands.executeCommand('familiar.refresh');
  await waitFor(`"${row.name}" listed as not running`, async () => {
    const mine = ((await session.rows('Background')) || []).find((r) => r.text.includes(row.name));
    return Boolean(mine) && !RUNNING_LABEL.test(mine.label);
  });
}

/** Waits until the sidebar no longer draws `row` in Background: the views' listing has seen its job go. */
async function listedGone(row) {
  await vscode.commands.executeCommand('familiar.refresh');
  await waitFor(`"${row.name}" gone from Background`, async () => !((await session.rows('Background')) || []).some((r) => r.text.includes(row.name)));
}

/** The frames the fake `claude attach` parsed since the last reset: `{ frame, text?, submitted? }`. */
const frames = () => session.attachLog().filter((e) => e.kind === 'frame');

/** The bytes written to the fake attach since the last reset, as one string (ESC is \u001b). */
const attachedBytes = () => session.attachLog().filter((e) => e.kind === 'bytes').map((e) => e.text).join('');

/**
 * Everything the fake attach logged except `detach`: a process of an earlier test may log its own end a moment after reset() cleared the
 * log, and that says nothing about the test under way. An empty list means nothing was attached and nothing was written.
 */
const attachActivity = () => session.attachLog().filter((e) => e.kind !== 'detach');

/**
 * The attach that reads a working session's screen for the reply being written (familiar.streaming.enabled, on by default): `claude attach <job>`.
 * A test that allows it also checks that not one byte was written to it (`attachedBytes()`).
 */
const isScreenRead = (args) => args[0] === 'attach' && args.length === 2;

/** What reached the fake attach apart from its start and end: input only. A screen read writes nothing. */
const inputActivity = () => attachActivity().filter((e) => e.kind !== 'attach');

/** The process ids of the attaches that were written to, in the order of their first byte: one per input attach (a screen read writes nothing). */
const writers = () => [...new Set(session.attachLog().filter((e) => e.kind === 'bytes').map((e) => e.pid))];

/** The time (ms) the attach `pid` logged as its start. */
const attachedAt = (pid) => Date.parse(session.attachLog().find((e) => e.kind === 'attach' && e.pid === pid).at);

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * When the attach `pid` ended (ms), or 0 while it runs: its own `detach` record, or the moment its process is seen gone. The record alone is
 * not enough: a process ended without a signal (Windows), or killed before its handler runs, logs none, and a wait for the record then
 * outlasts an attach that is long gone. Following one process also keeps the end of a screen read, or
 * of an attach of an earlier test that logs its end after reset(), from passing for it.
 */
function endedAt(pid) {
  const detach = session.attachLog().find((e) => e.kind === 'detach' && e.pid === pid);
  if (detach) return Date.parse(detach.at);
  return alive(pid) ? 0 : Date.now();
}

module.exports = { listedIdle, listedGone, writers, attachedAt, endedAt, inputActivity, isScreenRead, LOGIN, BILLING, NOTES, seed, basicConversation, makeIdle, frames, attachedBytes, attachActivity };
