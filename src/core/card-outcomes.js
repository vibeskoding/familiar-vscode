'use strict';
// How each plan of a session was answered, as far as Familiar knows it (no `vscode` import): by a card of Familiar, and into which mode, or
// by another hook while Familiar's own request waited (core/decided-calls.js saw the CLI record a hook's decision). The transcript keeps
// neither, and a hook decision there looks the same whether it was Familiar's card or not, so the row of a plan reads both. One file per
// session, shared by every window (append only; a line is small enough to be written whole). No plan text and no feedback is kept, only
// the plan's key (core/plan-review.js). A card's answer always wins over a "hook" line: it is written before the decision, so a window
// that sees the CLI's record finds it. Complexity: O(lines of one session) per read and lookup.
const nodeFs = require('fs');
const path = require('path');
const ids = require('./ids');

/** Records of a session nobody touched for this long are removed. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** The most of one session's file that is read (its end): thousands of answers. */
const READ_BYTES = 1024 * 1024;
/** Clock room between a record and the transcript's times of the call. */
const SLACK_MS = 5000;

const isRecord = (value) => value !== null && typeof value === 'object' && typeof value.plan === 'string' && Number.isFinite(value.at) && (value.by === 'you' || value.by === 'hook');

class PlanOutcomes {
  constructor({ dir, now = Date.now, fs = nodeFs }) {
    this.dir = dir;
    this.now = now;
    this.fs = fs;
    /** Session id to `{ stamp, records, withdrawn }`. */
    this.sessions = new Map();
  }

  fileOf(sessionId) {
    return ids.isSessionId(sessionId) ? path.join(this.dir, `${sessionId.toLowerCase()}.jsonl`) : undefined;
  }

  /** Keep `{ plan, by, how?, mode?, edited?, asked?, call?, ref? }`. Never rejects: without a record the row just says less. */
  add(sessionId, record) {
    return this.write(sessionId, { ...record, at: this.now() });
  }

  /** The answer `ref` was not delivered: it says nothing any more. */
  withdraw(sessionId, ref) {
    return this.write(sessionId, { void: ref });
  }

  async write(sessionId, line) {
    const file = this.fileOf(sessionId);
    if (!file) return;
    this.note(this.held(sessionId), line);
    try {
      await this.fs.promises.mkdir(this.dir, { recursive: true, mode: 0o700 });
      await this.fs.promises.appendFile(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
    } catch {
      // Not writable: the record lives as long as this window.
    }
  }

  held(sessionId) {
    const key = String(sessionId).toLowerCase();
    let found = this.sessions.get(key);
    if (!found) this.sessions.set(key, (found = { stamp: '', records: [], withdrawn: new Set() }));
    return found;
  }

  note(session, line) {
    if (line && typeof line.void === 'string') session.withdrawn.add(line.void);
    else if (isRecord(line)) session.records.push(line);
  }

  /** Read what other windows wrote since the last read. Never rejects. */
  async load(sessionId) {
    const file = this.fileOf(sessionId);
    if (!file) return;
    let handle;
    try {
      handle = await this.fs.promises.open(file, 'r');
      const { size, mtimeMs } = await handle.stat();
      const session = this.held(sessionId);
      const stamp = `${size}:${mtimeMs}`;
      if (stamp === session.stamp) return;
      const buf = Buffer.alloc(Math.min(size, READ_BYTES));
      const { bytesRead } = await handle.read(buf, 0, buf.length, size - buf.length);
      Object.assign(session, { stamp, records: [], withdrawn: new Set() });
      for (const line of buf.toString('utf8', 0, bytesRead).split('\n')) {
        try {
          this.note(session, JSON.parse(line));
        } catch {
          // An empty or torn line.
        }
      }
    } catch {
      // No file yet.
    } finally {
      if (handle) await handle.close().catch(() => undefined);
    }
  }

  /**
   * The record of one call of the transcript, `use` being `{ call, plan, from, to? }` (its id, the key of the plan it asked about, and the
   * times of the call and of its result): the card's answer when there is one, else the hook's. Records are matched by the call id, or by the
   * plan and the time, since a request names no call. `{ by, mode?, edited?, asked? }`, or undefined.
   */
  find(sessionId, use) {
    const session = this.sessions.get(String(sessionId).toLowerCase());
    if (!session || !use) return undefined;
    const fits = (r) => (r.call !== undefined && r.call === use.call)
      || (r.plan === use.plan && (!use.from || r.at >= use.from - SLACK_MS) && (!use.to || r.at <= use.to + SLACK_MS));
    const found = session.records.filter((r) => !session.withdrawn.has(r.ref) && fits(r));
    const record = found.filter((r) => r.by === 'you').pop() || found.pop();
    if (!record) return undefined;
    const { by, mode, edited, asked } = record;
    return { by, ...(mode ? { mode } : {}), ...(edited ? { edited } : {}), ...(asked ? { asked: true } : {}) };
  }

  /** Remove the files of sessions nobody answered a plan of for KEEP_MS. Never rejects. */
  async sweep() {
    let names = [];
    try {
      names = await this.fs.promises.readdir(this.dir);
    } catch {
      return;
    }
    for (const name of names) {
      const file = path.join(this.dir, name);
      try {
        if (name.endsWith('.jsonl') && this.now() - (await this.fs.promises.lstat(file)).mtimeMs > KEEP_MS) await this.fs.promises.unlink(file);
      } catch {
        // Gone already: nothing to do.
      }
    }
  }
}

module.exports = { PlanOutcomes, KEEP_MS, SLACK_MS };
