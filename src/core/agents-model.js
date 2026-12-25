'use strict';
// The rows of the Agents pane from what the files say (no `vscode` import): the main agent, every sub-agent (the calls of the main
// transcript joined with the agent's own file) and every background command. `buildRows` is pure: the ledger, the sidechain summaries
// and the live facts go in, plain nodes come out. O(n log n) for n agents. State rules (a row says "running" only on evidence that it runs):
//  - a call that ended (a tool result, an error result such as a refused spawn, or a final `<task-notification>`, which may name several
//    tasks at once) is done, failed or stopped; a task a `TaskStop` ended (no notification) is stopped;
//  - a background command belongs to the whole process, so the ones sub-agents started are listed too (the CLI's own count has them);
//    one whose agent was stopped or failed is stopped with it (seen on CLI 2.1.348: its process is gone and nothing says so); a Monitor
//    whose expiry notice came at or after its deadline is done (its notices carry no status; `expiryOf` in agents-ledger.js);
//  - a call that has not ended runs only while the session lives AND there is a sign of life: a call that was not sent to the background
//    belongs to the turn in progress (it started after the last prompt and the session works); a background call started in this process
//    (after the job's start time, when known) and, for an agent with its own file, whose file grew within BG_QUIET_MS;
//  - anything else has no result and no sign of life: "unknown" (shown "No result"), never "running";
//  - an agent that only its own file shows (started by another agent) is running while its file grows: written within
//    NESTED_QUIET_MS, or within BG_QUIET_MS under a parent agent that runs. The main agent as parent is no sign of life
//    (**[UNVERIFIED]**: no record of the CLI says when such an agent ended; `NESTED_QUIET_MS` is the heuristic).
const { END_STATE, expiryOf, expiriesOf } = require('./agents-ledger');
const { visibleLine } = require('./visible-text');

/** A nested agent whose file has not grown for this long, under a parent that no longer runs, is done. */
const NESTED_QUIET_MS = 120000;
/** A background agent whose own file has not grown for this long, with no result, shows no sign of life. */
const BG_QUIET_MS = 600000;
/** A call may be logged this long before the job's recorded start (two clocks). */
const START_SLACK_MS = 2000;
const MAX_DEPTH = 64;
const finite = (v) => (Number.isFinite(v) ? v : undefined);
const clean = (text, max) => visibleLine(String(text || '')).slice(0, max);

/**
 * The state of a call of the main transcript. `facts`: `{ live, working, since? }` (`since`: when the job's process started, ms);
 * `ctx`: `{ now, entry (the agent's own file summary), lastPromptAt, stopped?, expiredAt? (when a Monitor ended by its expiry) }`. O(1).
 */
function stateOfCall(call, note, facts, ctx = {}) {
  const end = note ? END_STATE[note.status] : undefined;
  if (end) return end;
  if (ctx.stopped && (ctx.stopped.has(call.taskId) || ctx.stopped.has(call.agentId))) return 'stopped';
  if (ctx.expiredAt !== undefined) return 'done';
  if (call.ended !== undefined && !call.taskId) return call.error ? 'failed' : 'done';
  if (call.error) return 'failed';
  if (!facts.live) return 'unknown';
  if (call.bg) {
    if (Number.isFinite(facts.since) && Number.isFinite(call.at) && call.at < facts.since - START_SLACK_MS) return 'unknown';
    const entry = ctx.entry;
    if (entry && Number.isFinite(entry.lastAt) && Number.isFinite(ctx.now) && ctx.now - entry.lastAt > BG_QUIET_MS) return 'unknown';
    return 'running';
  }
  if (!facts.working) return 'unknown';
  return Number.isFinite(ctx.lastPromptAt) && Number.isFinite(call.at) && call.at < ctx.lastPromptAt - START_SLACK_MS ? 'unknown' : 'running';
}

function elapsed(startedAt, endedAt, state, now) {
  if (!Number.isFinite(startedAt)) return undefined;
  const end = state === 'running' ? now : endedAt;
  return Number.isFinite(end) && end >= startedAt ? end - startedAt : undefined;
}

/** `{ tokens, tools, ms }` with the final figure first (a notification, then the result), else what the agent's file shows so far. `end`: an end time no notification gives (a Monitor's expiry). */
function figures(call, note, side, state, now, end) {
  const tally = call.tally || {};
  const final = state !== 'running';
  const fromFile = side && !final ? { tokens: side.ctx, tools: side.tools.size } : {};
  const sideTools = side && side.tools.size ? side.tools.size : undefined;
  return {
    tokens: finite(note && note.tokens) ?? finite(tally.tokens) ?? fromFile.tokens,
    tools: finite(note && note.tools) ?? finite(tally.tools) ?? fromFile.tools ?? sideTools,
    ms: finite(note && note.ms) ?? finite(tally.ms) ?? elapsed(call.at, (note && note.at) || end || call.ended, state, now),
  };
}

