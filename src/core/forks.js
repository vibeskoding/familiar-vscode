'use strict';
// Forks that carry no `forkedFrom` mark (no `vscode` import). Besides Rewind and /branch, which mark their copies, Claude Code
// also continues a conversation in a new session id by copying the records, rewriting their session id and leaving no mark
// (seen on real transcripts, CLI 2.1.330 to 2.1.353). What such a copy shares with its source is the first message's `uuid`;
// the source is the file created first. A continuation after a compaction shares records too and is not a fork (continuation.js).
const fs = require('fs');
const path = require('path');
const host = require('./host');
const ids = require('./ids');
const { compactHeadOf } = require('./continuation');
const { mapLimit } = require('./util');

const TRANSCRIPT_EXT = '.jsonl';
const HEAD_CONCURRENCY = 8;
const MAX_SIBLINGS = 5000;

/** The `uuid` of the first user or assistant record of a transcript head, else undefined. Only lines that mention a uuid are parsed. O(head). */
function firstMessageOf(head) {
  for (const line of String(head || '').split('\n')) {
    if (!line.includes('"uuid"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o && (o.type === 'user' || o.type === 'assistant') && ids.isSessionId(o.uuid)) return o.uuid;
  }
  return undefined;
}

/**
 * `rows` with `copiedFrom` (the source's session id) on each row whose first message is that of a row created before it. Rows are
 * `{ sessionId, firstMessage, bornAt, compactHead }`; a row without a creation time (a file system that keeps none) is neither a
 * copy nor a source, and a compaction continuation is not a copy. O(rows) time and space.
 */
function markCopies(rows) {
  const comparable = (r) => Boolean(r.firstMessage) && r.bornAt > 0;
  const source = new Map();
  for (const r of rows) {
    const seen = comparable(r) && source.get(r.firstMessage);
    if (comparable(r) && (!seen || r.bornAt < seen.bornAt)) source.set(r.firstMessage, r);
  }
  return rows.map((r) => {
    const first = comparable(r) && !r.compactHead && source.get(r.firstMessage);
    return first && first.bornAt < r.bornAt && first.sessionId !== r.sessionId ? { ...r, copiedFrom: first.sessionId } : r;
  });
}

/** Finds the source of one transcript among the transcripts beside it, for a caller that lists no transcripts of its own. */
class CopyFinder {
  constructor() {
    /** file -> what `markCopies` needs of it; the head of a transcript never changes, so a file with a message is read once. */
    this.files = new Map();
  }

  async factsOf(file) {
    let facts = this.files.get(file);
    if (facts) return facts;
    const st = await fs.promises.lstat(file).catch(() => undefined);
    if (!st || !st.isFile()) return undefined;
    const head = await host.readHead(file, host.HEAD_BYTES).catch(() => '');
    facts = { sessionId: path.basename(file, TRANSCRIPT_EXT), firstMessage: firstMessageOf(head), bornAt: st.birthtimeMs, compactHead: compactHeadOf(head) };
    if (facts.firstMessage) this.files.set(file, facts);
    return facts;
  }

  /**
   * The session id `file` was copied from, else undefined. O(files of the folder) on a map for files seen before, plus one
   * bounded head read for each new one; at most 5,000 files of a folder are looked at.
   */
  async sourceOf(file) {
    const own = await this.factsOf(file);
    if (!own || !own.firstMessage || own.compactHead) return undefined;
    const dir = path.dirname(file);
    const names = (await fs.promises.readdir(dir).catch(() => [])).filter((n) => n.endsWith(TRANSCRIPT_EXT)).slice(0, MAX_SIBLINGS);
    const beside = await mapLimit(names.filter((n) => path.join(dir, n) !== file), HEAD_CONCURRENCY, (n) => this.factsOf(path.join(dir, n)));
    return markCopies([...beside.filter(Boolean), own]).at(-1).copiedFrom;
  }
}

module.exports = { firstMessageOf, markCopies, CopyFinder };
