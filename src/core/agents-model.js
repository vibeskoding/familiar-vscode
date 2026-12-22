'use strict';
// The rows of the Agents pane from what the files say (no `vscode` import): the main agent, every sub-agent (the calls of the main
// transcript joined with the agent's own file) and every background command. `buildRows` is pure: the ledger, the sidechain summaries
// and the live facts go in, plain nodes come out. O(n log n) for n agents. State rules:
//  - a call that ended (a result, or a final `<task-notification>`) is done, failed or stopped;
//  - a call that has not ended is running while the session lives (a call that was not sent to the background also needs the session to
//    work); in a session that is gone, background work does not survive (stopping the process kills it), so it reads stopped;
//  - an agent that only its own file shows (started by another agent) is running while its parent runs and its file still grows
//    (**[UNVERIFIED]**: no record of the CLI says when such an agent ended; `NESTED_QUIET_MS` is the heuristic).
const { END_STATE } = require('./agents-ledger');
const { visibleLine } = require('./visible-text');

/** A nested agent whose file has not grown for this long, under a parent that no longer runs, is done. */
const NESTED_QUIET_MS = 120000;
const MAX_DEPTH = 64;
const finite = (v) => (Number.isFinite(v) ? v : undefined);
const clean = (text, max) => visibleLine(String(text || '')).slice(0, max);

/** The state of a call of the main transcript. `facts`: `{ live, working }`. */
function stateOfCall(call, note, facts) {
  const end = note ? END_STATE[note.status] : undefined;
  if (end) return end;
  if (call.ended !== undefined && !call.taskId) return call.error ? 'failed' : 'done';
  if (!facts.live) return 'stopped';
  return call.bg ? 'running' : facts.working ? 'running' : 'stopped';
}

function elapsed(startedAt, endedAt, state, now) {
  if (!Number.isFinite(startedAt)) return undefined;
  const end = state === 'running' ? now : endedAt;
  return Number.isFinite(end) && end >= startedAt ? end - startedAt : undefined;
}

/** `{ tokens, tools, ms }` with the final figure first (a notification, then the result), else what the agent's file shows so far. */
function figures(call, note, side, state, now) {
  const tally = call.tally || {};
  const final = state !== 'running';
  const fromFile = side && !final ? { tokens: side.ctx, tools: side.tools.size } : {};
  const sideTools = side && side.tools.size ? side.tools.size : undefined;
  return {
    tokens: finite(note && note.tokens) ?? finite(tally.tokens) ?? fromFile.tokens,
    tools: finite(note && note.tools) ?? finite(tally.tools) ?? fromFile.tools ?? sideTools,
    ms: finite(note && note.ms) ?? finite(tally.ms) ?? elapsed(call.at, (note && note.at) || call.ended, state, now),
  };
}

/**
 * The nodes in display order: `{ key, kind: 'main' | 'agent' | 'command', depth, label, task, state, tokens?, tools?, ms?, last?, output? }`.
 * `input`: `{ ledger, side (a Map of SideFiles summaries), now, live, working, main: { last?, since? } }`.
 */
function buildRows({ ledger, side, now, live, working, main = {} }) {
  const facts = { live, working };
  const byAgentId = new Map();
  const byUse = new Map();
  for (const entry of side.values()) {
    byAgentId.set(entry.id, entry);
    if (entry.meta && entry.meta.toolUseId) byUse.set(entry.meta.toolUseId, entry);
  }
  const nodes = [];
  const claimed = new Set();
  for (const call of ledger.calls.values()) {
    const note = ledger.noteOf(call);
    const state = stateOfCall(call, note, facts);
    const entry = call.kind === 'agent' ? byAgentId.get(call.agentId || (note && note.taskId)) || byUse.get(call.id) : undefined;
    if (entry) claimed.add(entry.id);
    const node = {
      key: call.id, kind: call.kind, parent: 'main', state, startedAt: call.at,
      label: clean(call.kind === 'agent' ? call.label : call.task || call.command.split('\n')[0], 300),
      task: clean(call.kind === 'agent' ? call.task : call.command, 600),
      ...figures(call, note, entry, state, now),
    };
    if (call.kind === 'command') {
      node.output = call.output || (note && note.outputFile) || undefined;
      node.taskId = call.taskId;
      delete node.tokens;
      delete node.tools;
    } else {
      node.file = entry ? entry.id : undefined;
      node.prompt = call.prompt;
      node.bg = call.bg;
      node.model = entry ? entry.model : undefined;
      if (entry && entry.last) node.last = entry.last.text;
    }
    nodes.push(node);
  }
  addNested({ nodes, side, claimed, now, facts });
  return order(nodes, { main, facts, working });
}

/** Agents that only their own file shows: parent is the agent whose file started them, else the main agent. */
function addNested({ nodes, side, claimed, now, facts }) {
  const owner = new Map();
  for (const entry of side.values()) for (const id of entry.spawned) owner.set(id, entry.id);
  const stateOf = new Map(nodes.filter((n) => n.file).map((n) => [n.file, n.state]));
  const pending = new Map([...side.values()].filter((e) => !claimed.has(e.id)).map((e) => [e.id, e]));
  const add = (entry, parentId) => {
    const parentState = parentId ? stateOf.get(parentId) : 'running';
    const recent = Number.isFinite(entry.lastAt) && now - entry.lastAt <= NESTED_QUIET_MS;
    const state = !facts.live ? 'stopped' : recent || parentState === 'running' ? 'running' : 'done';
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

const RANK = { running: 0, stopped: 1, failed: 1, done: 2 };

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
  const out = [{ key: 'main', kind: 'main', depth: 0, label: '', task: '', state: working ? 'working' : 'idle', ...(main.last ? { last: main.last } : {}), ...(Number.isFinite(main.ms) ? { ms: main.ms } : {}), ...(main.model ? { model: main.model } : {}), ...(Number.isFinite(main.ctx) ? { ctx: main.ctx } : {}) }];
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

module.exports = { readableModel, buildRows, runningCount, stateOfCall, NESTED_QUIET_MS };