/**
 * The nodes in display order: `{ key, kind: 'main' | 'agent' | 'command', depth, label, task, state, tokens?, tools?, ms?, last?, output? }`.
 * `input`: `{ ledger, side (a Map of SideFiles summaries), now, live, working, main: { last?, since? } }`.
 */
function buildRows({ ledger, side, now, live, working, waiting, since, main = {} }) {
  const facts = { live, working, waiting, since };
  const byAgentId = new Map();
  const byUse = new Map();
  for (const entry of side.values()) {
    byAgentId.set(entry.id, entry);
    if (entry.meta && entry.meta.toolUseId) byUse.set(entry.meta.toolUseId, entry);
  }
  const nodes = [];
  const claimed = new Set();
  const ledgers = [ledger, ...[...side.values()].map((e) => e.shells).filter(Boolean)];
  const stopped = new Set(ledgers.flatMap((l) => [...(l.stopped || [])]));
  for (const call of latestPerAgent(ledger)) {
    const note = ledger.noteOf(call);
    const entry = byAgentId.get(call.agentId || (note && note.taskId)) || byUse.get(call.id);
    const state = stateOfCall(call, note, facts, { now, entry, stopped, lastPromptAt: ledger.lastPromptAt });
    if (entry) claimed.add(entry.id);
    const node = {
      key: call.id, kind: 'agent', parent: 'main', state, startedAt: call.at, label: clean(call.label, 300), task: clean(call.task, 600),
      ...figures(call, note, entry, state, now),
      file: entry ? entry.id : undefined, prompt: call.prompt, bg: call.bg, model: entry ? entry.model : undefined,
    };
    if (entry && entry.last) node.last = entry.last.text;
    nodes.push(node);
  }
  addNested({ nodes, side, claimed, now, facts, stopped });
  addCommands({ nodes, ledger, side, now, facts, stopped, expiries: expiriesOf(ledgers) });
  return order(nodes, { main, facts, working });
}

/** The agent calls of the transcript, one per agent id: a later call that names the same agent replaces the earlier one. O(calls). */
function latestPerAgent(ledger) {
  const byId = new Map();
  for (const call of ledger.calls.values()) {
    if (call.kind !== 'agent') continue;
    const note = ledger.noteOf(call);
    byId.set(call.agentId || (note && note.taskId) || call.id, call);
  }
  return byId.values();
}

const DEAD_OWNER = new Set(['stopped', 'failed']);
const EXIT_CODE = /exit code (\d{1,3})\)?\s*$/;

/** The background commands of the main transcript and of every sub-agent. O(commands + agents). */
function addCommands({ nodes, ledger, side, now, facts, stopped, expiries }) {
  const stateOfAgent = new Map(nodes.filter((n) => n.file).map((n) => [n.file, n.state]));
  const sources = [{ own: ledger }, ...[...side.values()].filter((e) => e.shells).map((e) => ({ own: e.shells, owner: e.id }))];
  for (const { own, owner } of sources) {
    for (const call of own.calls.values()) {
      if (call.kind !== 'command') continue;
      const note = own.noteOf(call) || ledger.noteOf(call);
      const expiredAt = expiryOf(call, expiries);
      let state = stateOfCall(call, note, facts, { now, stopped, expiredAt, lastPromptAt: ledger.lastPromptAt });
      if (state === 'running' && DEAD_OWNER.has(stateOfAgent.get(owner))) state = 'stopped';
      const exit = EXIT_CODE.exec((note && note.summary) || '');
      const { ms } = figures(call, note, undefined, state, now, expiredAt);
      nodes.push({
        key: call.id, kind: 'command', parent: 'main', state, startedAt: call.at, ms,
        label: clean(call.task || call.command.split('\n')[0], 300), task: clean(call.command, 600),
        ...(exit && state === 'failed' ? { exit: Number(exit[1]) } : {}),
        output: call.output || (note && note.outputFile) || undefined, taskId: call.taskId,
      });
    }
  }
}

