'use strict';
// The Agents pane of the Familiar chat panel on the host side: the rows (the main agent, every sub-agent and every background command)
// with live status, tokens, tools, elapsed time and last action; the detail of one row; the output of a background command; the inline
// transcript of an Agent row of the conversation; and the agent's own transcript in a read-only editor tab. Everything is read from the
// session's own files (the main jsonl and `<session id>/subagents/agent-*.jsonl`), read-only; nothing is ever written, and nothing is typed
// into a session. The page never sends a path or a session id: a row is named by its `ref` (made here), an Agent row of the transcript by
// the id of its tool call. Stopping ONE agent is not offered by the CLI outside its terminal screen (`claude stop` ends the whole job),
// so the pane says so and offers the terminal step. What was read of a session stays when its tab closes (the last few sessions), so a tab that
// is opened again reads only what was written since. Complexity: a refresh reads O(bytes added) and sorts O(n log n) for n agents.
const fs = require('fs');
const vscode = require('vscode');
const panelProtocol = require('../core/panel-protocol');
const protocol = require('../core/agents-protocol');
const composerProtocol = require('../core/composer-protocol');
const { MainLedger } = require('../core/agents-ledger');
const { SideFiles, sideDirOf, readDetail, readTrace, readTranscript, callLine } = require('../core/agents-side');
const { buildRows, runningCount, readableModel } = require('../core/agents-model');
const { readOutput, FIRST_BYTES, GROWTH } = require('../core/agents-output');
const { readLines } = require('../core/util');
const { visibleLine } = require('../core/visible-text');
const { NOOP } = require('./lifecycle');

/** The popup re-reads this often while it is open and visible (live, every second). */
const POLL_MS = 1000;
/** The chip's count may be this old (the composer asks about as often). */
const COUNT_MAX_AGE_MS = 1000;
/** Items of the inline transcript asked for in one page. */
const SUB_PAGE = 100;
/** Tool calls of the agent's own transcript view asked for in one page. */
const TRACE_PAGE = 100;
/** Bytes of the end of the main transcript read for the main agent's last action. */
const TAIL_BYTES = 128 * 1024;
/** Sessions whose readers are kept after their tab closed. Only a cache: one that was dropped is read again. */
const FILES_KEPT = 8;

/** Opaque, stable names for rows: `a1`, `a2`, ... by node key. */
class Refs {
  constructor() {
    this.byKey = new Map();
  }

  refOf(key) {
    let ref = this.byKey.get(key);
    if (!ref) {
      ref = `a${this.byKey.size + 1}`;
      this.byKey.set(key, ref);
    }
    return ref;
  }
}

const wireRow = (node, ref) => ({
  ref, kind: node.kind, depth: node.depth, label: node.label, task: node.task, state: node.state,
  ...(Number.isInteger(node.tokens) ? { tokens: node.tokens } : {}), ...(Number.isInteger(node.tools) ? { tools: node.tools } : {}),
  ...(Number.isFinite(node.ms) ? { ms: Math.floor(node.ms) } : {}), ...(node.last ? { last: node.last } : {}), ...(Number.isInteger(node.exit) ? { exit: node.exit } : {}),
  ...(node.kind === 'main' && node.model ? { model: node.model } : {}), ...(node.kind === 'main' && Number.isInteger(node.ctx) ? { ctx: node.ctx } : {}),
});

class PanelAgents {
  /**
   * `panels`: `{ post(entry, message), entries (Map), onEmit(listener) }`; `fileOf(entry)` the session's jsonl or undefined; `factsOf(entry)`
   * `{ live, working, waiting, model?, ctx? }`; `openFile(file)` (test seam: the agent's own file in the editor), `clock`, `pollMs`.
   */
  constructor({ panels, fileOf, factsOf, openFile, clock = Date.now, pollMs = POLL_MS }) {
    this.panels = panels;
    this.fileOf = fileOf;
    this.factsOf = factsOf;
    this.clock = clock;
    this.pollMs = pollMs;
    this.openFile = openFile || openInEditor;
    this.subscription = undefined;
    /** `{ ledger, side, reading }` by session file, the least recently used first. */
    this.files = new Map();
  }

