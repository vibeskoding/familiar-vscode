'use strict';
// Full-text search over session titles and transcripts (your prompts and Claude's replies; no tool output).
// Pure text helpers are exported for tests; SearchIndex streams transcripts once and re-reads only changed files.
const fs = require('fs');
const { readLines, MAX_LINE_BYTES, mapLimit, yieldToLoop, requireChunkSize } = require('./util');
const display = require('./text');
const { viewText } = require('./message-images');

const MIB = 1024 * 1024;
const DEFAULT_MAX_BYTES = 64 * MIB;
const DEFAULT_MAX_FILE_BYTES = 4 * MIB;
const HARD_MAX_BYTES = 1024 * MIB;
const BYTES_PER_CHAR = 2;
const TAIL_WINDOW_FACTOR = 4;
const COMPACT_AFTER = 1024;
const CLEAN_SENTENCE_CHARS = 10 * 240;
const MAX_SENTENCE = 240;
const HITS_PER_SESSION = 5;
// Files read at once by `gather`, and entries matched between two turns of the event loop by `searchEntriesChunked`. Measured on
// 10,000 transcripts (docs/performance.md): 10,000 reads at once held the loop for about 440 ms, matching all entries in one go for about 310 ms.
const GATHER_CONCURRENCY = 16;
const MATCH_CHUNK = 250;
const COMMAND_ECHO = /^\s*<(command-|local-command|system-reminder)/;