/** Agents that only their own file shows: parent is the agent whose file started them, else the main agent. */
function addNested({ nodes, side, claimed, now, facts, stopped }) {
  const owner = new Map();
  for (const entry of side.values()) for (const id of entry.spawned) owner.set(id, entry.id);
  const stateOf = new Map(nodes.filter((n) => n.file).map((n) => [n.file, n.state]));
  const pending = new Map([...side.values()].filter((e) => !claimed.has(e.id)).map((e) => [e.id, e]));
  const add = (entry, parentId) => {
    const quiet = Number.isFinite(entry.lastAt) ? now - entry.lastAt : Infinity;
    const alive = quiet <= NESTED_QUIET_MS || (stateOf.get(parentId) === 'running' && quiet <= BG_QUIET_MS);
    const state = !facts.live ? 'unknown' : stopped.has(entry.id) ? 'stopped' : alive ? 'running' : 'done';
    stateOf.set(entry.id, state);
    nodes.push({
      key: `side:${entry.id}`, kind: 'agent', file: entry.id, parent: parentId ? parentKey(nodes, parentId) : 'main', state, startedAt: entry.firstAt,
      label: clean((entry.meta && (entry.meta.agentType || entry.meta.name)) || 'agent', 300), task: clean(entry.meta && entry.meta.description, 600),
      tokens: finite(entry.ctx), tools: entry.tools.size || undefined, bg: true, model: entry.model,
      ms: Number.isFinite(entry.firstAt) ? (state === 'running' ? now : entry.lastAt) - entry.firstAt : undefined, last: entry.last ? entry.last.text : undefined,
    });
    pending.delete(entry.id);
  };
  // A parent may itself be nested: settle in passes, each pass adds the agents whose parent is settled.
  let progress = true;
  while (pending.size && progress) {
    progress = false;
    for (const entry of [...pending.values()]) {
      const parentId = owner.get(entry.meta && entry.meta.toolUseId);
      if (parentId && pending.has(parentId)) continue;
      add(entry, parentId);
      progress = true;
    }
  }
  // What is left names a parent that is waiting on it (a cycle in a corrupt file): listed at the top level, never dropped.
  for (const entry of [...pending.values()]) add(entry, undefined);
}

const parentKey = (nodes, fileId) => (nodes.find((n) => n.file === fileId) || { key: 'main' }).key;

const RANK = { running: 0, unknown: 1, stopped: 1, failed: 1, done: 2 };

/** Main row, then agents as a tree (running first, newest first), then background commands (running first, newest first). */
function order(nodes, { main, facts, working }) {
  const children = new Map();
  for (const n of nodes.filter((x) => x.kind === 'agent')) {
    const list = children.get(n.parent) || [];
    list.push(n);
    children.set(n.parent, list);
  }
  const sorter = (a, b) => (RANK[a.state] - RANK[b.state]) || ((b.startedAt || 0) - (a.startedAt || 0));
  for (const list of children.values()) list.sort(sorter);
  const out = [{ key: 'main', kind: 'main', depth: 0, label: '', task: '', state: facts.waiting ? 'input' : working ? 'working' : 'idle', ...(main.last ? { last: main.last } : {}), ...(Number.isFinite(main.ms) ? { ms: main.ms } : {}), ...(main.model ? { model: main.model } : {}), ...(Number.isFinite(main.ctx) ? { ctx: main.ctx } : {}) }];
  const seen = new Set();
  const walk = (key, depth) => {
    for (const n of children.get(key) || []) {
      if (seen.has(n.key) || depth > MAX_DEPTH) continue;
      seen.add(n.key);
      out.push({ ...n, depth });
      walk(n.key, depth + 1);
    }
  };
  walk('main', 1);
  // A nested agent whose parent was dropped (a cycle in a corrupt file) would vanish: list it at the top level instead.
  for (const n of nodes.filter((x) => x.kind === 'agent' && !seen.has(x.key))) out.push({ ...n, depth: 1 });
  out.push(...nodes.filter((n) => n.kind === 'command').sort(sorter).map((n) => ({ ...n, depth: 0 })));
  return out;
}

/** How many agents and background commands run now (the chip of the composer). O(n). */
const runningCount = (rows) => rows.filter((r) => r.kind !== 'main' && r.state === 'running').length;

const FAMILY = Object.freeze({ opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' });
const MODEL_ID = /^(?:claude-)?(opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{6,8})?(?:\[[^\]]*\])?$/;

/** The readable name of a model id: `claude-opus-5-5` and `opus-5-5` give "Opus 5.5"; an id of another shape is shown as it is, without a `claude-` prefix. O(1). */
function readableModel(id) {
  if (typeof id !== 'string' || !id) return undefined;
  const m = MODEL_ID.exec(id.trim());
  if (!m) return id.replace(/^claude-/, '').slice(0, 80);
  return `${FAMILY[m[1]]} ${m[2]}${m[3] === undefined ? '' : `.${m[3]}`}`;
}

module.exports = { readableModel, buildRows, runningCount, stateOfCall, NESTED_QUIET_MS, BG_QUIET_MS };
