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

/**
 * The background task a launch record started, `{ id, at }`, else undefined: `id` is a shell command's `backgroundTaskId` or
 * an async agent's `agentId`; `at` is the record's `timestamp` in epoch ms, NaN when it has none or it is not a date.
 */
function launchOf(line) {
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    return undefined;
  }
  const result = record && record.toolUseResult;
  if (!result || typeof result !== 'object') return undefined;
  const id = typeof result.backgroundTaskId === 'string' ? result.backgroundTaskId : result.isAsync === true ? result.agentId : undefined;
  return typeof id === 'string' && TASK_ID.test(id) ? { id, at: typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN } : undefined;
}

/** True when a launch at `at` (epoch ms, NaN = unknown) may belong to the process that started at `since` (epoch ms, undefined = unknown): unknowns count. O(1). */
function fromCurrentProcess(at, since) {
  return !Number.isFinite(since) || !Number.isFinite(at) || at >= since - START_SLACK_MS;
}

/**
 * How many background tasks (async agents and background shell commands) the session started and has not seen finish,
 * read from the last 4 MiB of its transcript; `undefined` when that cannot be told (file missing or unreadable, not a
 * file, empty, or no line of the tail looks like a transcript record). Never 0 for an unknown.
 *
 * Shapes relied on (JSONL, one record per line; checked on real transcripts of Claude Code 2.1.3xx, 2026-12-19):
 *  - launch: a record whose `toolUseResult` object has a string `backgroundTaskId` (background shell command), or
 *    `isAsync: true` with a string `agentId` (async agent);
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
 * `fsApi` is the `fs` module or a stand-in with `promises.open` (tests). Time O(tail), space O(64 KiB + 256 KiB + task ids).
 */
async function pendingBackgroundWork(transcriptPath, fsApi = nodeFs, { tailBytes = TAIL_BYTES, since } = {}) {
  let fh;
  try {
    fh = await openRegular(transcriptPath, fsApi);
    const { size } = await fh.stat();
    if (size <= 0) return undefined;
    const launched = new Set();
    const finished = new Set();
    let recognised = false;
    await forEachLine(fh, Math.max(0, size - tailBytes), size, (line, truncated) => {
      const text = line.trim();
      if (!recognised && !truncated && RECORD_START.test(text) && text.endsWith('}') && text.includes('"type":"')) recognised = true;
      if (text.includes('<task-notification>')) {
        for (const m of text.matchAll(NOTIFICATION)) if (!NON_TERMINAL.has(m[2])) finished.add(m[1]);
      }
      if (!truncated && text.includes('"toolUseResult"') && (text.includes('"backgroundTaskId"') || text.includes('"async_launched"'))) {
        const launch = launchOf(text);
        if (launch && fromCurrentProcess(launch.at, since)) launched.add(launch.id);
      }
    });
    if (!recognised) return undefined;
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

/** Why a hand-off keeps the session alive: its background tasks when there are any, else that it is working. */
function keptReason(pending) {
  return typeof pending === 'number' && pending > 0 ? runningText(pending) : 'it is working right now';
}

/**
 * The guard every path that stops a background job uses (hand-off to the panel, move, batch stop or kill): `ok` is false
 * while the session is working or `pending` (a count from `pendingBackgroundWork`, undefined = unknown) is above 0.
 * An unknown count of an idle session is ok (today's behaviour). `reason` says why when not ok, `pendingCount` is the
 * count when known. Pure, O(1); the caller reads `pending` once per session and asks the user before overriding.
 * One exception, for exactly one job: `options.ownCdJob` is the id of the job Familiar's own `/cd` just created. A local slash
 * command never ends a model turn, so that job is listed `working` while its status is `idle` (or missing); it is not busy then.
 * The exception is about the job's status only: the tasks of the process before the `/cd` are already left out of `pending`
 * (`pendingBackgroundWork` `since`), but the `working` + `idle` status of that job is a separate effect and still needs it.
 * Any other job, any other status and any pending background work keep the guard (a session that re-prompts itself between
 * iterations is also working and idle, and stays protected).
 */
function canStopSafely(session, pending, { ownCdJob } = {}) {
  const pendingCount = typeof pending === 'number' && Number.isSafeInteger(pending) && pending >= 0 ? pending : undefined;
  const ownIdle = Boolean(ownCdJob) && session.id === ownCdJob && (session.status === undefined || session.status === 'idle');
  const busy = (model.stateOf(session) === 'working' && !ownIdle) || (pendingCount !== undefined && pendingCount > 0);
  return busy ? { ok: false, reason: keptReason(pendingCount), pendingCount } : { ok: true, reason: '', pendingCount };
}

/** The sentence shown when a session is kept running in Background instead of being handed to the chat panel. */
function keptNotice(label, pending) {
  const next = typeof pending === 'number' && pending > 0 ? 'after they finish' : 'when it is idle';
  return `"${label}" kept running in Background: ${keptReason(pending)}; open it in the chat panel ${next}`;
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

/** The sentence a confirmation adds when stopping or killing would end work in flight; '' when the guard is ok. */
function lossNote(guard) {
  return guard.ok ? '' : `Still busy: ${guard.reason}. Stopping it ends that work and it is not restored.`;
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
  pendingBackgroundWork, pendingFor, canStopSafely, checkStop, lossNote, runningText, keptReason, keptNotice, stoppedSuffix, PendingTracker, TAIL_BYTES, MAX_LINE_BYTES,
};
