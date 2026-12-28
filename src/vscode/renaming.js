'use strict';
// Rename a session in every state (no `vscode` import: what it needs of the editor is passed in; owner, 2026-12-28: a rename is never refused). Routes, each measured on CLI 2.1.357:
//   type  a background job with a process that waits for nothing: `/rename <name>` typed into it (runs at once, mid-turn too; job, listing and transcript follow)
//   wake  a background job without a process: the CLI's `--resume <id> --bg -- "/rename <name>"`
//   write no job and no process: `custom-title` and `agent-name` appended to the transcript, the records `/rename` itself writes and the Agent SDK's
//         renameSession() is documented to append; a resumed session shows that name
//   hold  a process Familiar cannot type into (a terminal, a chat of the Claude Code panel): the same append now, and once more when the process has ended,
//         because a running CLI writes its older `agent-name` back at the end of its next turn
//   defer a card or dialog waits, or the job cannot be woken now: nothing is written; applied when the state allows
// Until the CLI shows the name it is kept in global state and laid over the listed rows, so a reload loses nothing.
const fs = require('fs');
const host = require('../core/host');
const ids = require('../core/ids');
const model = require('../core/model');
const text = require('../core/text');
const { titlesFromChunk } = require('../core/projects');

const KEY_PREFIX = 'familiar.rename.';
/** How much of a transcript's end is read for its current title. */
const TITLE_TAIL_BYTES = 262144;
const CONFIRM_MS = 20000;
const CONFIRM_POLL_MS = 500;

const isJob = (row) => row.kind === 'background' && ids.isJobId(row.id);
/** A card or dialog waits: whatever is typed could answer it. `state: blocked` alone is the normal idle job (input-channel.js). */
const needsAnswer = (row) => Boolean(row.waitingFor) || row.status === 'waiting';
/** A job without a process that the CLI still counts as working (a restart, or a loop between two turns): waking it would cut in. */
const stillWorking = (row) => model.isIdleWorking(row) || model.stateOf(row) === 'working';

/** The route for a rename, from every listed row of the session: `type`, `wake`, `write`, `hold` or `defer`. O(rows). */
function routeOf(rows) {
  const jobs = rows.filter(isJob);
  const running = jobs.filter(model.hasPid);
  if (running.length) return running.some((r) => !needsAnswer(r)) ? 'type' : 'defer';
  if (rows.some((r) => model.hasPid(r) || r.inPanel || r.inOtherWindow)) return 'hold';
  if (jobs.some((r) => needsAnswer(r) || stillWorking(r))) return 'defer';
  return jobs.length ? 'wake' : 'write';
}

/** What of the rows of a session decides its route or confirms a name: a change of it is the moment to try again. O(rows log rows). */
function signatureOf(rows) {
  return rows.map((r) => JSON.stringify([r.kind, r.id, r.pid, r.state, r.status, r.waitingFor, r.name, r.inPanel, r.inOtherWindow])).sort().join('');
}

/** The title the transcript ends with, or undefined. O(TITLE_TAIL_BYTES). */
async function currentTitle(file) {
  const title = titlesFromChunk(await host.readTail(file, TITLE_TAIL_BYTES)).customTitle;
  return title === undefined ? undefined : text.cleanDisplay(title);
}

/**
 * Append the title records of `name` to transcript `file`, in one write: an append never changes what another process wrote and starts no process. A link
 * is not followed, and a last line without a newline is closed first. O(length of the name).
 */
async function writeTitle(file, sessionId, name) {
  const { O_RDWR, O_APPEND, O_NOFOLLOW = 0 } = fs.constants;
  const handle = await fs.promises.open(file, O_RDWR | O_APPEND | O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('the conversation file is not a plain file');
    const last = Buffer.alloc(1);
    if (stat.size) await handle.read(last, 0, 1, stat.size - 1);
    const records = [{ type: 'custom-title', customTitle: name, sessionId }, { type: 'agent-name', agentName: name, sessionId }];
    const lead = stat.size && last[0] !== 0x0a ? '\n' : '';
    await handle.write(`${lead}${records.map((r) => JSON.stringify(r)).join('\n')}\n`);
  } finally {
    await handle.close();
  }
}

