'use strict';
// Shared setup of the chat panel suites: the fixture sessions the panel tests use, their transcripts, and the states of their fake jobs.
// The expected results come from the contract (docs/chat-panel/contract), never from what the panel draws.
const { BACKGROUND } = require('../fixtures/data');
const records = require('./records');
const session = require('./session');
const { cwdOf } = require('./panel');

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

module.exports = { inputActivity, isScreenRead, LOGIN, BILLING, NOTES, seed, basicConversation, makeIdle, frames, attachedBytes, attachActivity };
