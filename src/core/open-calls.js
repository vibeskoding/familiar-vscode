'use strict';
// Every tool call of a session that has no result yet, from its own transcript AND from its sub-agents' files (no `vscode` import). A
// sub-agent's permission prompt is recorded only in `<session>/subagents/agent-<id>.jsonl`, so the main transcript alone cannot name it.
// The rule: anything not fully read (no transcript, an unreadable or damaged file, an entry that was skipped) means `complete: false`, and
// the caller then offers no key. Complexity: one stat per file per call and a read of what was appended (src/core/call-tracker.js).
const fs = require('fs');
const path = require('path');
const { fingerprint } = require('./pending-call');
const { kindOf } = require('./hook-protocol');
const { CallTracker } = require('./call-tracker');
const { sideDirOf, readMeta, FILE_NAME } = require('./agents-side');

/** These wait for their own agent and never show a permission prompt themselves. */
const NEVER_PROMPT = new Set(['Agent', 'Task']);
/** Looks like an agent's transcript: one that FILE_NAME refuses is an entry that was skipped. */
const AGENT_FILE = /^agent-.*\.jsonl$/;
/** Sub-agent folders nest (a workflow's agents have their own folder). */
const MAX_DEPTH = 4;

/** The name an agent was given, else what it was asked for, else its type. */
const nameOf = (meta) => meta.name || meta.description || meta.agentType || '';

class OpenCalls {
  /** `locate(sessionId)` resolves the file of the session's own transcript (undefined: none found). */
  constructor({ locate }) {
    this.locate = locate;
    /** file -> CallTracker */
    this.trackers = new Map();
    /** call id -> the tracker of the file that holds it, so an answer is confirmed from that file. */
    this.where = new Map();
  }

  async folderOf(sessionId) {
    const file = await this.locate(sessionId);
    return file ? sideDirOf(file, sessionId) : undefined;
  }

  /** The agent files under `dir`; `state.complete` goes false for a folder that cannot be listed and for every entry that is skipped. */
  async files(dir, state, depth = 0) {
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (e.code !== 'ENOENT') state.complete = false;
      return [];
    }
    const out = [];
    for (const entry of entries) {
      const target = path.join(dir, entry.name);
      const named = FILE_NAME.exec(entry.name);
      if (entry.isDirectory() && depth < MAX_DEPTH) out.push(...(await this.files(target, state, depth + 1)));
      else if (entry.isFile() && named) out.push({ file: target, agentId: named[1] });
      else if (entry.isDirectory() || entry.isSymbolicLink() || AGENT_FILE.test(entry.name)) state.complete = false;
    }
    return out;
  }

  /** The open calls of one file (of sub-agent `agentId`, or the session's own); marks `state` when the file was not fully read. Rejects when it cannot be read. */
  async read(file, state, side, agentId) {
    let tracker = this.trackers.get(file);
    if (!tracker) {
      tracker = new CallTracker(file, { side });
      this.trackers.set(file, tracker);
    }
    const found = await tracker.read();
    if (!found.complete) state.complete = false;
    for (const call of found.calls) this.where.set(call.id, tracker);
    if (state.resolved) state.resolved.push(...(found.resolved || []).map((r) => (agentId ? { ...r, agentId } : r)));
    return found.calls;
  }

  /** The open calls of one agent file, or none for a file not written since `since` (the process that wrote it is gone). */
  async side({ file, agentId }, since, state) {
    if ((await fs.promises.stat(file)).mtimeMs < since) return [];
    const calls = await this.read(file, state, true, agentId);
    const meta = calls.length ? await readMeta(file.replace(/\.jsonl$/, '.meta.json')) : {};
    const agent = nameOf(meta);
    // Every name the CLI may put in the dialog's title, so a dialog is bound to this agent (dialog-signatures.js).
    const agentLabels = [...new Set([meta.name, meta.description, meta.agentType].filter(Boolean))];
    return calls.map((call) => ({ ...call, agentId, agent, agentLabels }));
  }

  /** `{ calls, resolved?, complete }`: every call with no result that could be showing a prompt (each with `at`, its record time); `resolved` on request. `since` is when the session's process started (epoch ms). */
  async list(sessionId, { since = 0, resolved = false } = {}) {
    // The resolved calls are copied only for the one caller that needs them (O(resolved calls)).
    const state = { complete: true, resolved: resolved ? [] : undefined };
    const calls = [];
    const tried = async (read) => {
      try {
        calls.push(...(await read()));
      } catch {
        state.complete = false;
      }
    };
    let main;
    await tried(async () => {
      main = await this.locate(sessionId);
      if (main) return this.read(main, state, false);
      state.complete = false;
      return [];
    });
    for (const found of main ? await this.files(sideDirOf(main, sessionId), state) : []) await tried(() => this.side(found, since, state));
    return {
      calls: calls.filter((call) => !NEVER_PROMPT.has(call.name)).map((call) => {
        const input = call.input && typeof call.input === 'object' && !Array.isArray(call.input) ? call.input : {};
        return { ...call, input, kind: kindOf(call.name), fingerprint: fingerprint(call.name, input) };
      }),
      // The calls that got their result, with their record times: what a hook request could also have been about (hook-asked.js).
      ...(state.resolved ? { resolved: state.resolved } : {}),
      complete: state.complete,
    };
  }

  /** True when the file that holds call `callId` shows its result. A call never seen, or a read that fails, is no proof (rejects). */
  async answered(sessionId, callId) {
    const tracker = this.where.get(callId);
    if (!tracker) return false;
    await tracker.read();
    return tracker.done.has(callId);
  }

  /** The name of the sub-agent `agentId` of the session, or ''. */
  async agentName(sessionId, agentId) {
    const dir = await this.folderOf(sessionId);
    if (!dir || !FILE_NAME.test(`agent-${agentId}.jsonl`)) return '';
    return nameOf(await readMeta(path.join(dir, `agent-${agentId}.meta.json`)));
  }
}

module.exports = { OpenCalls, NEVER_PROMPT };
