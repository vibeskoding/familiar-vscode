'use strict';
// Saved conversations per project folder (no `vscode` import), read straight from Claude Code's transcripts:
// `<configDir>/projects/<encoded cwd>/<sessionId>.jsonl`. Large files are never read whole: the head gives the folder
// and the first prompt, the tail gives titles and how the conversation ended, and a file that only grew is scanned
// from the bytes appended since the last look.
const fs = require('fs');
const path = require('path');
const host = require('./host');
const ids = require('./ids');
const model = require('./model');
const { ContinuationFinder, compactHeadOf } = require('./continuation');
const { firstMessageOf, markCopies } = require('./forks');
const search = require('./search');
const text = require('./text');
const { mapLimit, mapChunked, createLimiter, SingleFlight, readLines } = require('./util');

const TAIL_BYTES = [262144, 4194304];
const STREAM_CAP_BYTES = 16 * 1024 * 1024;
const MAX_PROMPT_CHARS = 2000;
const STAT_CONCURRENCY = 16;
const FOLDER_CONCURRENCY = 4;
const READ_CONCURRENCY = 8;
// Rows are made in chunks: a refresh with every entry cached has nothing to wait for, so 10,000 rows in one go held the event loop for
// 74 to 133 ms (docs/performance.md); a chunk of 250 takes about 3 ms.
const ROW_CHUNK = 250;
const MAX_LINE_CHARS = 200;
const SETTLE_MS = 2000;
const TRANSCRIPT_EXT = '.jsonl';
const MAX_FORK_PARENTS = 8;

