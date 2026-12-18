'use strict';
// Full-text search over session titles and transcripts (your prompts and Claude's replies; no tool output).
// Pure text helpers are exported for tests; SearchIndex streams transcripts once and re-reads only changed files.
const fs = require('fs');
const { readLines, MAX_LINE_CHARS } = require('./util');

const MIB = 1024 * 1024;
const DEFAULT_MAX_BYTES = 64 * MIB;
const DEFAULT_MAX_FILE_BYTES = 4 * MIB;
const HARD_MAX_BYTES = 256 * MIB;
const COMPACT_AFTER = 1024;
const MAX_SENTENCE = 240;
const HITS_PER_SESSION = 5;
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

/** A sentence cut to MAX_SENTENCE characters with an ellipsis. */
function clip(sentence) {
  return sentence.length > MAX_SENTENCE ? `${sentence.slice(0, MAX_SENTENCE - 1)}…` : sentence;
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
  return { role: o.type === 'user' ? 'you' : 'claude', text };
}

/**
 * Search `entries` ({key, title, messages}) for `query`: a session matches when every word appears in its title or its
 * messages. Each result lists up to HITS_PER_SESSION matching sentences, newest message first. Results with more hits
 * come first.
 */
function searchEntries(entries, query) {
  const tokens = tokenize(query);
  if (!tokens.length) return [];
  const out = [];
  for (const e of entries) {
    const inTitle = normalize(e.title);
    const msgs = e.messages || [];
    const covered = tokens.every((t) => inTitle.includes(t) || msgs.some((m) => m.lower.includes(t)));
    if (!covered) continue;
    const hits = [];
    let count = 0;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const m = msgs[i];
      if (!tokens.some((t) => m.lower.includes(t))) continue;
      if (!tokens.every((t) => m.lower.includes(t)) && tokens.length > 1) continue;
      count += 1;
      if (hits.length < HITS_PER_SESSION) for (const s of matchSentences(m.text, tokens)) if (hits.length < HITS_PER_SESSION) hits.push({ role: m.role, sentence: s });
    }
    out.push({ key: e.key, hits, count });
  }
  return out.sort((a, b) => b.count - a.count);
}

/** Approximate memory of a message: its text plus its normalized copy, in characters. */
function costOf(m) {
  return m.text.length + m.lower.length;
}

/** `m` with its text cut so that it alone fits in `cap`. */
function fit(m, cap) {
  if (costOf(m) <= cap) return m;
  const text = m.text.slice(0, Math.max(1, Math.floor(cap / 2)));
  return { role: m.role, text, lower: normalize(text) };
}

/** Newest-first suffix of `messages` that costs at most `cap` (always keeps the last one). O(n). */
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

/**
 * Prompt and reply text of transcripts, kept in memory with a byte budget: at most `maxFileBytes` per file (the
 * newest messages), at most `maxBytes` in total (least recently used files go first). A file is re-read only when its
 * (mtime, size) changed. Lines over 1 MiB (tool output) are skipped without being buffered.
 * `messages`: O(file bytes) time, O(maxFileBytes + one line) space. LRU bookkeeping: O(1) per touch.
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

  /** Messages of `file` (newest within the per-file budget), parsed once per (mtime, size); [] when it cannot be read. */
  async messages(file) {
    let stat;
    try {
      stat = await fs.promises.stat(file);
    } catch {
      this.drop(file);
      return [];
    }
    const hit = this.files.get(file);
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
      this.files.delete(file);
      this.files.set(file, hit);
      return hit.messages;
    }
    if (!this.loading.has(file)) {
      const load = this.load(file, stat).finally(() => this.loading.delete(file));
      this.loading.set(file, load);
    }
    return this.loading.get(file);
  }

  async load(file, stat) {
    const cap = this.maxFileBytes;
    let kept = [];
    let start = 0;
    let bytes = 0;
    for await (const line of readLines(file, { maxLineChars: MAX_LINE_CHARS })) {
      if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      const m = messageOf(o);
      if (!m) continue;
      const entry = fit({ ...m, lower: normalize(m.text) }, cap);
      kept.push(entry);
      bytes += costOf(entry);
      while (bytes > cap && kept.length - start > 1) {
        bytes -= costOf(kept[start]);
        kept[start] = undefined;
        start += 1;
      }
      if (start > COMPACT_AFTER && start * 2 > kept.length) {
        kept = kept.slice(start);
        start = 0;
      }
    }
    const messages = kept.slice(start);
    this.drop(file);
    this.files.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, bytes, messages });
    this.bytes += bytes;
    this.evict();
    return messages;
  }

  /** Index every `{file}` in `sessions` one after another; `onProgress(done, total)` after each file; stops when `isCancelled()` is true. Returns the number indexed. */
  async build(sessions, onProgress, isCancelled) {
    let done = 0;
    for (const s of sessions) {
      if (isCancelled && isCancelled()) break;
      await this.messages(s.file);
      done += 1;
      if (onProgress) onProgress(done, sessions.length);
    }
    return done;
  }

  /** Drop files that are no longer listed. */
  prune(files) {
    const keep = new Set(files);
    for (const f of [...this.files.keys()]) if (!keep.has(f)) this.drop(f);
  }
}

module.exports = { normalize, tokenize, splitSentences, matchSentences, messageOf, searchEntries, SearchIndex, HITS_PER_SESSION };
