'use strict';
// Background work a session started and has not seen finish (no `vscode` import): async agents and background shell
// commands. Stopping the session's process kills them, and they are not restored, so a hand-off must know about them.
// Read from the transcript tail only; the shapes it relies on are described at `pendingBackgroundWork`.
const nodeFs = require('fs');
const model = require('./model');
const sources = require('./sources');
const { openRegular } = require('./util');

const TAIL_BYTES = 4 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;
const MAX_LINE_BYTES = 256 * 1024;
const MIN_REREAD_MS = 15000;
// A launch record is written by the process after it started; the two clocks (the supervisor's `startedAt` and the record's
// `timestamp`) can still differ by a moment, so a launch up to 2 s before `startedAt` still counts (the safe side).
const START_SLACK_MS = 2000;
const NON_TERMINAL = new Set(['running', 'pending', 'in_progress', 'started']);
const TASK_ID = /^[A-Za-z0-9_-]{1,128}$/;
// Raw JSON text of a user record: the tags sit at the start of the notification, so a bounded lazy gap is enough and
// the work per occurrence is bounded too. The two newlines inside the text are the two characters `\n` in the file.
const NOTIFICATION = /<task-notification>[\s\S]{0,40}?<task-id>([^<]{1,128})<\/task-id>[\s\S]{0,1200}?<status>([^<]{1,32})<\/status>/g;
const RECORD_START = /^\{"[A-Za-z_]+":/;
// Why a guard says "not safe" when no count could be read (an idle session whose background work is unknown).
const UNKNOWN_REASON = 'Familiar cannot read its background tasks';

/** Call `onLine(text, truncated)` for each complete line of bytes [start, end) of `fh`; a first line cut by `start` is dropped. O(end - start) time, O(CHUNK + MAX_LINE) space. */
async function forEachLine(fh, start, end, onLine) {
  const buf = Buffer.allocUnsafe(CHUNK_BYTES);
  let parts = [];
  let held = 0;
  let truncated = false;
  let dropFirst = start > 0;
  const keep = (piece) => {
    const room = MAX_LINE_BYTES - held;
    if (room <= 0) {
      truncated = true;
      return;
    }
    const part = Buffer.from(piece.subarray(0, room));
    parts.push(part);
    held += part.length;
    if (part.length < piece.length) truncated = true;
  };
  const flush = () => {
    if (dropFirst) dropFirst = false;
    else if (held) onLine(Buffer.concat(parts, held).toString('utf8'), truncated);
    parts = [];
    held = 0;
    truncated = false;
  };
  for (let pos = start; pos < end;) {
    const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK_BYTES, end - pos), pos);
    if (!bytesRead) break;
    pos += bytesRead;
    const view = buf.subarray(0, bytesRead);
    for (let from = 0; ;) {
      const nl = view.indexOf(10, from);
      keep(view.subarray(from, nl === -1 ? bytesRead : nl));
      if (nl === -1) break;
      flush();
      from = nl + 1;
    }
  }
  if (held && !dropFirst) onLine(Buffer.concat(parts, held).toString('utf8'), truncated);
}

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

