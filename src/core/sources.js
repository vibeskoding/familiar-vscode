'use strict';
// Data sources of Familiar (no `vscode` import): agent view sessions and saved conversations per project.
const fs = require('fs');
const path = require('path');
const host = require('./host');
const model = require('./model');

const JOB_ID = /^[0-9a-f]{6,64}$/i;
const MAX_HEADS = 10;
const TAIL_BYTES = [262144, 4194304];

/** Transcript file of a session started in `cwd`. */
function transcriptOf(sessionId, cwd) {
  return path.join(host.configDir(), 'projects', model.encodeProjectDir(cwd), `${sessionId}.jsonl`);
}

/** True when the session has at least one turn on disk; a chat closed before its first message has none. */
async function hasConversation(sessionId, cwd) {
  try {
    return Boolean(model.lastTurn(await host.readTail(transcriptOf(sessionId, cwd), TAIL_BYTES[0])));
  } catch {
    return false;
  }
}

/** Every agent-view session (`claude agents --json --all`) with its summary and where its process lives. */
class AgentsSource {
  constructor(claudePath) {
    this.claudePath = claudePath;
    this.jobs = new Map();
    this.parents = new Map();
  }

  /** Sessions, one row per conversation; `inPanel` = this window's chat panel, `inOtherWindow` = another window's. */
  async list() {
    const raw = model.parseAgents(await host.run(this.claudePath(), ['agents', '--json', '--all']));
    const marked = await Promise.all(raw.map((s) => this.mark(s)));
    const live = new Set(marked.map((s) => s.pid).filter(Boolean));
    for (const pid of this.parents.keys()) if (!live.has(pid)) this.parents.delete(pid);
    return Promise.all(model.dedupeBySession(marked).map(async (s) => this.withLastActivity(await this.enrich(s))));
  }

  /** Add `lastActivity` (the transcript's last write); `empty` when the session has no transcript (no message sent). */
  async withLastActivity(s) {
    if (!s.sessionId || !s.cwd) return s;
    try {
      return { ...s, lastActivity: (await fs.promises.stat(transcriptOf(s.sessionId, s.cwd))).mtimeMs };
    } catch {
      return { ...s, empty: true };
    }
  }

  /** Mark an interactive session whose process is a child of a VS Code extension host. */
  async mark(s) {
    if (s.kind === 'background' || !s.pid || !s.sessionId) return s;
    if (!this.parents.has(s.pid)) {
      const ppid = await host.parentOf(s.pid);
      const isHost = ppid ? model.isExtensionHost(await host.commandOf(ppid)) : false;
      this.parents.set(s.pid, { ppid, isHost });
    }
    const { ppid, isHost } = this.parents.get(s.pid);
    if (ppid === process.pid) return { ...s, inPanel: true };
    return isHost ? { ...s, inOtherWindow: true } : s;
  }

  /** Add `summary` and `updatedAt` from the job's state file, re-parsed only when it changed. */
  async enrich(s) {
    if (s.kind !== 'background' || !JOB_ID.test(String(s.id || ''))) return s;
    const file = path.join(host.configDir(), 'jobs', s.id, 'state.json');
    try {
      const { mtimeMs } = await fs.promises.stat(file);
      let hit = this.jobs.get(s.id);
      if (!hit || hit.mtimeMs !== mtimeMs) {
        const job = JSON.parse(await fs.promises.readFile(file, 'utf8'));
        // lastTerminalAt reproduces the terminal agent view's order (checked on 20 sessions, 2026-12-19).
        hit = { mtimeMs, summary: model.summaryOf(job), updatedAt: Date.parse(job.lastTerminalAt || job.updatedAt) };
        this.jobs.set(s.id, hit);
      }
      return { ...s, summary: hit.summary, updatedAt: Number.isFinite(hit.updatedAt) ? hit.updatedAt : undefined };
    } catch {
      return s;
    }
  }
}

/** Saved conversations of the open folders and their subfolders, listed through `ccrew sessions list`. */
class ProjectsSource {
  constructor(ccrewPath) {
    this.ccrewPath = ccrewPath;
    this.cwdOf = new Map();
    this.cache = new Map();
    this.ends = new Map();
  }

  /** Sessions under `roots` (absolute folders), newest data per project folder, re-listed only when files changed. */
  async list(roots) {
    const base = path.join(host.configDir(), 'projects');
    let names = [];
    try {
      names = await fs.promises.readdir(base);
    } catch {
      return [];
    }
    const dirs = new Set(roots.flatMap((r) => model.projectDirsUnder(names, r)));
    const out = await Promise.all([...dirs].map((d) => this.listDir(path.join(base, d), roots)));
    const seen = new Set();
    return out.flat().filter((r) => !seen.has(r.sessionId) && seen.add(r.sessionId));
  }

  /** Sessions of one project folder, when its working directory lies under one of `roots`. */
  async listDir(dir, roots) {
    const files = (await fs.promises.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.jsonl'));
    if (!files.length) return [];
    const stats = await Promise.all(files.map((f) => fs.promises.stat(path.join(dir, f)).catch(() => undefined)));
    const signature = `${files.length}:${Math.max(...stats.map((st) => (st ? st.mtimeMs : 0)))}`;
    const cwd = await this.workingDir(dir, files);
    if (!cwd || !model.isInside(cwd, roots)) return [];
    const hit = this.cache.get(dir);
    if (hit && hit.signature === signature) return hit.rows;
    const listed = model.parseCcrewList(await host.run(this.ccrewPath(), ['sessions', 'list', '--dir', cwd, '--json']), cwd);
    const rows = await Promise.all(listed.map(async (r) => ({ ...r, endState: await this.endState(path.join(dir, `${r.sessionId}.jsonl`)) })));
    this.cache.set(dir, { signature, rows });
    return rows;
  }

  /** How the conversation in `file` ended (model.endStateOf), re-read only when the file changed. */
  async endState(file) {
    try {
      const { mtimeMs, size } = await fs.promises.stat(file);
      const hit = this.ends.get(file);
      if (hit && hit.mtimeMs === mtimeMs) return hit.state;
      let state;
      for (const bytes of TAIL_BYTES) {
        state = model.endStateOf(await host.readTail(file, bytes));
        if (state || bytes >= size) break;
      }
      this.ends.set(file, { mtimeMs, state });
      return state;
    } catch {
      return undefined;
    }
  }

  /** Working directory of a project folder: a transcript `cwd` whose encoding equals the folder name, found once. */
  async workingDir(dir, files) {
    if (this.cwdOf.has(dir)) return this.cwdOf.get(dir);
    for (const f of files.slice(0, MAX_HEADS)) {
      const cwd = model.cwdForProjectDir(path.basename(dir), model.extractCwds(await host.readHead(path.join(dir, f)).catch(() => '')));
      if (cwd) {
        this.cwdOf.set(dir, cwd);
        return cwd;
      }
    }
    return undefined;
  }
}

module.exports = { AgentsSource, ProjectsSource, hasConversation, transcriptOf };