  /** The readers of the session in `file`, kept across tabs. O(1). */
  filesOf(file, sessionId) {
    let kept = this.files.get(file);
    this.files.delete(file);
    if (!kept) kept = { ledger: new MainLedger({ file }), side: new SideFiles({ dir: sideDirOf(file, sessionId) }), reading: Promise.resolve() };
    this.files.set(file, kept);
    if (this.files.size > FILES_KEPT) this.files.delete(this.files.keys().next().value);
    return kept;
  }

  /** Read what was written; one read of a session at a time, whichever tab asks. Resolves whether the session's own file grew. */
  update(kept) {
    const run = kept.reading.catch(NOOP).then(async () => {
      const changed = await kept.ledger.update();
      await kept.side.update();
      return changed;
    });
    kept.reading = run;
    return run;
  }

  /** Add the handlers of the page's `agents.*` messages to `router`, and listen for the Agents menu row and chip. */
  attach(router) {
    const guarded = (fn) => async (entry, msg) => {
      try {
        await fn(entry, msg);
      } catch {
        // A read that fails leaves the pane as it was; the next poll tries again.
      }
    };
    router
      .on('agents.open', guarded((e, m) => this.onOpen(e, m.open)))
      .on('agents.detail', guarded((e, m) => this.onDetail(e, m.ref)))
      .on('agents.transcript', guarded((e, m) => this.onTranscript(e, m.ref)))
      .on('agents.output', guarded((e, m) => this.onOutput(e, m.ref, m.bytes)))
      .on('agents.sub', guarded((e, m) => this.onSub(e, m.id, m.before)))
      .on('agents.trace', guarded((e, m) => this.onTrace(e, m.ref, m.before)));
    if (this.panels.onEmit) {
      this.subscription = this.panels.onEmit((event) => {
        if (!event || event.type !== composerProtocol.EVENTS.menuAction || event.row !== 'agents') return;
        const entry = this.panels.entries.get(event.sessionId);
        if (entry && !entry.disposed) this.panels.post(entry, panelProtocol.message('agents.show', event.text === 'tasks' ? { section: 'tasks' } : {}));
      });
    }
    return this;
  }

  state(entry) {
    if (!entry.agents) entry.agents = { kept: undefined, ledger: undefined, side: undefined, refs: new Refs(), nodes: new Map(), rows: [], rev: 0, open: false, timer: undefined, signature: '', at: 0, busy: undefined, main: {} };
    return entry.agents;
  }

  // ---------- reading ----------

  /** Read the session's files once (concurrent callers share the read) and rebuild the rows; resolves to them. Failures keep the last rows. */
  refresh(entry, { maxAgeMs = 0 } = {}) {
    const st = this.state(entry);
    if (st.busy) return st.busy;
    if (maxAgeMs > 0 && this.clock() - st.at < maxAgeMs && st.rows.length) return Promise.resolve(st.rows);
    st.busy = this.read(entry, st).catch(NOOP).then(() => {
      st.busy = undefined;
      return st.rows;
    });
    return st.busy;
  }

  async read(entry, st) {
    const sessionId = entry.state.sessionId;
    const file = sessionId ? this.fileOf(entry) : undefined;
    const facts = this.factsOf(entry);
    if (file && (!st.kept || st.kept.ledger.file !== file)) {
      st.kept = this.filesOf(file, sessionId);
      st.ledger = st.kept.ledger;
      st.side = st.kept.side;
      st.main = {};
    }
    st.main.model = readableModel(facts.model);
    st.main.ctx = facts.ctx;
    if (st.ledger) {
      const changed = await this.update(st.kept);
      if (changed || st.main.last === undefined) st.main.last = await mainLast(st.ledger.file);
    }
    const now = this.clock();
    const nodes = st.ledger
      ? buildRows({ ledger: st.ledger, side: st.side.agents, now, live: facts.live, working: facts.working, waiting: facts.waiting, since: facts.since, main: st.main })
      : buildRows({ ledger: { calls: new Map(), noteOf: () => undefined }, side: new Map(), now, live: facts.live, working: facts.working, waiting: facts.waiting });
    st.nodes = new Map(nodes.map((n) => [n.key, n]));
    st.rows = nodes.map((n) => ({ ...n, ref: st.refs.refOf(n.key) }));
    st.at = st.ledger ? now : 0;
  }

