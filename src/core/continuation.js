'use strict';
// A conversation that Claude Code continued in a NEW session after compacting it (no `vscode` import). The new transcript
// opens with a copy of the old one's `compact_boundary` record (same `uuid`), and carries no `forkedFrom` mark, so the old
// session would stay listed beside it under the same name. This module finds that link so the old one is shown as superseded.
const fs = require('fs');
const host = require('./host');
const ids = require('./ids');

const CHUNK_BYTES = 1024 * 1024;
const SEARCH_CAP_BYTES = 32 * 1024 * 1024;
const MAX_CANDIDATES = 4;

/**
 * The `uuid` of the first `compact_boundary` record with no parent in a transcript head, else undefined: the record a
 * continued session opens with. Only lines that mention the subtype are parsed. O(head).
 */
function compactHeadOf(head) {
  for (const line of String(head || '').split('\n')) {
    if (!line.includes('"compact_boundary"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o && o.subtype === 'compact_boundary' && o.parentUuid === null && ids.isSessionId(o.uuid)) return o.uuid;
  }
  return undefined;
}

/**
 * True when `file` holds the record `"uuid":"<uuid>"`, read backwards from its end in 1 MiB chunks (the copied boundary lies
 * near the end of the old transcript), at most 32 MiB. O(min(size, 32 MiB)) time, O(1 MiB) space.
 */
async function holdsRecord(file, size, uuid) {
  const needle = `"uuid":"${uuid}"`;
  const stop = Math.max(0, size - SEARCH_CAP_BYTES);
  for (let end = size; end > stop; end -= CHUNK_BYTES) {
    const start = Math.max(stop, end - CHUNK_BYTES);
    // The chunk reaches a needle's length past its end, so a record cut by the chunk edge is still found.
    const chunk = await host.readRange(file, start, Math.min(size, end + needle.length));
    if (chunk.includes(needle)) return true;
  }
  return false;
}

/** Remembers which (new, old) pairs were checked: a found link never changes (transcripts only grow), a miss is kept per old size. */
class ContinuationFinder {
  constructor() {
    this.seen = new Map();
  }

  /**
   * `rows` with `continuedFrom` (the old session id) on each row whose transcript opens with a compaction copied from another
   * listed row of the same folder and title that was active before it. Rows need `{ sessionId, cwd, title, lastActivity, file }`,
   * plus `compactHead` on a row that may continue another. Candidates per row are capped at 4, so the first look costs O(4 x 32 MiB) reads at most, later looks
   * O(1) per pair. O(rows) space for the index.
   */
  async link(rows) {
    const continued = rows.filter((r) => r.compactHead);
    if (!continued.length) return rows;
    const byKey = new Map();
    for (const r of rows) {
      const key = `${r.cwd}\0${r.title}`;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(r);
    }
    const links = new Map();
    for (const child of continued) {
      const candidates = (byKey.get(`${child.cwd}\0${child.title}`) || [])
        .filter((r) => r !== child && r.sessionId !== child.sessionId && r.lastActivity < child.lastActivity)
        .sort((a, b) => b.lastActivity - a.lastActivity)
        .slice(0, MAX_CANDIDATES);
      for (const parent of candidates) {
        if (await this.holds(child, parent)) {
          links.set(child.sessionId, parent.sessionId);
          break;
        }
      }
    }
    this.prune(rows);
    return links.size ? rows.map((r) => (links.has(r.sessionId) ? { ...r, continuedFrom: links.get(r.sessionId) } : r)) : rows;
  }

  async holds(child, parent) {
    const key = `${child.sessionId}>${parent.sessionId}>${child.compactHead}`;
    const hit = this.seen.get(key);
    if (hit && hit.found) return true;
    let found = false;
    let size;
    try {
      // Listed rows carry no size (it would make every growing transcript a changed row), so one stat per uncached pair.
      size = (await fs.promises.stat(parent.file)).size;
      if (hit && hit.size === size) return false;
      found = await holdsRecord(parent.file, size, child.compactHead);
    } catch {
      found = false;
    }
    this.seen.set(key, { found, size });
    return found;
  }

  /** Forget pairs whose new session is no longer listed. */
  prune(rows) {
    const live = new Set(rows.map((r) => r.sessionId));
    for (const key of this.seen.keys()) if (!live.has(key.slice(0, key.indexOf('>')))) this.seen.delete(key);
  }
}

module.exports = { ContinuationFinder, compactHeadOf, holdsRecord };