/** Last `customTitle` and last `aiTitle` records of a transcript chunk (undefined when absent); a cut first line is skipped. O(chunk). */
function titlesFromChunk(chunk) {
  const out = { customTitle: undefined, aiTitle: undefined };
  const lines = String(chunk || '').split('\n');
  for (let i = lines.length - 1; i >= 0 && (out.customTitle === undefined || out.aiTitle === undefined); i -= 1) {
    const line = lines[i];
    const custom = line.includes('"custom-title"');
    if (!custom && !line.includes('"ai-title"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (custom && o && o.type === 'custom-title' && typeof o.customTitle === 'string' && out.customTitle === undefined) out.customTitle = o.customTitle;
    if (o && o.type === 'ai-title' && typeof o.aiTitle === 'string' && out.aiTitle === undefined) out.aiTitle = o.aiTitle;
  }
  return out;
}

/** Text of the first real prompt in a chunk (not meta, sidechain, a command or system-reminder echo), at most 2000 characters; '' when none. */
function firstPromptOf(chunk) {
  for (const line of String(chunk || '').split('\n')) {
    if (!line.includes('"type":"user"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    const m = search.messageOf(o);
    if (m && m.role === 'you') return m.text.slice(0, MAX_PROMPT_CHARS);
  }
  return '';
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

/** The folder a transcript belongs to: a recorded `cwd` whose encoding is the project folder's name. */
function cwdIn(chunk, dirName, fold) {
  return model.cwdForProjectDir(dirName, model.extractCwds(chunk), fold);
}

/** What a row keeps of a prompt or title: its first line, clean, at most 200 characters (the cache holds up to 50,000 of them). */
function oneLine(value) {
  return text.cleanDisplay(model.firstLine(value), MAX_LINE_CHARS);
}

/**
 * `cwd`, first prompt and fork parents from the head; reads on, up to 16 MiB, only when the head holds no prompt (or no
 * folder). The copied records of a fork come first in its transcript (the first one is the second line, about 130 bytes in), so
 * the head holds the parents; the tail never does (records written after the fork carry no mark).
 */
async function scanHead(file, dirName, size, fold) {
  const self = path.basename(file, TRANSCRIPT_EXT);
  const head = await host.readHead(file, host.HEAD_BYTES);
  let cwd = cwdIn(head, dirName, fold);
  let firstPrompt = firstPromptOf(head);
  const forkedFrom = forkParentsIn(head, self);
  const compactHead = compactHeadOf(head);
  const firstMessage = firstMessageOf(head);
  if ((cwd && firstPrompt) || size <= host.HEAD_BYTES) return { cwd, firstPrompt: oneLine(firstPrompt), forkedFrom, compactHead, firstMessage };
  for await (const line of readLines(file, { end: STREAM_CAP_BYTES })) {
    cwd = cwd || cwdIn(line, dirName, fold);
    firstPrompt = firstPrompt || firstPromptOf(line);
    if (!forkedFrom.length) forkParentsIn(line, self, forkedFrom);
    if (cwd && firstPrompt) break;
  }
  return { cwd, firstPrompt: oneLine(firstPrompt), forkedFrom, compactHead, firstMessage };
}

/** Bytes of `chunk` that follow its last line break: the part of a line that may still be growing. */
function partialLineBytes(chunk) {
  return Buffer.byteLength(chunk.slice(chunk.lastIndexOf('\n') + 1));
}

/** A title as the cache keeps it: one clean line of at most 200 characters; undefined stays undefined, an emptied title stays ''. */
function titleText(value) {
  return value === undefined ? undefined : text.cleanDisplay(value, MAX_LINE_CHARS);
}

/**
 * Titles, end state and the offset of the last complete line, from the last 256 KiB. The last 4 MiB is read only when
 * that window holds no turn (so the end state is unknown). A title record that lies before the last 256 KiB of a
 * long transcript is therefore not looked for: the row falls back to Claude's title, then to the first prompt. Measured on
 * 2,530 real transcripts, 2,377 of those over 256 KiB had no title record in their last 4 MiB either, so the second read
 * almost never paid off.
 */
async function scanTail(file, size) {
  let found;
  for (const bytes of TAIL_BYTES) {
    const from = Math.max(0, size - bytes);
    const chunk = await host.readRange(file, from, size);
    const titles = titlesFromChunk(chunk);
    found = { customTitle: titleText(titles.customTitle), aiTitle: titleText(titles.aiTitle), endState: model.endStateOf(chunk), scanOffset: size - partialLineBytes(chunk) };
    if (from === 0 || found.endState) break;
  }
  return found;
}

/** What the bytes appended since `old.scanOffset` change: newer titles and end state win; a missing first prompt or folder is looked for in them. */
async function scanGrowth(file, old, size, dirName, fold) {
  const from = Math.max(old.scanOffset, size - TAIL_BYTES[1]);
  const chunk = await host.readRange(file, from, size);
  const titles = titlesFromChunk(chunk);
  return {
    cwd: old.cwd || cwdIn(chunk, dirName, fold),
    firstPrompt: old.firstPrompt || oneLine(firstPromptOf(chunk)),
    forkedFrom: old.forkedFrom.length ? old.forkedFrom : forkParentsIn(chunk, path.basename(file, TRANSCRIPT_EXT)),
    compactHead: old.compactHead,
    // Only a transcript that was still shorter than a head can get its first message by growing.
    firstMessage: old.firstMessage || (old.scanOffset < host.HEAD_BYTES ? firstMessageOf(chunk) : undefined),
    customTitle: titles.customTitle !== undefined ? titleText(titles.customTitle) : old.customTitle,
    aiTitle: titles.aiTitle !== undefined ? titleText(titles.aiTitle) : old.aiTitle,
    endState: model.endStateOf(chunk) || old.endState,
    scanOffset: size - partialLineBytes(chunk),
  };
}

/** The listed title: the user's own, else Claude's, else the first prompt's first line; one clean line. */
function titleOf(e) {
  return text.cleanDisplay(e.customTitle || e.aiTitle || model.firstLine(e.firstPrompt));
}

/** True for `<uuid>.jsonl`. */
function isTranscriptName(name) {
  return name.endsWith(TRANSCRIPT_EXT) && ids.isSessionId(name.slice(0, -TRANSCRIPT_EXT.length));
}

/**
 * Saved conversations of the open folders and their subfolders. Cached per file by (mtime, size) and per project
 * folder by its mtime; the caches hold only what the last listing saw. Concurrent calls with the same roots share one run.
 * Cost bounds: every transcript is listed (`maxFiles` is a test seam, Infinity otherwise); at most 8
 * file scans at a time across all folders (each reads up to 64 KiB of head plus 256 KiB of tail, or 4 MiB when the
 * tail holds no turn: peak transient memory about 8 x 12 MiB); a cache entry holds one prompt line and two titles of at most 200
 * characters, so the cache stays under about 25 MB.
 */
class ProjectsSource {
  /** `platform` decides case folding: Windows and macOS file systems ignore case, so project folders and recorded cwds compare that way. */
  constructor({ configDir = host.configDir(), platform = process.platform, maxFiles = Infinity } = {}) {
    this.configDir = configDir;
    this.fold = platform === 'win32' || platform === 'darwin';
    this.pathModule = this.fold ? ids.insensitive(path) : path;
    this.maxFiles = maxFiles;
    this.dirs = new Map();
    this.files = new Map();
    this.scanSlot = createLimiter(READ_CONCURRENCY);
    this.flight = new SingleFlight();
    this.continuations = new ContinuationFinder();
  }

  /**
   * Rows `{ sessionId, title, firstPrompt (first line), lastActivity, cwd, endState, forkedFrom, file }` for every transcript whose
   * folder lies under one of `roots` (absolute paths); a row whose conversation was rewound or forked into a newer chat that is
   * listed too has `rewoundTo` (that chat's session id). One lstat per transcript; reads only changed files.
   * O(F) lstats + O(changed bytes, bounded per file) reads, F = transcripts in the matching project folders (newest `maxFiles` kept);
   * the rows are made in chunks of 250 with a turn of the event loop between chunks, so no step holds it for more than a chunk. O(F) space.
   */
  list(roots) {
    const clean = (Array.isArray(roots) ? roots : []).filter((r) => ids.isAbsolutePath(r));
    return this.flight.run(clean.join('\0'), () => this.listNow(clean));
  }

  /**
   * `list` for every project folder, whatever its working folder (the History list of the chat panel). Same rows and bounds as `list`
   * (the newest `maxFiles` transcripts); a row whose transcript names no working folder is left out. Use a source of its own for
   * this: the caches of a source hold only what its last listing saw, so two kinds of listing on one source would empty each other.
   */
  listAll() {
    return this.flight.run('*', () => this.listNow(undefined));
  }

  async listNow(roots) {
    const base = path.join(this.configDir, 'projects');
    const names = await fs.promises.readdir(base).catch(() => []);
    const dirNames = roots ? [...new Set(roots.flatMap((r) => model.projectDirsUnder(names, r, path, this.fold)))] : names;
    const perDir = await mapLimit(dirNames, FOLDER_CONCURRENCY, (d) => this.statDir(path.join(base, d), d));
    const chosen = newest(perDir.flat(), this.maxFiles);
    const rows = await mapChunked(chosen, ROW_CHUNK, STAT_CONCURRENCY, async ({ file, dirName, st }) => {
      const e = await this.entryFor(file, dirName, st);
      return e && e.cwd && (!roots || model.isInside(e.cwd, roots, this.pathModule)) ? toRow(file, e) : undefined;
    });
    this.prune(new Set(dirNames.map((d) => path.join(base, d))), new Set(chosen.map((c) => c.file)));
    return markRewound(await this.continuations.link(markCopies(newestPerSession(rows.filter(Boolean)))));
  }

  /** Transcript names of a project folder, re-read only when its mtime changed (and had settled). */
  async namesOf(dir) {
    let st;
    try {
      st = await fs.promises.stat(dir);
    } catch {
      return undefined;
    }
    if (!st.isDirectory()) return undefined;
    let hit = this.dirs.get(dir);
    if (!hit || !hit.settled || hit.mtimeMs !== st.mtimeMs) {
      const names = (await fs.promises.readdir(dir).catch(() => [])).filter(isTranscriptName);
      hit = { mtimeMs: st.mtimeMs, names, settled: Date.now() - st.mtimeMs > SETTLE_MS };
      this.dirs.set(dir, hit);
    }
    return hit.names;
  }

  /** `{ file, dirName, st }` for the plain transcript files of one project folder. */
  async statDir(dir, dirName) {
    const names = await this.namesOf(dir);
    if (!names) return [];
    const stats = await mapLimit(names, STAT_CONCURRENCY, async (n) => {
      const file = path.join(dir, n);
      const st = await fs.promises.lstat(file).catch(() => undefined);
      return st && st.isFile() ? { file, dirName, st } : undefined;
    });
    return stats.filter(Boolean);
  }

  /** Scan data of a transcript: cached, grown (appended bytes only) or read afresh; at most 8 scans run at once, listing-wide. */
  async entryFor(file, dirName, st) {
    const old = this.files.get(file);
    if (old && old.mtimeMs === st.mtimeMs && old.size === st.size) return old;
    return this.scanSlot(async () => {
      try {
        const grew = old && old.dev === st.dev && old.ino === st.ino && st.size > old.size;
        const scan = grew ? await scanGrowth(file, old, st.size, dirName, this.fold) : await this.freshScan(file, dirName, st.size);
        const e = { ...scan, dev: st.dev, ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, bornAt: st.birthtimeMs };
        this.files.set(file, e);
        return e;
      } catch {
        this.files.delete(file);
        return undefined;
      }
    });
  }

  async freshScan(file, dirName, size) {
    if (size === 0) return { cwd: undefined, firstPrompt: '', forkedFrom: [], customTitle: undefined, aiTitle: undefined, endState: undefined, scanOffset: 0 };
    return { ...await scanHead(file, dirName, size, this.fold), ...await scanTail(file, size) };
  }

  /** Forget project folders and transcripts the last listing did not see. */
  prune(liveDirs, visitedFiles) {
    for (const d of this.dirs.keys()) if (!liveDirs.has(d)) this.dirs.delete(d);
    for (const f of this.files.keys()) if (!visitedFiles.has(f)) this.files.delete(f);
  }
}

/** The newest `limit` entries by mtime (all of them when fewer). O(n log n) only above the cap. */
function newest(entries, limit) {
  if (entries.length <= limit) return entries;
  return entries.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs).slice(0, limit);
}

function toRow(file, e) {
  return {
    sessionId: path.basename(file, TRANSCRIPT_EXT), title: titleOf(e), firstPrompt: e.firstPrompt, lastActivity: e.mtimeMs, cwd: e.cwd, endState: e.endState, forkedFrom: e.forkedFrom, file,
    ...(e.compactHead ? { compactHead: e.compactHead } : {}),
    ...(e.firstMessage ? { firstMessage: e.firstMessage, bornAt: e.bornAt } : {}),
  };
}

/**
 * `rows` with `rewoundTo` on each original that a newer listed chat was forked from (Rewind or fork: a new session id with
 * the earlier records copied in). "Newer" means a later last activity, so an original that was used again after the fork is
 * not marked; of several forks the newest wins; a chat is never its own original. Parents that are not listed change nothing.
 * O(rows x parents per row) time (parents are capped at 8), O(rows) space.
 */
function markRewound(rows) {
  const byId = new Map(rows.map((r) => [r.sessionId, r]));
  const newestFork = new Map();
  for (const fork of rows) {
    for (const parent of fork.continuedFrom ? [...(fork.forkedFrom || []), fork.continuedFrom] : fork.forkedFrom || []) {
      const original = byId.get(parent);
      const seen = newestFork.get(parent);
      if (original && original !== fork && fork.lastActivity > original.lastActivity && (!seen || fork.lastActivity > seen.lastActivity)) newestFork.set(parent, fork);
    }
  }
  return rows.map((r) => {
    const fork = newestFork.get(r.sessionId);
    if (!fork) return r;
    // A compaction that Claude Code continued in a new session: the old one is superseded, not rewound (continuation.js).
    return fork.continuedFrom === r.sessionId ? { ...r, rewoundTo: fork.sessionId, continued: true } : { ...r, rewoundTo: fork.sessionId };
  });
}

/** One row per session id: the most recently active when two project folders hold the same id. O(n). */
function newestPerSession(rows) {
  const best = new Map();
  for (const r of rows) {
    const seen = best.get(r.sessionId);
    if (!seen || r.lastActivity > seen.lastActivity) best.set(r.sessionId, r);
  }
  return [...best.values()];
}

module.exports = { ProjectsSource, titlesFromChunk, firstPromptOf, forkParentsIn, markRewound };