  /** The rows (the main agent, agents, background commands) read at most `maxAgeMs` ago, for the composer's list and counts. */
  rows(entry, maxAgeMs = COUNT_MAX_AGE_MS) {
    return this.refresh(entry, { maxAgeMs });
  }

  /** How many agents and background commands run now (the footer chip). */
  async count(entry) {
    const rows = await this.refresh(entry, { maxAgeMs: COUNT_MAX_AGE_MS });
    return runningCount(rows);
  }

  // ---------- the pane ----------

  async onOpen(entry, open) {
    const st = this.state(entry);
    st.open = open;
    this.stopTimer(st);
    if (!open) return;
    st.signature = '';
    await this.publish(entry);
    this.startTimer(entry);
  }

  startTimer(entry) {
    const st = this.state(entry);
    this.stopTimer(st);
    if (entry.disposed || !st.open) return;
    st.timer = setInterval(() => this.publish(entry).catch(NOOP), this.pollMs);
  }

  stopTimer(st) {
    if (st.timer !== undefined) clearInterval(st.timer);
    st.timer = undefined;
  }

  /** The tab was shown or hidden: a hidden tab reads nothing, and its page is rebuilt (closed) when it comes back. */
  onVisible(entry, visible) {
    const st = this.state(entry);
    if (!visible) {
      st.open = false;
      this.stopTimer(st);
    }
  }

  drop(entry) {
    const st = this.state(entry);
    st.open = false;
    this.stopTimer(st);
  }

  /** Send the rows when they changed (a running row's elapsed time is left out of the comparison: the page counts it). */
  async publish(entry) {
    const st = this.state(entry);
    if (entry.disposed || !st.open) return;
    const rows = (await this.refresh(entry)).map((n) => wireRow(n, n.ref));
    if (entry.disposed || !st.open) return;
    const signature = JSON.stringify(rows.map((r) => (r.state === 'running' || r.state === 'working' ? { ...r, ms: undefined } : r)));
    if (signature === st.signature) return;
    st.signature = signature;
    st.rev += 1;
    this.panels.post(entry, panelProtocol.message('agents.rows', { rev: st.rev, rows, running: runningCount(rows) }));
  }

  node(entry, ref) {
    const st = this.state(entry);
    return st.rows.find((n) => n.ref === ref || n.key === ref);
  }

  async onDetail(entry, ref) {
    const node = this.node(entry, ref);
    if (!node) return;
    const st = this.state(entry);
    const side = node.file && st.side ? st.side.agents.get(node.file) : undefined;
    let prompt = node.kind === 'agent' ? node.prompt || null : null;
    let report = null;
    let reportAt;
    let total = 0;
    if (side) {
      const detail = await readDetail(side.file);
      if (detail.prompt) prompt = detail.prompt;
      if (detail.report && node.state !== 'running') ({ report, reportAt } = detail);
      total = detail.total;
    }
    if (entry.disposed) return;
    const model = readableModel(node.model);
    this.panels.post(entry, panelProtocol.message('agents.detail', {
      ref, prompt, report,
      ...(reportAt === undefined ? {} : { reportAt }), agentType: node.label, ...(model ? { model } : {}), ...(node.bg ? { mode: 'background' } : {}),
      total, canOpen: Boolean(side), canStop: false,
    }));
  }

  /** The agent's own file in the editor, read-only for the session (the file is the CLI's; Familiar never writes it). */
  async onTranscript(entry, ref) {
    const node = this.node(entry, ref);
    const st = this.state(entry);
    const side = node && node.file && st.side ? st.side.agents.get(node.file) : undefined;
    if (side) await this.openFile(side.file);
  }

