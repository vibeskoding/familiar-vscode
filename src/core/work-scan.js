'use strict';
// What one transcript says about background work, line by line (no `vscode` import): the launches, what ended them, and whether a launch
// cannot be read. The one rule behind the stop guard (`tasks.js`) for the session's own transcript and for every sub-agent's file, built
// on the ledger of the Agents pane (`agents-ledger.js`), which knows Monitor calls and `TaskStop`. A sub-agent's background commands
// belong to the session's process, so stopping the session kills them too. Every file is read whole (a shell can run for hours), once, and
// then only what was added; reads are asynchronous.
// Space: O(task ids + background calls) per scan; time O(length) per line.
const nodeFs = require('fs');
const path = require('path');
const { MainLedger, expiriesOf, expiredTasks } = require('./agents-ledger');
const { sideDirOf, FILE_NAME } = require('./agents-side');
const { notificationsOf } = require('./task-notes');
const { openRegular, readLines } = require('./util');
const { bytesBefore } = require('./call-tracker');

// A launch record is written by the process after it started; the two clocks (the supervisor's `startedAt` and the record's
// `timestamp`) can still differ by a moment, so a launch up to 2 s before `startedAt` still counts (the safe side).
const START_SLACK_MS = 2000;
const NON_TERMINAL = new Set(['running', 'pending', 'in_progress', 'started']);
/** The notification statuses after which a sub-agent's commands are dead with it (a finished agent's run on). */
const DEAD_AGENT = new Set(['failed', 'killed', 'stopped']);
const TASK_ID = /^[A-Za-z0-9_-]{1,128}$/;
const RECORD_START = /^\{"[A-Za-z_]+":/;
/** The longest line read (a memory bound only: launch records are a few KiB, a report inside a notification can be long). */
const MAX_LINE_BYTES = 64 * 1024 * 1024;
/** Bytes compared to tell an appended file from a rewritten one. */
const HEAD_BYTES = 256;

/** The parsed record of a transcript line, else undefined. */
function parseRecord(line) {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

/** The record's `timestamp` in epoch ms, NaN when it has none or it is not a date. */
function timeOf(record) {
  return typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN;
}

/**
 * What a launch record says, else undefined when `record` is not launch-like. A record is launch-like when its `toolUseResult`
 * object has a `backgroundTaskId` key (a background shell command), `isAsync: true` or `status: "async_launched"` (an async
 * agent). `{ id, at }`: `id` is the string `backgroundTaskId` or, for an async agent, its `agentId` (undefined when the record is
 * launch-like but no id can be read from it, which makes the count unknown); `at` is `timeOf(record)`.
 */
function launchOf(record) {
  const result = record && record.toolUseResult;
  if (!result || typeof result !== 'object') return undefined;
  const launchLike = 'backgroundTaskId' in result || result.isAsync === true || result.status === 'async_launched';
  if (!launchLike) return undefined;
  const id = typeof result.backgroundTaskId === 'string' ? result.backgroundTaskId : result.isAsync === true ? result.agentId : undefined;
  return { id: typeof id === 'string' && TASK_ID.test(id) ? id : undefined, at: timeOf(record) };
}

/** The content items of a conversation record of `type` (`assistant` or `user`); other record kinds (for example a copy of an API request) are not conversation. */
function itemsOf(record, type) {
  const content = record && record.type === type && record.message && record.message.content;
  return Array.isArray(content) ? content.filter((c) => c && typeof c === 'object') : [];
}

/** The tool calls of an assistant record that asked for the background (`input.run_in_background: true`), as `[tool_use id, at]`. */
function backgroundCallsOf(record) {
  const calls = itemsOf(record, 'assistant').filter((c) => c.type === 'tool_use' && typeof c.id === 'string' && TASK_ID.test(c.id) && c.input && c.input.run_in_background === true);
  return calls.map((c) => [c.id, timeOf(record)]);
}

/** The `tool_use_id`s a user record answers with a result that is not an error. */
function answeredBy(record) {
  return itemsOf(record, 'user').filter((c) => c.type === 'tool_result' && !c.is_error && typeof c.tool_use_id === 'string').map((c) => c.tool_use_id);
}

/** True when a launch at `at` (epoch ms, NaN = unknown) may belong to the process that started at `since` (epoch ms, undefined = unknown): unknowns count. O(1). */
function fromCurrentProcess(at, since) {
  return !Number.isFinite(since) || !Number.isFinite(at) || at >= since - START_SLACK_MS;
}

class WorkScan {
  /** `file`: the transcript; `side`: it is a sub-agent's own file. */
  constructor({ file, side = false }) {
    this.side = side;
    this.ledger = new MainLedger({ file, side });
    /** Launches by task id, with the launch time. */
    this.launched = new Map();
    this.finished = new Set();
    /** tool_use id -> time of a call that asked for the background. */
    this.calls = new Map();
    /** Ids of `calls` whose result (not an error) was seen, and of those whose result was a launch with a readable id. */
    this.answered = new Set();
    this.launchResults = new Set();
    /** Times of launch records no id can be read from. */
    this.unnamed = [];
    /** True once a line looked like a transcript record. */
    this.recognised = false;
  }

  /** Fold one line. */
  take(line) {
    if (this.side && !line.includes('"toolUseResult"') && !line.includes('"type":"assistant"') && !line.includes('<task-notification>')) return;
    if (!this.recognised) this.recognised = RECORD_START.test(line) && line.trimEnd().endsWith('}') && line.includes('"type":"');
    if (line.includes('"type":"api-request-blob"')) return;
    if (line.includes('<task-notification>')) {
      // `unclosed`: a half-written last line still ends its task.
      for (const note of notificationsOf(line, { unclosed: true })) if (!NON_TERMINAL.has(note.status)) this.finished.add(note.id);
    }
    this.ledger.take(line);
    let record;
    let parsed = false;
    const parse = () => {
      if (!parsed) record = parseRecord(line);
      parsed = true;
      return record;
    };
    if (line.includes('"run_in_background":true')) for (const [id, at] of backgroundCallsOf(parse())) this.calls.set(id, at);
    if (this.calls.size && line.includes('"tool_result"')) for (const id of answeredBy(parse())) if (this.calls.has(id)) this.answered.add(id);
    if (line.includes('"toolUseResult"') && (line.includes('"backgroundTaskId"') || line.includes('"async_launched"') || line.includes('"isAsync":true'))) {
      const launch = launchOf(parse());
      if (!launch) return;
      if (launch.id === undefined) this.unnamed.push(launch.at);
      else {
        for (const id of answeredBy(record)) this.launchResults.add(id);
        this.launched.set(launch.id, launch.at);
      }
    }
  }

  /** True when a launch of the current process cannot be read, so the count cannot be told. O(launches). */
  unreadable(since) {
    if (this.unnamed.some((at) => fromCurrentProcess(at, since))) return true;
    for (const [id, at] of this.calls) if (this.answered.has(id) && !this.launchResults.has(id) && fromCurrentProcess(at, since)) return true;
    return false;
  }

  /** The ids launched by the current process: the launch records, and the commands only the ledger knows (a Monitor). O(launches). */
  launchedSince(since) {
    const ids = new Set();
    for (const [id, at] of this.launched) if (fromCurrentProcess(at, since)) ids.add(id);
    for (const call of this.ledger.calls.values()) if (call.kind === 'command' && call.taskId && fromCurrentProcess(call.at, since)) ids.add(call.taskId);
    return ids;
  }

  /** True when the notifications or a `TaskStop` this scan saw say sub-agent `id` died, its commands with it. O(1). */
  agentDied(id) {
    const note = this.ledger.notes.get(id);
    return this.ledger.stopped.has(id) || Boolean(note && DEAD_AGENT.has(note.status));
  }
}

/** Scans of whole files already read, by path: a later read takes only the bytes added. */
const wholeScans = new Map();
/** The read in progress of each file. */
const reading = new Map();

/** The scan of one whole file, brought up to date through one open of it, with its size. Reads of one file run one after another. O(bytes added). */
function wholeScan(file, side) {
  const last = reading.get(file) || Promise.resolve();
  const read = last.then(() => readInto(file, side));
  reading.set(file, read.catch(() => undefined));
  return read;
}

async function readInto(file, side) {
  const handle = await openRegular(file);
  let streamed = false;
  try {
    const { size } = await handle.stat();
    const buf = Buffer.alloc(Math.min(HEAD_BYTES, size));
    await handle.read(buf, 0, buf.length, 0);
    const head = buf.toString('latin1');
    let entry = wholeScans.get(file);
    // The head alone cannot tell: two files of one session begin with the same record. The bytes before the read position must still be there.
    if (!entry || size < entry.offset || !head.startsWith(entry.head) || !entry.mark.equals(await bytesBefore(handle, entry.offset))) {
      entry = { scan: new WorkScan({ file, side }), offset: 0, head, mark: Buffer.alloc(0) };
      wholeScans.set(file, entry);
    }
    if (size > entry.offset) {
      const state = {};
      streamed = true;
      for await (const line of readLines(file, { start: entry.offset, state, maxLineBytes: MAX_LINE_BYTES, handle })) entry.scan.take(line);
      entry.offset = state.offset;
      // The stream closed its handle.
      const after = await openRegular(file);
      try {
        entry.mark = await bytesBefore(after, entry.offset);
      } finally {
        await after.close();
      }
    }
    return { scan: entry.scan, size };
  } finally {
    // A stream closes its handle itself.
    if (!streamed) await handle.close();
  }
}

/**
 * `[{ agentId, scan }]` for the sub-agent files of the session of `transcriptPath` that can hold work of the current process: a file not
 * written since it started cannot. No folder gives none; a folder or file that cannot be read rejects (the count is then unknown).
 * O(files + bytes added).
 */
async function subAgentScans(transcriptPath, since) {
  const dir = sideDirOf(transcriptPath, path.basename(transcriptPath, '.jsonl'));
  let names;
  try {
    names = await nodeFs.promises.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return [];
    throw err;
  }
  const scans = [];
  for (const name of names) {
    const found = FILE_NAME.exec(name);
    if (!found) continue;
    const file = path.join(dir, name);
    const { mtimeMs } = await nodeFs.promises.lstat(file);
    if (fromCurrentProcess(mtimeMs, since)) scans.push({ agentId: found[1], scan: (await wholeScan(file, true)).scan });
  }
  return scans;
}

/**
 * How many background tasks of the current process still run, from the session's transcript and its sub-agents' files; undefined when
 * that cannot be told (an empty file, no record of a transcript, a launch that cannot be read); rejects when a file cannot be read. A
 * task ends by its notification or a `TaskStop`, in whichever file, a Monitor also by its expiry notice at or after its deadline, and a
 * sub-agent's command with the agent that was stopped or failed. O(launches + expiry notices + bytes added).
 */
async function countPending(transcriptPath, since) {
  const { scan: main, size } = await wholeScan(transcriptPath, false);
  if (size <= 0 || !main.recognised) return undefined;
  const subs = await subAgentScans(transcriptPath, since);
  const sources = [main, ...subs.map((s) => s.scan)];
  const expiries = expiriesOf(sources.map((scan) => scan.ledger));
  const ended = new Set(sources.flatMap((scan) => [...scan.finished, ...scan.ledger.stopped, ...expiredTasks(scan.ledger, expiries)]));
  const running = [main, ...subs.filter((s) => !sources.some((scan) => scan.agentDied(s.agentId))).map((s) => s.scan)];
  if (running.some((scan) => scan.unreadable(since))) return undefined;
  return new Set(running.flatMap((scan) => [...scan.launchedSince(since)].filter((id) => !ended.has(id)))).size;
}

module.exports = { countPending };