/**
 * How many background tasks (async agents and background shell commands) the session started and has not seen finish,
 * read from the last 4 MiB of its transcript; `undefined` when that cannot be told (file missing or unreadable, not a
 * file, empty, no line of the tail looks like a transcript record, or a launch record cannot be read, see below). Never 0 for
 * an unknown.
 *
 * Shapes relied on (JSONL, one record per line; checked on real transcripts of Claude Code 2.1.3xx, 2026-12-19):
 *  - launch: a record whose `toolUseResult` object has a string `backgroundTaskId` (background shell command), or
 *    `isAsync: true` with a string `agentId` (async agent);
 *  - unknown, never a lower number (F2, fail closed): a launch-like record (`backgroundTaskId` key, `isAsync: true` or
 *    `status: "async_launched"`) from which no id can be read, or an assistant tool call with `input.run_in_background: true`
 *    whose tool result (no `is_error`) is not a launch with a readable id (the result fields were renamed or removed);
 *  - finish: any record whose text holds `<task-notification>` with `<task-id>` equal to that id and a `<status>` that is
 *    not running/pending/in_progress/started (seen: completed, failed, killed, stopped). The same notification appears
 *    in several record kinds (queued, attached, delivered), so ids are collected in sets; a notification means the task
 *    ended even if the session has not read it yet.
 *  - a task counts when its launch is inside the tail, no finish for it is, and (when `since` is given) its launch was
 *    written by the current process: the record's top-level `timestamp` (ISO 8601) is at or after `since` minus 2 s.
 *    Stopping a session's process kills its background tasks and no notification is written (seen 2026-12-19: three tasks
 *    of a chat-panel process were still counted after the session went to Background), so launches before the
 *    current process started are history. `since` is the epoch ms the process started (the `startedAt` of its
 *    `claude agents --json` row); an unknown `since`, or a launch without a readable timestamp, counts as before.
 *  - a launch older than the tail is not seen (the count is then a lower bound), and a task of the CURRENT process that died
 *    alone (its process lives on) without a notification stays counted.
 * Lines over 256 KiB keep their first 256 KiB: a notification is still found, a launch (always far shorter) is not.
 * `fsApi` is the `fs` module or a stand-in with `promises.open` (tests). Time O(tail) (a line is parsed only when it mentions a
 * launch field or `run_in_background`), space O(64 KiB + 256 KiB + task ids + background tool calls of the tail).
 */
async function pendingBackgroundWork(transcriptPath, fsApi = nodeFs, { tailBytes = TAIL_BYTES, since } = {}) {
  let fh;
  try {
    fh = await openRegular(transcriptPath, fsApi);
    const { size } = await fh.stat();
    if (size <= 0) return undefined;
    const launched = new Set();
    const finished = new Set();
    const calls = new Map(); // tool_use id -> time of a call that asked for the background
    const answered = new Set(); // ids of `calls` whose result (not an error) was seen
    const launchResults = new Set(); // tool_use ids whose result was a launch with a readable id (an error result is not counted)
    let unreadable = false;
    let recognised = false;
    await forEachLine(fh, Math.max(0, size - tailBytes), size, (line, truncated) => {
      const text = line.trim();
      if (!recognised && !truncated && RECORD_START.test(text) && text.endsWith('}') && text.includes('"type":"')) recognised = true;
      if (text.includes('<task-notification>')) {
        for (const m of text.matchAll(NOTIFICATION)) if (!NON_TERMINAL.has(m[2])) finished.add(m[1]);
      }
      if (truncated) return;
      let record;
      let parsed = false;
      const parse = () => {
        if (!parsed) record = parseRecord(text);
        parsed = true;
        return record;
      };
      if (text.includes('"run_in_background":true')) for (const [id, at] of backgroundCallsOf(parse())) calls.set(id, at);
      if (calls.size && text.includes('"tool_result"')) for (const id of answeredBy(parse())) if (calls.has(id)) answered.add(id);
      if (text.includes('"toolUseResult"') && (text.includes('"backgroundTaskId"') || text.includes('"async_launched"') || text.includes('"isAsync":true'))) {
        const launch = launchOf(parse());
        if (!launch) return;
        if (launch.id !== undefined) for (const id of answeredBy(record)) launchResults.add(id);
        if (!fromCurrentProcess(launch.at, since)) return;
        if (launch.id === undefined) unreadable = true;
        else launched.add(launch.id);
      }
    });
    if (!recognised) return undefined;
    for (const [id, at] of calls) if (answered.has(id) && !launchResults.has(id) && fromCurrentProcess(at, since)) unreadable = true;
    if (unreadable) return undefined;
    let pending = 0;
    for (const id of launched) if (!finished.has(id)) pending += 1;
    return pending;
  } catch {
    return undefined;
  } finally {
    if (fh) await fh.close().catch(() => undefined);
  }
}

/**
 * `pendingBackgroundWork` for session `s` (`sessionId`, `cwd`, and `startedAt`, when its row has one, as the start of its
 * current process); undefined when its transcript location cannot be built.
 */
async function pendingFor(s, { configDir, fsApi } = {}) {
  const file = s && sources.transcriptOf(s.sessionId, s.cwd, configDir);
  return file ? pendingBackgroundWork(file, fsApi, { since: s.startedAt }) : undefined;
}

/** "N background task(s) still running" for a positive count. */
function runningText(n) {
  return `${n} background ${n === 1 ? 'task' : 'tasks'} still running`;
}

