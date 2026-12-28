'use strict';
// Rename a session in every state (no `vscode` import: what it needs of the editor is passed in; owner, 2026-12-28: a rename is never refused). Routes, each measured on CLI 2.1.357:
//   type  a background job with a process that waits for nothing: `/rename <name>` typed into it (runs at once, mid-turn too; job, listing and transcript follow)
//   wake  a background job without a process: the CLI's `--resume <id> --bg -- "/rename <name>"`
//   write no job and no process: `custom-title` and `agent-name` appended to the transcript, the records `/rename` itself writes and the Agent SDK's
//         renameSession() is documented to append; a resumed session shows that name
//   hold  a process Familiar cannot type into (a terminal, a chat of the Claude Code panel): the same append now, and once more when the process has ended,
//         because a running CLI writes its older `agent-name` back at the end of its next turn; never while its last line is still open
//   defer a card or dialog waits, or the job cannot be woken now: nothing is written; applied when the state allows
// Only a job that already had no process when the user asked is woken. One that ended since, while its rename waited, is not started again (the user may
// have stopped it): the title is appended as for `hold`, the name stays shown, and the job takes it by `type` once it runs again.
// Until the CLI shows the name it is kept in global state and laid over the listed rows, so a reload loses nothing.
const fs = require('fs');
const host = require('../core/host');
const ids = require('../core/ids');
const model = require('../core/model');
const text = require('../core/text');
const { titlesFromChunk } = require('../core/projects');
const { readJobState } = require('../core/sources');
const { readLines } = require('../core/util');

const KEY_PREFIX = 'familiar.rename.';
/** How much of a transcript's end is read for its current title. */
const TITLE_TAIL_BYTES = 262144;
const CONFIRM_MS = 20000;
/** The wait before the CLI's listing is read again for the new name: doubled each time from the first to the last. */
const CONFIRM_POLL_MS = 500;
const CONFIRM_POLL_MAX_MS = 4000;

const isJob = (row) => row.kind === 'background' && ids.isJobId(row.id);
/** A card or dialog waits: whatever is typed could answer it. `state: blocked` alone is the normal idle job (input-channel.js). */
const needsAnswer = (row) => Boolean(row.waitingFor) || row.status === 'waiting';
const isLive = (row) => Boolean(model.hasPid(row) || row.inPanel || row.inOtherWindow);
/** A job without a process that the CLI still counts as working (a restart, or a loop between two turns): waking it would cut in. */
const stillWorking = (row) => model.isIdleWorking(row) || model.stateOf(row) === 'working';

/** The route for a rename, from every listed row of the session: `type`, `wake`, `write`, `hold` or `defer`. O(rows). */
function routeOf(rows) {
  const jobs = rows.filter(isJob);
  const running = jobs.filter(model.hasPid);
  if (running.length) return running.some((r) => !needsAnswer(r)) ? 'type' : 'defer';
  if (rows.some(isLive)) return 'hold';
  if (jobs.some((r) => needsAnswer(r) || stillWorking(r))) return 'defer';
  return jobs.length ? 'wake' : 'write';
}

/** Whether the session is only idle jobs: they can be stopped and woken without cutting into work or forking beside another process. O(rows). */
const idleAlone = (rows) => rows.some(isJob)
  && rows.every((r) => (isJob(r) ? !r.inPanel && !r.inOtherWindow && !needsAnswer(r) && !stillWorking(r) : !isLive(r)));

/** What one listed row is known by from one listing to the next. */
const rowKey = (row) => row.id || `pid:${row.pid}`;

/** Whether `row` is listed under the pending name. */
const showsName = (row, entry) => row.name === text.cleanDisplay(entry.name);

