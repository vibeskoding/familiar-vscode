'use strict';
// Agent view sessions of Familiar (no `vscode` import): what `claude agents` lists, enriched from Claude Code's files.
const fs = require('fs');
const os = require('os');
const path = require('path');
const host = require('./host');
const ids = require('./ids');
const model = require('./model');
const { SingleFlight } = require('./util');

const TAIL_BYTES = 262144;
const MAX_STATE_BYTES = 1024 * 1024;

/** Transcript file of a session started in `cwd`; undefined for an invalid session id or folder. */
function transcriptOf(sessionId, cwd, configDir = host.configDir()) {
  if (!ids.isSessionId(sessionId) || !ids.isAbsolutePath(cwd)) return undefined;
  return path.join(configDir, 'projects', model.encodeProjectDir(cwd), `${sessionId}.jsonl`);
}

/** True when the session has at least one turn on disk; a chat closed before its first message has none. */
async function hasConversation(sessionId, cwd, configDir = host.configDir()) {
  const file = transcriptOf(sessionId, cwd, configDir);
  if (!file) return false;
  try {
    return Boolean(model.lastTurn(await host.readTail(file, TAIL_BYTES)));
  } catch {
    return false;
  }
}

/** The only fields of a job's state file Familiar keeps (the file may also hold credentials, which are never read on). */
function pickJob(job) {
  const result = job.output && typeof job.output === 'object' ? job.output.result : undefined;
  return { state: job.state, detail: job.detail, needs: job.needs, output: { result }, lastTerminalAt: job.lastTerminalAt, updatedAt: job.updatedAt };
}

/** Every agent-view session (`claude agents --json --all`) with its summary and where its process lives. */
class AgentsSource {
  /** `claudePath` is a function returning the program; `table` a host.ProcessTable (one per extension). */
  constructor(claudePath, { table = new host.ProcessTable(), configDir = host.configDir(), runner = host.run } = {}) {
    this.claudePath = claudePath;
    this.table = table;
    this.configDir = configDir;
    this.runner = runner;
    this.jobs = new Map();
    this.flight = new SingleFlight();
  }

  /**
   * Sessions, one row per conversation; `inPanel` = this window's chat panel, `inOtherWindow` = another window's;
   * `startKey` identifies the process for a safe kill. One process-table snapshot per call.
   * Concurrent calls share one run. O(sessions) time and memory plus one external command and one snapshot.
   */
  list() {
    return this.flight.run('list', () => this.listNow());
  }

  async listNow() {
    const raw = model.parseAgents(await this.runner(this.claudePath(), ['agents', '--json', '--all'], { cwd: os.homedir() }));
    const table = await this.snapshotOf(raw);
    const rows = model.dedupeBySession(raw.map((s) => this.mark(s, table)));
    this.forgetJobsNotIn(rows);
    return Promise.all(rows.map(async (s) => this.withLastActivity(await this.enrich(s))));
  }

  /** The process table rows of the listed pids and their parents; empty when it cannot be read (nothing is marked). */
  async snapshotOf(sessions) {
    try {
      return await this.table.snapshot(sessions.map((s) => s.pid).filter(Number.isSafeInteger));
    } catch {
      return new Map();
    }
  }

  /** Add `startKey`, and mark an interactive session whose process is a child of a VS Code extension host. */
  mark(s, table) {
    const row = Number.isSafeInteger(s.pid) ? table.get(s.pid) : undefined;
    if (!row) return s;
    const marked = { ...s, startKey: row.startKey };
    if (s.kind === 'background' || !s.sessionId) return marked;
    if (row.ppid === process.pid) return { ...marked, inPanel: true };
    const parent = table.get(row.ppid);
    return parent && model.isExtensionHost(parent.command) ? { ...marked, inOtherWindow: true } : marked;
  }

  /** Add `lastActivity` (the transcript's last write); `empty` when the session has no transcript (no message sent). */
  async withLastActivity(s) {
    const file = transcriptOf(s.sessionId, s.cwd, this.configDir);
    if (!file) return s;
    try {
      return { ...s, lastActivity: (await fs.promises.stat(file)).mtimeMs };
    } catch {
      return { ...s, empty: true };
    }
  }

  /** Add `summary` and `updatedAt` from the job's state file, re-parsed only when it changed. */
  async enrich(s) {
    if (s.kind !== 'background' || !ids.isJobId(s.id)) return s;
    const file = path.join(this.configDir, 'jobs', s.id, 'state.json');
    try {
      const st = await fs.promises.stat(file);
      if (!st.isFile() || st.size > MAX_STATE_BYTES) return s;
      let hit = this.jobs.get(s.id);
      if (!hit || hit.mtimeMs !== st.mtimeMs) {
        const job = pickJob(JSON.parse(await fs.promises.readFile(file, 'utf8')));
        // lastTerminalAt reproduces the terminal agent view's order (checked on 20 sessions, 2026-12-19).
        hit = { mtimeMs: st.mtimeMs, summary: model.summaryOf(job), updatedAt: Date.parse(job.lastTerminalAt || job.updatedAt) };
        this.jobs.set(s.id, hit);
      }
      return { ...s, summary: hit.summary, updatedAt: Number.isFinite(hit.updatedAt) ? hit.updatedAt : undefined };
    } catch {
      return s;
    }
  }

  /** Drop cached job summaries of jobs that are no longer listed. */
  forgetJobsNotIn(rows) {
    const listed = new Set(rows.map((s) => s.id));
    for (const id of this.jobs.keys()) if (!listed.has(id)) this.jobs.delete(id);
  }
}

module.exports = { AgentsSource, hasConversation, transcriptOf };
