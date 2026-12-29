'use strict';
// A rewind that the transcript does not tell yet (core/rewound.js): one made in the session's terminal is read from its screen, one made in the panel is
// told by panel-rewind.js. Either way the list is cut in the session's one index (TranscriptSession), so the chat, History, the digest, the bookmarks and
// the client's copy of the chat follow together. The screen is looked at once each time the session became idle later than its newest record, which is
// what closing a dialog leaves behind; never while it works or waits, and nothing is ever typed. Only a background job has a screen Familiar can read.
// A cut is remembered with the session's process: it survives Reload Window, and ends when that process no longer holds the session (it ended, or went to
// another session with `/clear`), because the CLI has the messages again when it opens the session next.
const { Terminal } = require('@xterm/headless');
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
/** A session file that is being written says nothing for a moment: it is read again after this long before that is believed. */
const REREAD_MS = 100;
/** The kind of a background job in its session file. */
const JOB_KIND = 'bg';

class RewoundWatch {
  /**
   * `transcripts` (PanelTranscripts), `files` (SessionFiles), `input` (PanelInput: `rewindSupported()`, `claudePath()`), `memento` (of the workspace),
   * `life`. Test seam: `look(job)` (what the screen of `{ jobId, pid }` shows, as `readRewound`).
   */
  constructor({ transcripts, files, input, memento, life, look }) {
    Object.assign(this, { transcripts, files, input, memento, life });
    this.look = look || ((job) => screenLook(input, job));
  }

  cuts() {
    return (this.memento && this.memento.get(CUTS_KEY)) || {};
  }

  /** Remember `cut` of the session (undefined: forget it). O(cuts). */
  remember(sessionId, cut) {
    const { [sessionId]: before, ...others } = this.cuts();
    if (!this.memento || (!cut && !before)) return;
    Promise.resolve(this.memento.update(CUTS_KEY, cut ? { ...others, [sessionId]: cut } : others)).catch(NOOP);
  }

  /** Whether `cut` is still the one remembered: another may have been made during a wait. */
  isKept(sessionId, cut) {
    const now = this.cuts()[sessionId];
    return Boolean(now) && now.uuid === cut.uuid && now.pid === cut.pid;
  }

  /** Whether the process that made `cut` still has the session open; its id alone says nothing (it may hold another session, or be a later process). */
  async holds(sessionId, { pid }) {
    let file = await this.files.read(`${pid}.json`);
    if (!file) {
      await this.life.sleep(REREAD_MS);
      // At deactivation nothing is known, and the cut is for the next window.
      if (this.life.disposed) return true;
      file = await this.files.read(`${pid}.json`);
    }
    return Boolean(file) && file.sessionId === sessionId.toLowerCase() && this.files.isAlive(pid);
  }

  /**
   * Before the page gets the list of `tx`: cut it again after a reload or a new reading of the file, while nothing was said since. A list that holds
   * only the end of the file may not reach back to the cut, which then waits for the whole one.
   */
  async beforeInit({ state: { sessionId } }, { session, partial }) {
    const cut = this.cuts()[sessionId];
    if (!cut || !session.index.records) return;
    const isHeld = await this.holds(sessionId, cut);
    if (!this.isKept(sessionId, cut)) return;
    if (!isHeld) await session.uncut();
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

  /** A session file changed: look at every tab, and forget the cuts of sessions without one that were left meanwhile. */
  checkAll(entries) {
    const open = [...entries];
    for (const entry of open) this.check(entry).catch(NOOP);
    const shown = new Set(open.map((entry) => entry.state.sessionId));
    for (const sessionId of Object.keys(this.cuts())) if (!shown.has(sessionId)) this.forgetLeft(sessionId).catch(NOOP);
  }

  /** Forget the cut of a session its process has left. True when it did. */
  async forgetLeft(sessionId) {
    const cut = this.cuts()[sessionId];
    if (!cut || await this.holds(sessionId, cut) || !this.isKept(sessionId, cut)) return false;
    this.remember(sessionId);
    return true;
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
      if (entry.looks === looks) entry.looks = undefined;
      return;
    }
    const { tx } = entry;
    const seen = await this.look(job);
    if (!seen) looks.left = job.left - 1;
    const found = seen && await findRewound(tx.session, seen);
    if (entry.tx === tx && this.isReady(entry)) {
      if (found) await this.apply(entry, found, job.pid);
      return;
    }
    // The tab was hidden meanwhile: it is looked at again when it shows, or now when it already does with a new list.
    if (entry.looks === looks) entry.looks = undefined;
    await this.check(entry);
  }

  /** The process that rewound left the session before its next prompt: the CLI has the messages again. */
  async endCut(entry) {
    const { state: { sessionId }, tx } = entry;
    if (await this.forgetLeft(sessionId) && await tx.session.uncut()) await this.transcripts.sendInit(entry, tx);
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