class SessionRenames {
  /**
   * `memento` is the global state. `rows(sessionId)` resolves every listed row of a session from a fresh listing and rejects when it cannot be read.
   * `locate(sessionId, cwd)` resolves its transcript file or undefined. `send(sessionId, line)` types into its job (InputChannel.send).
   * `wake({ sessionId, cwd, name, rows })` renames a job without a process and resolves false when that cannot be done now. `lock(sessionId)` resolves
   * a release function, or undefined while another window or action holds the session. `ready()` says whether the CLI may be run (a trusted workspace).
   * `changed()` redraws, `applied(name)` and `failed(error)` tell the user, `stopped()` says the window is going away; `sleep` and `now` are test seams.
   */
  constructor({ memento, rows, locate, send, wake, lock, ready = () => true, changed = () => {}, applied = () => {}, failed = () => {},
    stopped = () => false, sleep, now = Date.now, confirmMs = CONFIRM_MS }) {
    this.memento = memento;
    this.deps = { rows, locate, send, wake, lock, ready, changed, applied, failed, stopped, sleep };
    this.now = now;
    this.confirmMs = confirmMs;
    this.busy = new Set();
    /** Session id -> the rows' signature at the last try: nothing is tried twice for one state. */
    this.tried = new Map();
  }

  get(sessionId) {
    return this.memento.get(KEY_PREFIX + sessionId);
  }

  /** The sessions with a name not yet applied. O(keys of the extension). */
  pending() {
    return this.memento.keys().filter((k) => k.startsWith(KEY_PREFIX) && this.memento.get(k)).map((k) => k.slice(KEY_PREFIX.length));
  }

  /** `rows` with the pending names in place of the listed ones. O(keys + rows). */
  overlay(rows) {
    const names = new Map(this.pending().map((id) => [id, text.cleanDisplay(this.get(id).name)]));
    if (!names.size) return rows;
    return rows.map((r) => (names.has(r.sessionId) && r.name !== names.get(r.sessionId) ? { ...r, name: names.get(r.sessionId) } : r));
  }

  async drop(sessionId) {
    this.tried.delete(sessionId);
    await this.memento.update(KEY_PREFIX + sessionId, undefined);
    this.deps.changed();
  }

  /** The user's rename of `session` to the clean one-line `name`. Resolves `done`, `gone` (no such session any more), or how it waits: `hold`, `defer`, `pending` or `busy`. */
  async request(session, name) {
    const { sessionId, cwd } = session;
    if (!ids.isSessionId(sessionId)) throw new Error('the session has no valid id');
    const rows = await this.deps.rows(sessionId).catch(() => []);
    const earlier = this.get(sessionId);
    const file = await this.deps.locate(sessionId, cwd);
    // The names the session has had: a title that is none of these was set by someone else, later, and theirs wins.
    const known = [file && await currentTitle(file), session.name, ...rows.map((r) => r.name), earlier && earlier.name, ...((earlier && earlier.known) || [])];
    await this.memento.update(KEY_PREFIX + sessionId, { name, cwd, at: this.now(), known: [...new Set(known.filter(Boolean).map((n) => text.cleanDisplay(n)))] });
    this.tried.delete(sessionId);
    this.deps.changed();
    return this.apply(sessionId);
  }

  /** Try every pending name whose session changed since the last try; `rows` is a whole listing that was just read. O(keys + rows). */
  async observe(rows) {
    const waiting = new Map(this.pending().map((id) => [id, []]));
    if (!waiting.size) return;
    for (const row of rows) if (waiting.has(row.sessionId)) waiting.get(row.sessionId).push(row);
    for (const [id, mine] of waiting) {
      if (this.tried.get(id) === signatureOf(mine)) continue;
      const { name } = this.get(id);
      const outcome = await this.apply(id).catch((e) => this.deps.failed(e));
      if (outcome === 'done') this.deps.applied(name);
    }
  }

