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
const search = require('./search');
const text = require('./text');
const { mapLimit, SingleFlight, readLines } = require('./util');

const HEAD_BYTES = 65536;
const TAIL_BYTES = [262144, 4194304];
const STREAM_CAP_BYTES = 16 * 1024 * 1024;
const MAX_PROMPT_CHARS = 2000;
const STAT_CONCURRENCY = 16;
const MAX_FILES_PER_LIST = 50000;
const SETTLE_MS = 2000;
const TRANSCRIPT_EXT = '.jsonl';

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

/** The folder a transcript belongs to: a recorded `cwd` whose encoding is the project folder's name. */
function cwdIn(chunk, dirName) {
  return model.cwdForProjectDir(dirName, model.extractCwds(chunk));
}

/** `cwd` and first prompt from the head; reads on, up to 16 MiB, only when the head holds no prompt (or no folder). */
async function scanHead(file, dirName, size) {
  const head = await host.readHead(file, HEAD_BYTES);
  let cwd = cwdIn(head, dirName);
  let firstPrompt = firstPromptOf(head);
  if ((cwd && firstPrompt) || size <= HEAD_BYTES) return { cwd, firstPrompt };
  for await (const line of readLines(file, { end: STREAM_CAP_BYTES })) {
    cwd = cwd || cwdIn(line, dirName);
    firstPrompt = firstPrompt || firstPromptOf(line);
    if (cwd && firstPrompt) break;
  }
  return { cwd, firstPrompt };
}

/** Bytes of `chunk` that follow its last line break: the part of a line that may still be growing. */
function partialLineBytes(chunk) {
  return Buffer.byteLength(chunk.slice(chunk.lastIndexOf('\n') + 1));
}

/** Titles, end state and the offset of the last complete line, from the last 256 KiB; then the last 4 MiB when they are missing. */
async function scanTail(file, size) {
  let found;
  for (const bytes of TAIL_BYTES) {
    const from = Math.max(0, size - bytes);
    const chunk = await host.readRange(file, from, size);
    const titles = titlesFromChunk(chunk);
    found = { ...titles, endState: model.endStateOf(chunk), scanOffset: size - partialLineBytes(chunk) };
    const complete = found.endState && (titles.customTitle !== undefined || titles.aiTitle !== undefined);
    if (from === 0 || complete) break;
  }
  return found;
}

/** What the bytes appended since `old.scanOffset` change: newer titles and end state win; a missing first prompt or folder is looked for in them. */
async function scanGrowth(file, old, size, dirName) {
  const from = Math.max(old.scanOffset, size - TAIL_BYTES[1]);
  const chunk = await host.readRange(file, from, size);
  const titles = titlesFromChunk(chunk);
  return {
    cwd: old.cwd || cwdIn(chunk, dirName),
    firstPrompt: old.firstPrompt || firstPromptOf(chunk),
    customTitle: titles.customTitle !== undefined ? titles.customTitle : old.customTitle,
    aiTitle: titles.aiTitle !== undefined ? titles.aiTitle : old.aiTitle,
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
 */
class ProjectsSource {
  constructor({ configDir = host.configDir() } = {}) {
    this.configDir = configDir;
    this.dirs = new Map();
    this.files = new Map();
    this.flight = new SingleFlight();
  }

  /**
   * Rows `{ sessionId, title, firstPrompt, lastActivity, cwd, endState, file }` for every transcript whose folder lies
   * under one of `roots` (absolute paths). One stat per transcript; reads only changed files.
   * O(F) stats + O(changed bytes, bounded per file) reads, F = transcripts in the matching project folders (newest 50,000 kept).
   */
  list(roots) {
    const clean = (Array.isArray(roots) ? roots : []).filter((r) => ids.isAbsolutePath(r));
    return this.flight.run(clean.join('\0'), () => this.listNow(clean));
  }

  async listNow(roots) {
    const base = path.join(this.configDir, 'projects');
    const names = await fs.promises.readdir(base).catch(() => []);
    const dirNames = [...new Set(roots.flatMap((r) => model.projectDirsUnder(names, r)))];
    const visited = new Set();
    const perDir = await mapLimit(dirNames, STAT_CONCURRENCY, (d) => this.listDir(path.join(base, d), d, roots, visited));
    this.prune(new Set(dirNames.map((d) => path.join(base, d))), visited);
    return newestPerSession(perDir.flat());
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

  /** Rows of one project folder whose conversation folder is under `roots`. */
  async listDir(dir, dirName, roots, visited) {
    const names = await this.namesOf(dir);
    if (!names) return [];
    const stats = await mapLimit(names, STAT_CONCURRENCY, async (n) => {
      const file = path.join(dir, n);
      const st = await fs.promises.lstat(file).catch(() => undefined);
      return st && st.isFile() ? { file, st } : undefined;
    });
    const entries = stats.filter(Boolean);
    const rows = await mapLimit(newest(entries), STAT_CONCURRENCY, async ({ file, st }) => {
      visited.add(file);
      const e = await this.entryFor(file, dirName, st);
      return e && e.cwd && model.isInside(e.cwd, roots) ? toRow(file, e) : undefined;
    });
    return rows.filter(Boolean);
  }

  /** Scan data of a transcript: cached, grown (appended bytes only) or read afresh. */
  async entryFor(file, dirName, st) {
    const old = this.files.get(file);
    if (old && old.mtimeMs === st.mtimeMs && old.size === st.size) return old;
    try {
      const grew = old && old.dev === st.dev && old.ino === st.ino && st.size > old.size;
      const scan = grew ? await scanGrowth(file, old, st.size, dirName) : await this.freshScan(file, dirName, st.size);
      const e = { ...scan, dev: st.dev, ino: st.ino, size: st.size, mtimeMs: st.mtimeMs };
      this.files.set(file, e);
      return e;
    } catch {
      this.files.delete(file);
      return undefined;
    }
  }

  async freshScan(file, dirName, size) {
    if (size === 0) return { cwd: undefined, firstPrompt: '', customTitle: undefined, aiTitle: undefined, endState: undefined, scanOffset: 0 };
    return { ...await scanHead(file, dirName, size), ...await scanTail(file, size) };
  }

  /** Forget project folders and transcripts the last listing did not see. */
  prune(liveDirs, visitedFiles) {
    for (const d of this.dirs.keys()) if (!liveDirs.has(d)) this.dirs.delete(d);
    for (const f of this.files.keys()) if (!visitedFiles.has(f)) this.files.delete(f);
  }
}

/** The newest `MAX_FILES_PER_LIST` entries by mtime (all of them when fewer). O(n log n) only above the cap. */
function newest(entries) {
  if (entries.length <= MAX_FILES_PER_LIST) return entries;
  return entries.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs).slice(0, MAX_FILES_PER_LIST);
}

function toRow(file, e) {
  return {
    sessionId: path.basename(file, TRANSCRIPT_EXT), title: titleOf(e), firstPrompt: e.firstPrompt, lastActivity: e.mtimeMs, cwd: e.cwd, endState: e.endState, file,
  };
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

module.exports = { ProjectsSource, titlesFromChunk, firstPromptOf };