/** Lower case without accents, so `report` finds `Report` and `café` finds `cafe`. */
function normalize(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Query words (normalized, empty ones dropped). */
function tokenize(query) {
  return normalize(query).split(/\s+/).filter(Boolean);
}

/** Sentences of a message: split on line breaks and on `.`, `!`, `?` followed by a space; markdown marks removed. */
function splitSentences(text) {
  return String(text || '')
    .replace(/\*\*|__|`/g, '')
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.replace(/^\s*(?:[#>*-]+|\d+\.|\|)\s*/, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** A sentence without control or bidi characters, cut to MAX_SENTENCE characters with an ellipsis. */
function clip(sentence) {
  const clean = display.cleanDisplay(sentence, CLEAN_SENTENCE_CHARS);
  return clean.length > MAX_SENTENCE ? `${clean.slice(0, MAX_SENTENCE - 1)}…` : clean;
}

/** Sentences of `text` that hold every token; when the tokens are spread over sentences, the one with the first token. */
function matchSentences(text, tokens) {
  const sentences = splitSentences(text);
  const all = sentences.filter((s) => tokens.every((t) => normalize(s).includes(t)));
  if (all.length) return all.map(clip);
  const first = sentences.find((s) => normalize(s).includes(tokens[0]));
  return first ? [clip(first)] : [];
}

/** `{role, text}` of a transcript line that is a real prompt or reply; undefined for tool output, meta and echoes. */
function messageOf(o) {
  if (!o || (o.type !== 'user' && o.type !== 'assistant') || o.isMeta || o.isSidechain) return undefined;
  const c = o.message && o.message.content;
  let text = '';
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) text = c.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
  if (!text.trim() || (o.type === 'user' && COMMAND_ECHO.test(text))) return undefined;
  // Titles are made of the first prompt too: the CLI's wrapper around a long paste is in neither.
  if (o.type === 'user' && text.includes('pasted_content')) text = viewText(text);
  return text.trim() ? { role: o.type === 'user' ? 'you' : 'claude', text } : undefined;
}

/** The result of `entry` for `tokens` (`{ key, hits, count }`), or undefined when a query word is in neither its title nor its messages. O(M * T * L) for M messages. */
function matchEntry(e, tokens) {
  const inTitle = normalize(e.title);
  const msgs = e.messages || [];
  const covered = tokens.every((t) => inTitle.includes(t) || msgs.some((m) => m.lower.includes(t)));
  if (!covered) return undefined;
  const hits = [];
  let count = 0;
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (!tokens.some((t) => m.lower.includes(t))) continue;
    if (!tokens.every((t) => m.lower.includes(t)) && tokens.length > 1) continue;
    count += 1;
    if (hits.length < HITS_PER_SESSION) for (const s of matchSentences(m.text, tokens)) if (hits.length < HITS_PER_SESSION) hits.push({ role: m.role, sentence: s });
  }
  return { key: e.key, hits, count };
}

/** Results with more hits first; equal counts keep the order of the entries (the sort is stable). */
const byCount = (a, b) => b.count - a.count;

/**
 * Search `entries` ({key, title, messages}) for `query`: a session matches when every word appears in its title or its
 * messages. Each result lists up to HITS_PER_SESSION matching sentences, newest message first. Results with more hits
 * come first. O(E * M * T * L) time, E = entries, M = messages per entry, T = query words, L = message length;
 * O(E) space for the result. One synchronous call: 300 ms for 9,000 matching entries, so views use `searchEntriesChunked`.
 */
function searchEntries(entries, query) {
  const tokens = tokenize(query);
  if (!tokens.length) return [];
  return entries.map((e) => matchEntry(e, tokens)).filter(Boolean).sort(byCount);
}

/**
 * `searchEntries` with a turn of the event loop after every `chunk` entries (250), so no step holds it for long. The same
 * results in the same order. `isCancelled` is polled between chunks: resolves undefined when it turned true, so a stale search
 * stops at once. Same time as `searchEntries` plus E / chunk loop turns; O(E) space. Rejects with a RangeError when `chunk` is not a
 * positive integer (a step of 0 would never end).
 */
async function searchEntriesChunked(entries, query, { chunk = MATCH_CHUNK, isCancelled } = {}) {
  requireChunkSize(chunk);
  const tokens = tokenize(query);
  if (!tokens.length) return [];
  const out = [];
  for (let from = 0; from < entries.length; from += chunk) {
    if (isCancelled && isCancelled()) return undefined;
    for (const e of entries.slice(from, from + chunk)) {
      const r = matchEntry(e, tokens);
      if (r) out.push(r);
    }
    await yieldToLoop();
  }
  return isCancelled && isCancelled() ? undefined : out.sort(byCount);
}

/** Memory of a message in bytes, worst case: its text plus its normalized copy, 2 bytes (UTF-16) per character. */
function costOf(m) {
  return BYTES_PER_CHAR * (m.text.length + m.lower.length);
}

/** `m` with its text cut so that it alone fits in `cap`. */
function fit(m, cap) {
  if (costOf(m) <= cap) return m;
  const cut = m.text.slice(0, Math.max(1, Math.floor(cap / (2 * BYTES_PER_CHAR))));
  return { role: m.role, text: cut, lower: normalize(cut) };
}

/** Newest suffix of `messages` that costs at most `cap` (always keeps the last one). O(n). */
function newestWithin(messages, cap) {
  let bytes = messages.reduce((n, m) => n + costOf(m), 0);
  let drop = 0;
  while (bytes > cap && drop < messages.length - 1) {
    bytes -= costOf(messages[drop]);
    drop += 1;
  }
  const kept = messages.slice(drop);
  if (kept.length === 1) kept[0] = fit(kept[0], cap);
  return kept;
}

function positive(n) {
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

/** The messages of a transcript line, as the index keeps them; undefined for anything else. */
function indexedMessage(line, cap) {
  if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return undefined;
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return undefined;
  }
  const m = messageOf(o);
  return m ? fit({ ...m, lower: normalize(m.text) }, cap) : undefined;
}

/**
 * Prompt and reply text of transcripts, kept in memory with a byte budget. `maxFileBytes` per file (the newest
 * messages) and `maxBytes` in total (least recently used files go first) count worst-case heap bytes: 2 bytes per
 * character of the text plus 2 for its lower-case copy, so the setting is what the index can occupy.
 * A first load reads only the last 4 x `maxFileBytes` bytes of a file (a partial first line is dropped); a file that
 * only grew (same device and inode, larger) is read from where the last read ended. Lines over 1 MiB (tool output) are
 * skipped without being buffered, and `isCancelled` is polled inside the line loop.
 * `messages`: O(min(file size, 4 x maxFileBytes)) on a first load, O(appended bytes) on growth; space
 * O(maxFileBytes + one line). LRU bookkeeping: O(1) per touch.
 */
class SearchIndex {
  constructor(limits = {}) {
    this.maxBytes = DEFAULT_MAX_BYTES;
    this.maxFileBytes = DEFAULT_MAX_FILE_BYTES;
    this.files = new Map();
    this.loading = new Map();
    this.bytes = 0;
    this.setLimits(limits);
  }

  /** Change one or both limits (a missing or invalid value keeps the current one); the index shrinks to fit at once. */
  setLimits({ maxBytes, maxFileBytes } = {}) {
    this.maxBytes = Math.min(positive(maxBytes) || this.maxBytes, HARD_MAX_BYTES);
    this.maxFileBytes = positive(maxFileBytes) || this.maxFileBytes;
    for (const entry of this.files.values()) this.resize(entry, newestWithin(entry.messages, this.maxFileBytes));
    this.evict();
  }

  /** `{ files, bytes }` currently held. */
  stats() {
    return { files: this.files.size, bytes: this.bytes };
  }

  resize(entry, messages) {
    const bytes = messages.reduce((n, m) => n + costOf(m), 0);
    this.bytes += bytes - entry.bytes;
    Object.assign(entry, { messages, bytes });
  }

  /** Drop least recently used files until the total fits. */
  evict() {
    for (const key of this.files.keys()) {
      if (this.bytes <= this.maxBytes) return;
      this.drop(key);
    }
  }

  drop(key) {
    const entry = this.files.get(key);
    if (!entry) return;
    this.bytes -= entry.bytes;
    this.files.delete(key);
  }

  /**
   * Messages of `file` (newest within the per-file budget); [] when it cannot be read or when `isCancelled()` turned
   * true while it was read (nothing is kept then).
   */
  async messages(file, { isCancelled } = {}) {
    let stat;
    try {
      stat = await fs.promises.stat(file);
    } catch {
      this.drop(file);
      return [];
    }
    const old = this.files.get(file);
    if (old && old.mtimeMs === stat.mtimeMs && old.size === stat.size) {
      this.files.delete(file);
      this.files.set(file, old);
      return old.messages;
    }
    if (!this.loading.has(file)) {
      const load = this.load(file, stat, old, isCancelled).finally(() => this.loading.delete(file));
      this.loading.set(file, load);
    }
    const done = await this.loading.get(file);
    if (done) return done;
    return isCancelled && isCancelled() ? [] : this.messages(file, { isCancelled });
  }

  /** The messages of the bytes not yet seen (the tail window on a first load, the appended bytes on growth); undefined when cancelled. */
  async load(file, stat, old, isCancelled) {
    const cap = this.maxFileBytes;
    const grown = Boolean(old) && old.dev === stat.dev && old.ino === stat.ino && stat.size > old.size;
    const floor = grown ? old.scanOffset : 0;
    const from = Math.max(floor, stat.size - TAIL_WINDOW_FACTOR * cap + 1);
    const cut = from > floor;
    const state = {};
    let kept = [];
    let first = 0;
    let bytes = 0;
    let tailLine = -1;
    let skipFirst = cut;
    for await (const line of readLines(file, { maxLineBytes: MAX_LINE_BYTES, start: cut ? from - 1 : from, end: stat.size, state })) {
      if (isCancelled && isCancelled()) return undefined;
      if (skipFirst) {
        skipFirst = false;
        continue;
      }
      const m = indexedMessage(line, cap);
      if (!m) continue;
      tailLine = state.offset;
      kept.push(m);
      bytes += costOf(m);
      while (bytes > cap && kept.length - first > 1) {
        bytes -= costOf(kept[first]);
        kept[first] = undefined;
        first += 1;
      }
      if (first > COMPACT_AFTER && first * 2 > kept.length) {
        kept = kept.slice(first);
        first = 0;
      }
    }
    const fresh = kept.slice(first);
    const endedInLine = state.offset < stat.size;
    const before = grown && !cut ? old.messages.slice(0, old.messages.length - (old.tailMessage ? 1 : 0)) : [];
    const messages = newestWithin([...before, ...fresh], cap);
    const entry = {
      dev: stat.dev, ino: stat.ino, mtimeMs: stat.mtimeMs, size: stat.size, scanOffset: state.offset, tailMessage: endedInLine && tailLine === state.offset, bytes: 0, messages: [],
    };
    this.drop(file);
    this.files.set(file, entry);
    this.resize(entry, messages);
    this.evict();
    return messages;
  }

  /**
   * Index every `{file}` in `sessions` one after another; `onProgress(done, total)` after each file; stops, also in the
   * middle of a file, when `isCancelled()` is true. Returns the number of files indexed.
   */
  async build(sessions, onProgress, isCancelled) {
    let done = 0;
    for (const s of sessions) {
      if (isCancelled && isCancelled()) break;
      await this.messages(s.file, { isCancelled });
      if (isCancelled && isCancelled()) break;
      done += 1;
      if (onProgress) onProgress(done, sessions.length);
    }
    return done;
  }

  /** True when `file` is held (it may still be stale: `messages` checks its mtime and size). O(1). */
  has(file) {
    return this.files.has(file);
  }

  /**
   * The messages of every file in `files`, in the order of `files`, reading at most `concurrency` (16) at once and the files
   * already held first. A pass over more files than the budget holds finds nothing in a plain LRU (each load evicts what the
   * pass needs next); touching the held files first keeps them, so a pass re-reads only the files that do not fit (10,000
   * transcripts, 5,645 held: 4,355 reads instead of 10,000 to 14,355). `onProgress(done, total)` after each file; when
   * `isCancelled()` turns true no further file is started and the files not read give []. A file that cannot be read (it was
   * renamed or deleted after its stat, is a link or not a regular file, or is not readable) gives [] and the others go on: one
   * bad transcript never fails the search. Time: one `messages` per file, O(F) stats plus the loads; space: the answer keeps every
   * file's messages returned, up to F x `maxFileBytes` (4 MiB each), also those the index evicted later in the pass, so it can
   * exceed the index budget (`familiar.searchIndexMaxMB`) while a search runs.
   */
  async gather(files, { isCancelled, onProgress, concurrency = GATHER_CONCURRENCY } = {}) {
    const held = [];
    const missing = [];
    files.forEach((file, i) => (this.has(file) ? held : missing).push(i));
    const order = [...held, ...missing];
    const out = new Array(files.length).fill(undefined);
    let done = 0;
    await mapLimit(order, concurrency, async (i) => {
      if (isCancelled && isCancelled()) return;
      out[i] = await this.messages(files[i], { isCancelled }).catch(() => []);
      done += 1;
      if (onProgress) onProgress(done, files.length);
    });
    return out.map((m) => m || []);
  }

  /** Drop files that are no longer listed. */
  prune(files) {
    const keep = new Set(files);
    for (const f of [...this.files.keys()]) if (!keep.has(f)) this.drop(f);
  }
}

module.exports = { normalize, tokenize, splitSentences, matchSentences, messageOf, searchEntries, searchEntriesChunked, SearchIndex, HITS_PER_SESSION, GATHER_CONCURRENCY, MATCH_CHUNK };