  /** One try at a time per session, in one window at a time; a newer name that arrived meanwhile is tried right after. */
  async apply(sessionId) {
    if (this.busy.has(sessionId)) return 'busy';
    this.busy.add(sessionId);
    const started = this.get(sessionId);
    let outcome = 'busy';
    try {
      const release = await this.deps.lock(sessionId);
      if (release) {
        try {
          outcome = await this.step(sessionId);
        } finally {
          await release();
        }
      }
    } finally {
      this.busy.delete(sessionId);
    }
    const now = this.get(sessionId);
    return now && started && now.at !== started.at ? this.apply(sessionId) : outcome;
  }

  /** What the CLI shows now: the listing's rows, the transcript's title, and whether they show the pending name. */
  async look(sessionId, entry) {
    const rows = await this.deps.rows(sessionId).catch(() => undefined);
    const file = await this.deps.locate(sessionId, entry.cwd);
    const title = file ? await currentTitle(file).catch(() => undefined) : undefined;
    const name = text.cleanDisplay(entry.name);
    const listed = rows || [];
    const shown = listed.some((r) => isJob(r) && r.name === name)
      || (listed.length > 0 && listed.every((r) => r.name === name))
      // The CLI's own record of `/rename`, unless Familiar wrote it.
      || (listed.some(isJob) && !entry.written && title === name);
    const replaced = title !== undefined && title !== name && !entry.known.includes(title);
    return { rows, file, title, name, shown, replaced };
  }

  async step(sessionId) {
    const entry = this.get(sessionId);
    if (!entry) return 'done';
    const seen = await this.look(sessionId, entry);
    const gone = Boolean(seen.rows) && !seen.rows.length && !seen.file;
    if (seen.shown || seen.replaced || gone) {
      await this.drop(sessionId);
      return gone ? 'gone' : 'done';
    }
    // With no listing nothing is known about the processes: only the append is safe then.
    const route = seen.rows ? routeOf(seen.rows) : 'hold';
    if (seen.rows) this.tried.set(sessionId, signatureOf(seen.rows));
    if (route === 'write') {
      await writeTitle(seen.file, sessionId, entry.name);
      await this.drop(sessionId);
      return 'done';
    }
    if (route === 'hold') {
      if (seen.file && !(entry.written && seen.title === seen.name)) {
        await writeTitle(seen.file, sessionId, entry.name);
        await this.memento.update(KEY_PREFIX + sessionId, { ...entry, written: true });
      }
      return 'hold';
    }
    if (route === 'defer' || !this.deps.ready()) return 'defer';
    const wake = () => this.deps.wake({ sessionId, cwd: entry.cwd, name: entry.name, rows: seen.rows });
    if (route === 'wake') return await wake() ? this.confirm(sessionId) : 'defer';
    const sent = await this.deps.send(sessionId, `/rename ${entry.name}`);
    if (sent.status === 'sent' || sent.status === 'queued' || sent.wrote) return this.confirm(sessionId);
    // The job could not be typed into at all: an idle one is renamed the other way, a working or waiting one is left alone.
    const idle = seen.rows.filter(isJob).every((r) => !needsAnswer(r) && !stillWorking(r));
    if (sent.status === 'failed' && idle && await wake()) return this.confirm(sessionId);
    return 'defer';
  }

  /** Wait for the CLI to show the name; `pending` when it has not within `confirmMs` (it is looked for again when the session changes). */
  async confirm(sessionId) {
    const end = this.now() + this.confirmMs;
    for (;;) {
      const entry = this.get(sessionId);
      if (!entry) return 'done';
      const seen = await this.look(sessionId, entry);
      if (seen.shown) {
        await this.drop(sessionId);
        return 'done';
      }
      if (this.now() >= end || this.deps.stopped()) return 'pending';
      await this.deps.sleep(CONFIRM_POLL_MS);
    }
  }
}

module.exports = { SessionRenames, routeOf, writeTitle, currentTitle, KEY_PREFIX };
