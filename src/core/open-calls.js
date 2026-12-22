'use strict';
// Every tool call of a session that has no result yet, from its own transcript AND from its sub-agents' files (no `vscode` import). A
// sub-agent's permission prompt is recorded only in `<session>/subagents/agent-<id>.jsonl`, so the main transcript alone cannot name it.
// `complete` is false when a file or folder could not be read: the caller then treats the open call as unknown and offers no key.
// Complexity: one stat per sub-agent file per call, and a tail read only of a file whose size or time changed; O(files) space.
const fs = require('fs');
const path = require('path');
const { openCalls, hasResult } = require('./pending-call');
const { RecordTail } = require('./record-tail');
const { sideDirOf, readMeta } = require('./agents-side');

/** These wait for their own agent and never show a permission prompt themselves. */
const NEVER_PROMPT = new Set(['Agent', 'Task']);
const FILE_NAME = /^agent-([A-Za-z0-9_-]{1,64})\.jsonl$/;
/** Sub-agent folders nest (a workflow's agents have their own folder). */
const MAX_DEPTH = 4;
const WINDOW_BYTES = 262144;

/** The name an agent was given, else what it was asked for, else its type. */
const nameOf = (meta) => meta.name || meta.description || meta.agentType || '';

class OpenCalls {
  /** `records(sessionId)` resolves the main transcript tail; `locate(sessionId)` its file (undefined: none). */
  constructor({ records, locate }) {
    this.records = records;
    this.locate = locate;
    /** file -> { stamp, calls, agent } */
    this.cache = new Map();
    /** call id -> sub-agent file, so an answer can be confirmed from the file that holds the call. */
    this.where = new Map();
  }

  async folderOf(sessionId) {
    const file = await this.locate(sessionId);
    return file ? sideDirOf(file, sessionId) : undefined;
  }

  /** The agent files under `dir`; `state.complete` goes false when a folder that exists cannot be listed. */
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
    }
    return out;
  }

  /** The open calls of one agent file, or none for a file not written since `since` (the process that wrote it is gone). */
  async side({ file, agentId }, since) {
    const stat = await fs.promises.stat(file);
    if (stat.mtimeMs < since) return [];
    const stamp = `${stat.size}:${stat.mtimeMs}`;
    let hit = this.cache.get(file);
    if (!hit || hit.stamp !== stamp) {
      const records = await new RecordTail(file, { windowBytes: WINDOW_BYTES }).read();
      const calls = openCalls(records, { side: true });
      const agent = calls.length ? nameOf(await readMeta(file.replace(/\.jsonl$/, '.meta.json'))) : '';
      hit = { stamp, calls: calls.map((call) => ({ ...call, agentId, agent })) };
      this.cache.set(file, hit);
    }
    for (const call of hit.calls) this.where.set(call.id, file);
    return hit.calls;
  }

  /** `{ calls, complete }`: every call with no result that could be showing a prompt. `since` is when the session's process started (epoch ms). */
  async list(sessionId, { since = 0 } = {}) {
    const state = { complete: true };
    const calls = openCalls(await this.records(sessionId));
    const dir = await this.folderOf(sessionId);
    for (const found of dir ? await this.files(dir, state) : []) {
      try {
        calls.push(...(await this.side(found, since)));
      } catch {
        state.complete = false;
      }
    }
    return { calls: calls.filter((call) => !NEVER_PROMPT.has(call.name)), complete: state.complete };
  }

  /** True when the transcript that holds call `callId` shows its result. */
  async answered(sessionId, callId) {
    const file = this.where.get(callId);
    if (!file) return hasResult(await this.records(sessionId), callId);
    return hasResult(await new RecordTail(file, { windowBytes: WINDOW_BYTES }).read(), callId, { side: true });
  }

  /** The name of the sub-agent `agentId` of the session, or ''. */
  async agentName(sessionId, agentId) {
    const dir = await this.folderOf(sessionId);
    if (!dir || !FILE_NAME.test(`agent-${agentId}.jsonl`)) return '';
    return nameOf(await readMeta(path.join(dir, `agent-${agentId}.meta.json`)));
  }
}

module.exports = { OpenCalls, NEVER_PROMPT };