/**
 * Why a hand-off keeps the session alive: its background tasks when there are any, that they cannot be read (`unknown`: an idle
 * session whose count is unknown), else that it is working.
 */
function keptReason(pending, { unknown = false } = {}) {
  if (typeof pending === 'number' && pending > 0) return runningText(pending);
  return unknown ? UNKNOWN_REASON : 'it is working right now';
}

/**
 * True when a job's `status` says no turn is in progress: `idle`, or no status at all. Any other value (`busy`, `waiting`, one
 * Familiar does not know) counts as busy. The one "busy" rule of the stop guard and of Move's `needsTheUser`. O(1).
 */
function isIdleStatus(row) {
  return row.status === undefined || row.status === 'idle';
}

/**
 * The guard every path that stops a background job uses (hand-off to the panel, move, batch stop or kill): `ok` is false
 * while the session is working, `pending` (a count from `pendingBackgroundWork`, undefined = unknown) is above 0, or the count is
 * unknown (fail closed, F2: a shape Familiar cannot read is never taken for "nothing is running"). `reason` says why when not ok,
 * `pendingCount` is the count when known, `unknown` is true when the count is the only reason. Pure, O(1); the caller reads
 * `pending` once per session and asks the user before overriding: the explicit Stop and Kill, and "Stop and open in panel", name
 * the work and stay available, only the automatic and one-click paths refuse.
 * One exception, for exactly one job: `options.ownCdJob` is the id of the job Familiar's own `/cd` just created. A local slash
 * command never ends a model turn, so that job is listed `working` while its status is `idle` (or missing); it is not busy then.
 * The exception is about the job's status only: the tasks of the process before the `/cd` are already left out of `pending`
 * (`pendingBackgroundWork` `since`), but the `working` + `idle` status of that job is a separate effect and still needs it.
 * Any other job, any other status, any pending background work and an unknown count keep the guard (a session that re-prompts
 * itself between iterations is also working and idle, and stays protected).
 */
function canStopSafely(session, pending, { ownCdJob } = {}) {
  const pendingCount = typeof pending === 'number' && Number.isSafeInteger(pending) && pending >= 0 ? pending : undefined;
  const ownIdle = Boolean(ownCdJob) && session.id === ownCdJob && isIdleStatus(session);
  const busy = (model.stateOf(session) === 'working' && !ownIdle) || (pendingCount !== undefined && pendingCount > 0);
  if (busy) return { ok: false, reason: keptReason(pendingCount), pendingCount };
  if (pendingCount === undefined) return { ok: false, reason: UNKNOWN_REASON, pendingCount, unknown: true };
  return { ok: true, reason: '', pendingCount };
}

/** The sentence shown when a session is kept running in Background instead of being handed to the chat panel. */
function keptNotice(label, pending, { unknown = false } = {}) {
  const counted = typeof pending === 'number' && pending > 0;
  const next = counted ? 'after they finish' : unknown ? 'once you have checked what it runs' : 'when it is idle';
  return `"${label}" kept running in Background: ${keptReason(pending, { unknown })}; open it in the chat panel ${next}`;
}

/** The tail of the "moved to the chat panel" notice for a session that had `n` background tasks just before; '' for none or unknown. */
function stoppedSuffix(n) {
  if (typeof n !== 'number' || n <= 0) return '';
  return n === 1 ? '; 1 background task it was running was stopped' : `; ${n} background tasks it was running were stopped`;
}

/** `canStopSafely` for `session` with one transcript read; a failing read is an unknown count. O(4 MiB). */
async function checkStop(session, options = {}) {
  return canStopSafely(session, await pendingFor(session, options).catch(() => undefined), options);
}

/**
 * The guard of a session that has several running rows (two jobs can share one conversation): the first row whose guard is not ok,
 * a row whose work is known (working, or counted tasks) before one whose count cannot be read, so the answer does not depend on the
 * listing order; undefined when every row is ok. Every path that stops all the running rows of a session (Move, Rename, Delete) asks
 * this and never one row. One transcript read per row (a session has one or two): O(rows) time and space.
 */
async function checkStopAll(rows, options = {}) {
  let unreadable;
  for (const row of rows) {
    const guard = await checkStop(row, options);
    if (guard.ok) continue;
    if (!guard.unknown) return guard;
    unreadable = unreadable || guard;
  }
  return unreadable;
}

