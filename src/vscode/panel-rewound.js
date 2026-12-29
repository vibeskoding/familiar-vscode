'use strict';
// A rewind that the transcript does not tell yet (core/rewound.js): one made in the session's terminal is read from its screen, one made in the panel is
// told by panel-rewind.js. Either way the list is cut in the session's one index (TranscriptSession), so the chat, History, the digest, the bookmarks and
// the client's copy of the chat follow together. The screen is looked at once each time the session became idle later than its newest record, which is
// what closing a dialog leaves behind; never while it works or waits, and nothing is ever typed. Only a background job has a screen Familiar can read.
// A cut is remembered with the session's process: it survives Reload Window, and ends with that process, because the CLI then has the messages again.
const { Terminal } = require('@xterm/headless');
const host = require('../core/host');
const ids = require('../core/ids');
const { readRewound, findRewound } = require('../core/rewound');
const { sessionScreen } = require('../core/session-screen');
const { isTrusted } = require('./cli');
const { NOOP } = require('./lifecycle');

const CUTS_KEY = 'familiar.rewound';
/** A turn writes its last record and its idle status within a few milliseconds (measured 4 ms); a dialog takes longer than this. */
const AFTER_RECORD_MS = 1000;
/** The CLI writes the status some 20 ms after the key and draws the rewound conversation right after it. */
const DRAWN_MS = 300;
/** A screen that could not be read (a loaded machine) is looked at again at the next change of a session file, at most this often in all. */
const MAX_LOOKS = 3;
/** The kind of a background job in its session file. */
const JOB_KIND = 'bg';

class RewoundWatch {
  /**
   * `transcripts` (PanelTranscripts), `files` (SessionFiles), `input` (PanelInput: `rewindSupported()`, `claudePath()`), `memento` (of the workspace),
   * `life`. Test seams: `look(job)` (what the screen of `{ jobId, pid }` shows, as `readRewound`), `isAlive(pid)`.
   */
  constructor({ transcripts, files, input, memento, life, look, isAlive = host.alive }) {
    Object.assign(this, { transcripts, files, input, memento, life, isAlive });
    this.look = look || ((job) => screenLook(input, job));
  }

  cuts() {
    return (this.memento && this.memento.get(CUTS_KEY)) || {};
  }

  /** Remember `cut` of the session (undefined: forget it); the cuts of processes that ended go too. O(cuts). */
  remember(sessionId, cut) {
    const cuts = this.cuts();
    if (!this.memento || (!cut && !cuts[sessionId])) return;
    const kept = Object.entries({ ...cuts, [sessionId]: cut }).filter(([, held]) => held && this.isAlive(held.pid));
    Promise.resolve(this.memento.update(CUTS_KEY, Object.fromEntries(kept))).catch(NOOP);
  }

  /**
   * Before the page gets the list of `tx`: cut it again after a reload or a new reading of the file, while nothing was said since. A list that holds
   * only the end of the file may not reach back to the cut, which then waits for the whole one.
   */
  async beforeInit({ state: { sessionId } }, { session, partial }) {
    const cut = this.cuts()[sessionId];
    if (!cut || !session.index.records) return;
    if (!this.isAlive(cut.pid)) await session.uncut();
    else if (session.index.cut || await session.cutBefore(cut.uuid, cut.last) || partial) return;
    this.remember(sessionId);
  }

  /** The conversation of `entry` now ends before the record `uuid`: every view of it follows. False when it had moved on since `last`. */
  async apply(entry, { uuid, last = entry.tx.session.index.lastUuid() }, pid) {
    const { tx, state: { sessionId } } = entry;
    // A second rewind further back: the file still ends with what the first one left out.
    const first = tx.session.index.cut && this.cuts()[sessionId];
    if (!await tx.session.cutBefore(uuid, last)) return false;
    const by = pid || ((await this.files.filesOf(sessionId))[0] || {}).pid;
    if (by) this.remember(sessionId, { uuid, last: first ? first.last : last, pid: by });
    await this.transcripts.sendInit(entry, tx);
    return true;
  }

  isReady(entry) {
    return !entry.disposed && entry.ready && !entry.rewinding && Boolean(entry.tx && entry.tx.inited && !entry.tx.partial);
  }

  /** Look at every tab: a session file changed. */
  checkAll(entries) {
    for (const entry of entries) this.check(entry).catch(NOOP);
  }

  /** Follow what the session of `entry` did since its newest record. O(1) stats, and one look at the screen after each dialog. */
  async check(entry) {
    if (!entry.state.sessionId || !this.isReady(entry)) return;
    await this.endCut(entry);
    const job = await this.jobAfterDialog(entry);
    if (!job) return;
    // Claimed before the wait: another change of the folder must not start a second look.
    const looks = { at: job.at, left: 0 };
    entry.looks = looks;
    await this.life.sleep(Math.max(0, job.since + DRAWN_MS - Date.now()));
    if (this.life.disposed) return;
    if (!this.isReady(entry)) {
      entry.looks = undefined;
      return;
    }
    const { tx } = entry;
    const seen = await this.look(job);
    if (!seen) looks.left = job.left - 1;
    const found = seen && await findRewound(tx.session, seen);
    if (found && entry.tx === tx && this.isReady(entry)) await this.apply(entry, found, job.pid);
  }

  /** The process that rewound is gone before its next prompt: the CLI has the messages again. */
  async endCut(entry) {
    const { state: { sessionId }, tx } = entry;
    const cut = this.cuts()[sessionId];
    if (!cut || this.isAlive(cut.pid)) return;
    this.remember(sessionId);
    if (await tx.session.uncut()) await this.transcripts.sendInit(entry, tx);
  }

  /**
   * The background job of `entry` as `{ jobId, pid, since, at, left }` when it became idle after its newest record and may still be looked at (`left`
   * times) for that moment `at`, else undefined.
   */
  async jobAfterDialog(entry) {
    const { sessionId, jobId } = entry.state;
    if (!ids.isJobId(jobId) || !isTrusted() || typeof this.input.rewindSupported !== 'function' || !this.input.rewindSupported()) return undefined;
    const file = (await this.files.filesOf(sessionId)).find((f) => f.kind === JOB_KIND);
    if (!file || file.status !== 'idle' || !(file.since > entry.tx.session.index.lastTime() + AFTER_RECORD_MS)) return undefined;
    const at = `${file.pid}:${file.since}`;
    const left = entry.looks && entry.looks.at === at ? entry.looks.left : MAX_LOOKS;
    return left > 0 ? { jobId, pid: file.pid, since: file.since, at, left } : undefined;
  }
}

/** What the screen of the job shows (core/session-screen.js: a read-only attach at the size the session has), or undefined. */
function screenLook(input, { jobId, pid }) {
  const look = sessionScreen({ row: async () => ({ jobId, row: { pid } }), claudePath: () => input.claudePath(), Terminal });
  return look(jobId, () => readRewound).catch(() => undefined);
}

module.exports = { RewoundWatch, CUTS_KEY, AFTER_RECORD_MS, DRAWN_MS };