/** The rows listed under a name that is neither the one they had when the rename was asked nor one of Familiar's. O(rows + names). */
function renamedSince(rows, entry) {
  const ours = new Set([entry.name, ...entry.own].map((n) => text.cleanDisplay(n)));
  return rows.filter((r) => {
    const was = entry.listed[rowKey(r)];
    const is = r.name && text.cleanDisplay(r.name);
    return Boolean(was && is) && is !== was && !ours.has(is);
  });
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

/** The last title written from byte `from` on, for one that lies further back than currentTitle reads. O(bytes after `from`). */
async function titleSince(file, from) {
  let title;
  for await (const line of readLines(file, { start: from })) {
    const found = line.includes('"custom-title"') ? titlesFromChunk(line).customTitle : undefined;
    if (found !== undefined) title = found;
  }
  return title === undefined ? undefined : text.cleanDisplay(title);
}

/** Whether background job `id` is listed under a name the CLI made up itself: its state file says `nameSource: "auto"`, and `user` after a `/rename`. */
async function nameIsAuto(configDir, id) {
  const read = await readJobState(configDir, id);
  return Boolean(read && read.job) && read.job.nameSource === 'auto';
}

/**
 * Append the title records of `name` to transcript `file`, in one write: an append never changes what another process wrote and starts no process. A link
 * is not followed. A last line without a newline is closed first, unless a process may still be writing it (`live`): then nothing is written and the result
 * is false. O(length of the name).
 */
async function writeTitle(file, sessionId, name, { live = false } = {}) {
  const { O_RDWR, O_APPEND, O_NOFOLLOW = 0 } = fs.constants;
  const handle = await fs.promises.open(file, O_RDWR | O_APPEND | O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('the conversation file is not a plain file');
    const last = Buffer.alloc(1);
    if (stat.size) await handle.read(last, 0, 1, stat.size - 1);
    const open = stat.size > 0 && last[0] !== 0x0a;
    if (open && live) return false;
    const records = [{ type: 'custom-title', customTitle: name, sessionId }, { type: 'agent-name', agentName: name, sessionId }];
    await handle.write(`${open ? '\n' : ''}${records.map((r) => JSON.stringify(r)).join('\n')}\n`);
    return true;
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
   * `changed()` redraws; `applied(name)`, `replaced(name)` (a newer name is kept instead) and `failed(error)` tell the user. `autoNamed(jobId)` resolves
   * whether the CLI named that job itself, `tabTitles()` are the titles of this window's chat tabs, `stopped()` says the window is going away; `sleep`
   * and `now` are test seams.
   */
  constructor({ memento, rows, locate, send, wake, lock, ready = () => true, changed = () => {}, applied = () => {}, failed = () => {},
    replaced = () => {}, autoNamed = async () => false, tabTitles = () => [], stopped = () => false, sleep, now = Date.now, confirmMs = CONFIRM_MS }) {
    this.memento = memento;
    this.deps = { rows, locate, send, wake, lock, ready, changed, applied, failed, replaced, autoNamed, tabTitles, stopped, sleep };
    this.now = now;
    this.confirmMs = confirmMs;
    this.busy = new Set();
    /** Session id -> the rows' signature at the last try: nothing is tried twice for one state. */
    this.tried = new Map();
    /** The stamp of the last rename saved here: each one is its own, also within one millisecond. */
    this.stamp = 0;
  }

  get(sessionId) {
    return this.memento.get(KEY_PREFIX + sessionId);
  }

  /** The sessions with a name not yet applied. O(keys of the extension). */
  pending() {
    return this.memento.keys().filter((k) => k.startsWith(KEY_PREFIX) && this.memento.get(k)).map((k) => k.slice(KEY_PREFIX.length));
  }

  /** `rows` with the pending names in place of the listed ones. A session a chat tab is titled after keeps its listed name: tabs are found by it. O(keys + rows + tabs). */
  overlay(rows) {
    const names = new Map(this.pending().map((id) => [id, text.cleanDisplay(this.get(id).name)]));
    if (!names.size) return rows;
    const titles = new Set(this.deps.tabTitles());
    const tabbed = new Set(rows.filter((r) => titles.has(r.name)).map((r) => r.sessionId));
    return rows.map((r) => (names.has(r.sessionId) && !tabbed.has(r.sessionId) && r.name !== names.get(r.sessionId) ? { ...r, name: names.get(r.sessionId) } : r));
  }

  /** Put `next` in place of the pending `entry` (none drops it), unless a rename saved meanwhile has taken that place: it is neither dropped nor overwritten. */
  async settle(sessionId, entry, next) {
    const current = this.get(sessionId);
    if (!current || current.at !== entry.at) return;
    if (!next) this.tried.delete(sessionId);
    await this.memento.update(KEY_PREFIX + sessionId, next);
    if (!next) this.deps.changed();
  }

  /** The user's rename of `session` to the clean one-line `name`. Resolves `done`, `replaced` (a newer name is kept), `gone` (no such session any more), or how it waits: `hold`, `defer`, `pending` or `busy`. */
  async request(session, name) {
    const { sessionId, cwd } = session;
    if (!ids.isSessionId(sessionId)) throw new Error('the session has no valid id');
    const rows = await this.deps.rows(sessionId).catch(() => []);
    const file = await this.deps.locate(sessionId, cwd);
    const title = file && await currentTitle(file);
    const from = file ? (await fs.promises.stat(file)).size : 0;
    const earlier = this.get(sessionId) || { own: [], known: [] };
    const clean = (names) => [...new Set(names.filter(Boolean).map((n) => text.cleanDisplay(n)))];
    this.stamp = Math.max(this.now(), this.stamp + 1);
    await this.memento.update(KEY_PREFIX + sessionId, {
      name, cwd, at: this.stamp, from,
      // Whether the job had no process already: only then may a later try start one.
      asleep: routeOf(rows) === 'wake',
      // The names the session has had: a title that is none of these was set by someone else, later, and theirs wins.
      known: clean([title, session.name, ...rows.map((r) => r.name), earlier.name, ...earlier.known]),
      // The names a row may still move to by itself (the title, and what Familiar is applying), and each row's listed name now: any other listed name later is someone's rename.
      own: clean([title, earlier.name, ...earlier.own]),
      listed: Object.fromEntries(rows.filter((r) => r.name).map((r) => [rowKey(r), text.cleanDisplay(r.name)])),
    });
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
      const entry = this.get(id);
      if (this.tried.get(id) === signatureOf(mine) || (this.isGiven(entry) && !mine.some((r) => showsName(r, entry)))) continue;
      const { name } = entry;
      const outcome = await this.apply(id).catch((e) => this.deps.failed(e));
      if (outcome === 'done') this.deps.applied(name);
      else if (outcome === 'replaced') this.deps.replaced(name);
    }
  }

  /** Whether a name was given to the CLI and no listing has shown it yet: the listing decides whether it is tried again. O(keys). */
  isConfirming() {
    return this.pending().some((id) => this.get(id).given !== undefined);
  }

  /** Whether the CLI was given the name less than `confirmMs` ago (a clock set back does not make that last longer). */
  isGiven(entry) {
    return entry.given !== undefined && Math.abs(this.now() - entry.given) < this.confirmMs;
  }

  /** One try at a time per session, in one window at a time; a newer name that arrived meanwhile is tried right after, and this one is `replaced`. */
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
          // Saved before the release: the next holder of the lock, also in another window, waits for the name to show instead of giving it again.
          if (outcome.confirm) await this.settle(sessionId, outcome.confirm, { ...outcome.confirm, given: this.now() });
        } finally {
          await release();
        }
      }
      // The CLI has the name: showing it can take a while, and a Delete or a hand-off must not be refused meanwhile.
      if (outcome.confirm) outcome = await this.confirm(sessionId, outcome.confirm);
    } finally {
      this.busy.delete(sessionId);
    }
    const now = this.get(sessionId);
    if (!now || !started || now.at === started.at) return outcome;
    await this.apply(sessionId);
    return 'replaced';
  }

  /** What the CLI shows now: the listing's rows, the transcript's title, and whether they show the pending name. */
  async look(sessionId, entry) {
    const rows = await this.deps.rows(sessionId).catch(() => undefined);
    const file = await this.deps.locate(sessionId, entry.cwd);
    let title = file ? await currentTitle(file).catch(() => undefined) : undefined;
    if (file && title === undefined) title = await titleSince(file, entry.from).catch(() => undefined);
    const name = text.cleanDisplay(entry.name);
    const listed = rows || [];
    const shown = listed.some((r) => isJob(r) && r.name === name)
      || (listed.length > 0 && listed.every((r) => r.name === name))
      // The CLI's own record of `/rename`, unless Familiar wrote it.
      || (listed.some(isJob) && !entry.written && title === name);
    // A title nobody had yet, or a listed name that changed: a later rename, also back to an earlier name or further back than the title is read.
    const replaced = (title !== undefined && title !== name && !entry.known.includes(title)) || await this.renamedBySomeone(renamedSince(listed, entry));
    return { rows, file, title, name, shown, replaced };
  }

  /** Whether one of the renamed `rows` was renamed by someone: a name the CLI gave a job itself is nobody's rename. O(rows). */
  async renamedBySomeone(rows) {
    for (const r of rows) if (!isJob(r) || !await this.deps.autoNamed(r.id)) return true;
    return false;
  }

  /** One try under the session's lock: its outcome, or `{ confirm }` with the entry whose name the CLI was given and still has to show. */
  async step(sessionId) {
    const entry = this.get(sessionId);
    if (!entry) return 'done';
    const seen = await this.look(sessionId, entry);
    const gone = Boolean(seen.rows) && !seen.rows.length && !seen.file;
    if (seen.shown || seen.replaced || gone) {
      await this.settle(sessionId, entry);
      if (gone) return 'gone';
      return seen.shown ? 'done' : 'replaced';
    }
    if (this.isGiven(entry)) return 'pending';
    // With no listing nothing is known about the processes: only the append is safe then.
    const route = seen.rows ? routeOf(seen.rows) : 'hold';
    if (seen.rows) this.tried.set(sessionId, signatureOf(seen.rows));
    if (route === 'write') {
      await this.write(seen.file, sessionId, entry);
      await this.settle(sessionId, entry);
      return 'done';
    }
    const ended = route === 'wake' && !entry.asleep;
    if (route === 'hold' || ended) {
      if (seen.file && !(entry.written && seen.title === seen.name)) {
        if (await this.write(seen.file, sessionId, entry, { live: !ended })) await this.settle(sessionId, entry, { ...entry, written: true });
        // The last line is still being written: look again at the next listing, changed or not.
        else this.tried.delete(sessionId);
      }
      return 'hold';
    }
    if (route === 'defer' || !this.deps.ready()) return 'defer';
    const wake = (rows) => this.orDrop(sessionId, entry, () => this.deps.wake({ sessionId, cwd: entry.cwd, name: entry.name, rows }));
    if (route === 'wake') return await wake(seen.rows) ? { confirm: entry } : 'defer';
    const sent = await this.deps.send(sessionId, `/rename ${entry.name}`);
    if (sent.status === 'sent' || sent.status === 'queued' || sent.wrote) return { confirm: entry };
    // The job could not be typed into at all: it is woken instead only when a fresh listing shows nothing but idle jobs.
    const rows = sent.status === 'failed' ? await this.deps.rows(sessionId).catch(() => []) : [];
    return idleAlone(rows) && await wake(rows) ? { confirm: entry } : 'defer';
  }

  /** writeTitle for the pending `entry`. */
  write(file, sessionId, entry, options) {
    return this.orDrop(sessionId, entry, () => writeTitle(file, sessionId, entry.name, options));
  }

  /** `apply()` for the pending `entry`. A name that could not be applied is not shown as if it had been, nor tried again: it is dropped and the error goes to the caller. */
  async orDrop(sessionId, entry, apply) {
    try {
      return await apply();
    } catch (e) {
      await this.settle(sessionId, entry);
      throw e;
    }
  }

  /** Wait for the CLI to show the name; `pending` when it has not within `confirmMs` (it is looked for again when the session changes) or a newer one took over. Reads only, so it holds no lock: O(log(confirmMs)) listings, then one per CONFIRM_POLL_MAX_MS. */
  async confirm(sessionId, entry) {
    const end = this.now() + this.confirmMs;
    for (let wait = CONFIRM_POLL_MS; ; wait = Math.min(wait * 2, CONFIRM_POLL_MAX_MS)) {
      const current = this.get(sessionId);
      if (!current) return 'done';
      if (current.at !== entry.at) return 'pending';
      const seen = await this.look(sessionId, current);
      if (seen.shown) {
        await this.settle(sessionId, current);
        return 'done';
      }
      if (this.now() >= end || this.deps.stopped()) return 'pending';
      await this.deps.sleep(wait);
    }
  }
}

module.exports = { SessionRenames, routeOf, writeTitle, currentTitle, nameIsAuto, KEY_PREFIX };