/** The reasons a batch counts the sessions its guard skipped: still busy, or idle with tasks Familiar cannot read (waiting does not help). */
const BUSY_WHY = 'still running background tasks';
const UNREADABLE_WHY = 'background tasks Familiar cannot read';

/**
 * The sentence that says why an action that would stop the session was not done, for a guard that is not ok. `verb` is the action
 * in its base form, a regular verb that ends in `e` ("move", "rename"). A session whose tasks cannot be read is told to be stopped
 * first (waiting does not help, G-1); a busy one to be tried again once it is idle. Pure, O(1).
 */
function refusalText(guard, label, verb) {
  const done = `${verb}d`;
  if (guard.unknown) return `"${label}": ${guard.reason}, so it was not ${done}. Stop it first (Stop), then ${verb} it.`;
  return `"${label}" is still busy (${guard.reason}), so it was not ${done}. ${verb[0].toUpperCase()}${verb.slice(1)} it once it is idle.`;
}

/**
 * The lines a batch question (Kill All, Delete All) adds about the sessions its guard flagged, from the guards themselves: sessions with
 * known work (`guard.unknown` false) "are still busy"; sessions whose count cannot be read "have background tasks Familiar cannot read"
 * and stopping "may" end work (the claim of `lossNote`: never more than Familiar knows). Empty array for none. Pure, O(guards).
 */
function batchLossLines(guards) {
  const unreadable = guards.filter((g) => g.unknown).length;
  const known = guards.length - unreadable;
  const lines = [];
  if (known) lines.push(`${known} of them ${known === 1 ? 'is' : 'are'} still busy: stopping ends that work and it is not restored.`);
  if (unreadable) lines.push(`${unreadable} of them ${unreadable === 1 ? 'has' : 'have'} background tasks Familiar cannot read: stopping may end work in flight and it is not restored.`);
  return lines;
}

/** The sentence a confirmation adds when stopping or killing would end work in flight (or may, when the work cannot be read); '' when the guard is ok. */
function lossNote(guard) {
  if (guard.ok) return '';
  return guard.unknown ? `${guard.reason}. Stopping it may end work in flight and it is not restored.` : `Still busy: ${guard.reason}. Stopping it ends that work and it is not restored.`;
}

/**
 * The last known pending count of each running background session, so a notice that Claude Code took a session into a
 * panel can say what the move stopped (the transcript no longer tells afterwards). A session is read again when its
 * process changed (`startedAt`: the count depends on it), or when its transcript changed (`lastActivity`) and at least 15 s
 * passed since its last read: O(running sessions) per poll plus O(4 MiB) per reread. Entries of sessions no longer running in Background are dropped by `retain`.
 */
class PendingTracker {
  constructor({ configDir, fsApi, clock = Date.now, read = pendingFor } = {}) {
    this.options = { configDir, fsApi };
    this.clock = clock;
    this.read = read;
    this.known = new Map();
  }

  /** Refresh the counts of `rows` (background sessions with a process), one read at a time. */
  async observe(rows) {
    for (const s of rows) {
      const hit = this.known.get(s.sessionId);
      const now = this.clock();
      if (hit && hit.startedAt === s.startedAt && (hit.version === s.lastActivity || now - hit.at < MIN_REREAD_MS)) continue;
      this.known.set(s.sessionId, { version: s.lastActivity, startedAt: s.startedAt, at: now, pending: await this.read(s, this.options).catch(() => undefined) });
    }
  }

  /** The last count read for `sessionId`; undefined when unknown or never read. */
  count(sessionId) {
    const hit = this.known.get(sessionId);
    return hit ? hit.pending : undefined;
  }

  /** Forget every session not in `sessionIds`. */
  retain(sessionIds) {
    for (const id of this.known.keys()) if (!sessionIds.has(id)) this.known.delete(id);
  }
}

module.exports = {
  pendingBackgroundWork, pendingFor, isIdleStatus, canStopSafely, checkStop, checkStopAll, refusalText, BUSY_WHY, UNREADABLE_WHY, lossNote, batchLossLines, runningText, keptReason, keptNotice, stoppedSuffix, PendingTracker, TAIL_BYTES, MAX_LINE_BYTES,
};
