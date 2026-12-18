'use strict';
// Full-text search over session titles and transcripts (your prompts and Claude's replies; no tool output).
// Pure text helpers are exported for tests; SearchIndex streams transcripts once and re-reads only changed files.
const fs = require('fs');
const readline = require('readline');

const MAX_SENTENCE = 240;
const HITS_PER_SESSION = 5;
const COMMAND_ECHO = /^\s*<(command-|local-command|system-reminder)/;

/** Lower case without accents, so `rapat` finds `Rapat` and `café` finds `cafe`. */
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

/** Prompt and reply text of every transcript, kept in memory and re-read only when a file changes. */
class SearchIndex {
  constructor() {
    this.files = new Map();
  }

  /** Messages of `file`, parsed once per modification time. */
  async messages(file) {
    let stat;
    try {
      stat = await fs.promises.stat(file);
    } catch {
      return [];
    }
    const hit = this.files.get(file);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit.messages;
    const messages = [];
    const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      const m = messageOf(o);
      if (m) messages.push({ ...m, lower: normalize(m.text) });
    }
    this.files.set(file, { mtimeMs: stat.mtimeMs, messages });
    return messages;
  }

  /** Index every `{file}` in `sessions` one after another; `onProgress(done, total)` after each file. */
  async build(sessions, onProgress) {
    let done = 0;
    for (const s of sessions) {
      await this.messages(s.file);
      done += 1;
      if (onProgress) onProgress(done, sessions.length);
    }
  }

  /** Drop files that are no longer listed. */
  prune(files) {
    const keep = new Set(files);
    for (const f of this.files.keys()) if (!keep.has(f)) this.files.delete(f);
  }
}

module.exports = { normalize, tokenize, splitSentences, matchSentences, messageOf, searchEntries, SearchIndex, HITS_PER_SESSION };