  /** A page of the agent's tool calls as rows the page draws like the main transcript's: the last TRACE_PAGE, or the page before `before`. */
  async onTrace(entry, ref, before) {
    const node = this.node(entry, ref);
    const st = this.state(entry);
    const side = node && node.file && st.side ? st.side.agents.get(node.file) : undefined;
    if (!side) {
      this.panels.post(entry, panelProtocol.message('agents.traceRows', { ref, state: 'none', total: 0, from: 0, rows: [] }));
      return;
    }
    const from = before === undefined ? undefined : Math.max(0, before - TRACE_PAGE);
    const page = await readTrace(side.file, { cwd: entry.state.cwd, from, count: before === undefined ? TRACE_PAGE : before - from });
    if (entry.disposed) return;
    this.panels.post(entry, panelProtocol.message('agents.traceRows', { ref, state: 'ok', total: page.total, from: page.from, rows: page.rows }));
  }

  async onOutput(entry, ref, bytes) {
    const node = this.node(entry, ref);
    if (!node || node.kind !== 'command') return;
    const asked = bytes === undefined ? FIRST_BYTES : Math.min(bytes, protocol.MAX_OUTPUT_BYTES);
    const out = await readOutput(node.output, node.taskId || '', asked);
    if (entry.disposed) return;
    this.panels.post(entry, panelProtocol.message('agents.outputText', { ref, ...out, bytes: out.bytes, size: out.size }));
  }

  /** The inline transcript of the Agent row whose tool call is `id`: the last SUB_PAGE items, or the page before item `before`. */
  async onSub(entry, id, before) {
    await this.refresh(entry, { maxAgeMs: COUNT_MAX_AGE_MS });
    const st = this.state(entry);
    const node = st.nodes.get(id);
    const side = node && node.file && st.side ? st.side.agents.get(node.file) : undefined;
    if (!side) {
      this.panels.post(entry, panelProtocol.message('agents.subItems', { id, state: 'none', total: 0, from: 0, items: [] }));
      return;
    }
    const from = before === undefined ? undefined : Math.max(0, before - SUB_PAGE);
    const count = before === undefined ? SUB_PAGE : before - from;
    const page = await readTranscript(side.file, { from, count });
    if (entry.disposed) return;
    this.panels.post(entry, panelProtocol.message('agents.subItems', { id, state: 'ok', total: page.total, from: page.from, items: page.items }));
  }

  dispose() {
    if (this.subscription) this.subscription.dispose();
  }
}

/** The agent's file in the editor itself (`vscode.open` streams a large file; nothing is copied into memory here), read-only for this session. */
async function openInEditor(file) {
  await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file), { preview: true });
  try {
    await vscode.commands.executeCommand('workbench.action.files.setActiveEditorReadonlyInSession');
  } catch {
    // An editor that lacks the command (before 1.79) shows the file writable: the user's own choice, nothing of ours writes it.
  }
}

/** The main agent's last action: the last tool call or text of the last records of the file (a window that starts mid-line drops its first line). */
async function mainLast(file) {
  let last;
  try {
    const { size } = await fs.promises.stat(file);
    for await (const line of readLines(file, { start: Math.max(0, size - TAIL_BYTES) })) {
      if (!line.includes('"type":"assistant"') || line.includes('"isSidechain":true')) continue;
      let doc;
      try {
        doc = JSON.parse(line);
      } catch {
        continue;
      }
      const blocks = doc && doc.message && Array.isArray(doc.message.content) ? doc.message.content : [];
      for (const block of blocks) {
        if (block && block.type === 'tool_use') last = callLine(block).target;
        else if (block && block.type === 'text' && typeof block.text === 'string' && block.text.trim()) last = visibleLine(block.text.trim().split('\n')[0]).slice(0, 400);
      }
    }
  } catch {
    return '';
  }
  return last || '';
}

module.exports = { PanelAgents, Refs, POLL_MS };
