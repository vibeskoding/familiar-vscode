'use strict';
// Forks that carry no `forkedFrom` mark (no `vscode` import). Besides Rewind and /branch, which mark their copies, Claude Code
// also continues a conversation in a new session id by copying the records, rewriting their session id and leaving no mark
// (seen on real transcripts, CLI 2.1.330 to 2.1.353). What such a copy shares with its source is the first message's `uuid`;
// the source is the file created first. A continuation after a compaction shares records too and is not a fork (continuation.js).
// A fork made with `claude -p --resume <id> --fork-session "/rename ..."` (fork-session.js, and Familiar on the phone) copies the marks of its
// source as well: a fork of a /branch copy S of P says it was forked from P (seen on CLI 2.1.357, 2026-12-30). It is a copy of S and replaces nobody.
const fs = require('fs');
const path = require('path');
const host = require('./host');
const ids = require('./ids');
const { compactHeadOf } = require('./continuation');
const { mapLimit } = require('./util');

const TRANSCRIPT_EXT = '.jsonl';
const HEAD_CONCURRENCY = 8;
const MAX_SIBLINGS = 5000;
const MAX_FORK_PARENTS = 8;
const RENAME = '/rename ';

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
 * Session ids a chunk's records say they were forked from (`"forkedFrom":{"sessionId":"<id>"}`: Rewind in the chat panel, or a
 * fork, copies the earlier records into a NEW session and marks each with its origin), distinct, in order of appearance, at
 * most 8; `self` (the transcript's own id) and anything that is not a session id are left out. Only lines that mention the key
 * are parsed. O(chunk) time, O(1) extra space.
 */
function forkParentsIn(chunk, self, found = []) {
  for (const line of String(chunk || '').split('\n')) {
    if (found.length >= MAX_FORK_PARENTS) break;
    if (!line.includes('"forkedFrom"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const id = o && o.forkedFrom && o.forkedFrom.sessionId;
    if (ids.isSessionId(id) && id !== self && !found.includes(id)) found.push(id);
  }
  return found;
}

/** True for the transcript head of a print-mode fork: the first thing queued in it is a `/rename`, before any message. O(head). */
function isSavedFork(head) {
  for (const line of String(head || '').split('\n')) {
    if (!line.includes('"queue-operation"') && !line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o && (o.type === 'user' || o.type === 'assistant')) return false;
    if (o && o.type === 'queue-operation' && o.operation === 'enqueue') return typeof o.content === 'string' && o.content.startsWith(RENAME);
  }
  return false;
}

/** Whose copy a transcript with the fork parents `marks` says it is: its own (`forkedFrom`), or, for a print-mode fork, its source's (`inherited`). */
const lineageOf = (marks, savedFork) => (savedFork ? { forkedFrom: [], inherited: marks } : { forkedFrom: marks });

/**
 * `rows` with `copiedFrom` (the source's session id) on each row whose first message is that of a row created before it. Rows are
 * `{ sessionId, firstMessage, bornAt, compactHead, forkedFrom, inherited }`; a row without a creation time (a file system that keeps none) is
 * neither a copy nor a source, and a compaction continuation is not a copy. A row with `inherited` marks is a copy of the first row that has the
 * same marks; when that one is gone, of the session they name. O(rows) time and space.
 */
function markCopies(rows) {
  const comparable = (r) => Boolean(r.firstMessage) && r.bornAt > 0;
  const branchOf = (r) => [r.firstMessage, ...(r.inherited || r.forkedFrom || [])].join(' ');
  const source = new Map();
  for (const r of rows.filter(comparable)) {
    for (const key of new Set([r.firstMessage, branchOf(r)])) {
      const seen = source.get(key);
      if (!seen || r.bornAt < seen.bornAt) source.set(key, r);
    }
  }
  return rows.map((r) => {
    const inherited = r.inherited || [];
    const first = comparable(r) && !r.compactHead && source.get(inherited.length ? branchOf(r) : r.firstMessage);
    const copiedFrom = first && first.bornAt < r.bornAt && first.sessionId !== r.sessionId ? first.sessionId : inherited.at(-1);
    return copiedFrom ? { ...r, copiedFrom } : r;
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
    const sessionId = path.basename(file, TRANSCRIPT_EXT);
    facts = { sessionId, firstMessage: firstMessageOf(head), bornAt: st.birthtimeMs, compactHead: compactHeadOf(head), ...lineageOf(forkParentsIn(head, sessionId), isSavedFork(head)) };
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

module.exports = { firstMessageOf, forkParentsIn, isSavedFork, lineageOf, markCopies, CopyFinder };
