#!/usr/bin/env node
'use strict';
// Runs Familiar's real listing, search index and refresh code (src/core) against a folder made by tools/bench/generate.js
// and prints one JSON summary on stdout (progress goes to stderr).
//
//   nice -n 10 node tools/bench/run.js --dir <folder given to generate.js> [--index-mb 64] [--grow 25] [--json-out file]
//
// Code paths, in the order the extension reaches them (the extension host is one process, so all phases share one):
//   projectsCold / projectsWarm   ProjectsSource.list           (extension.js scanProjects, every 60 s while a view shows it)
//   agentsCold / agentsWarm       AgentsSource.list             (extension.js pollAgents; the `claude agents` call is answered from
//                                                                agents.json and the process table is empty, so the CLI and `ps` are not measured)
//   pendingCold                   PendingTracker.observe        (pollAgents: the last 4 MiB of each running job's transcript)
//   viewModel                     buildProjectTree, folderGroups (views.js ProjectsProvider.roots, Background grouping)
//   indexBuild                    SearchIndex.build             (searching.js prebuild, 20 s after the first scan)
//   searchCommon / searchRare ... SearchIndex.gather + searchEntriesChunked (searching.js run)
//   projectsAfterGrow             ProjectsSource.list after `--grow` transcripts got one record appended (the tree is changed)
// Per phase: wall time, the longest event-loop delay (perf_hooks.monitorEventLoopDelay at 10 ms resolution; the reported
// block is that value minus the resolution), and the peak heap. A forced GC at the end of a phase gives the heap the
// phase keeps. The search index uses the extension's defaults (64 MiB in total, 4 MiB per file) unless --index-mb says else.
// Time O(work of the code under test); memory O(its caches).
const fs = require('fs');
const os = require('os');
const path = require('path');
const v8 = require('v8');
const vm = require('vm');
const { parseArgs } = require('util');
const { performance, monitorEventLoopDelay } = require('perf_hooks');
const model = require('../../src/core/model');
const projects = require('../../src/core/projects');
const search = require('../../src/core/search');
const sources = require('../../src/core/sources');
const tasks = require('../../src/core/tasks');
const grouping = require('../../src/core/grouping');
const ids = require('../../src/core/ids');
const { refuseRealConfig, realPathOf, isWithin } = require('./generate');

const MIB = 1024 * 1024;
const NS_PER_MS = 1e6;
const RESOLUTION_MS = 10;
const SAMPLE_MS = 5;
const SETTLE_MS = 3 * RESOLUTION_MS;
const WARM_RUNS = 3;
const DEFAULT_INDEX_MB = 64;
const DEFAULT_GROW = 25;
const ROUND = 10;

let forceGc;
/** A full garbage collection; the flag is switched on at the first call, so requiring this file changes nothing. */
function collect() {
  if (!forceGc) {
    v8.setFlagsFromString('--expose-gc');
    forceGc = vm.runInNewContext('gc');
  }
  forceGc();
}

const round = (n) => Math.round(n * ROUND) / ROUND;
const mb = (bytes) => round(bytes / MIB);
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => process.stderr.write(`${message}\n`);

/** Samples heap and resident memory every SAMPLE_MS and when asked; `take()` returns the peaks since the last `take()`. */
class MemoryWatch {
  constructor() {
    this.peak = { heap: 0, rss: 0 };
    this.timer = setInterval(() => this.sample(), SAMPLE_MS);
    this.timer.unref();
  }

  sample() {
    const m = process.memoryUsage();
    this.peak = { heap: Math.max(this.peak.heap, m.heapUsed), rss: Math.max(this.peak.rss, m.rss) };
  }

  take() {
    this.sample();
    const out = this.peak;
    this.peak = { heap: 0, rss: 0 };
    return out;
  }

  stop() {
    clearInterval(this.timer);
  }
}

/**
 * Runs `fn` and records its wall time, longest event-loop block and peak heap. Each phase has its own histogram: it is
 * enabled before `fn` and read after the loop had a chance to record the last delay.
 */
async function measure(name, report, watch, fn) {
  log(`phase ${name}`);
  watch.take();
  const histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  histogram.enable();
  // Let the sampler tick once before the work starts: a block that begins in the same turn as `enable()` is not seen by its first sample.
  await sleep(2 * RESOLUTION_MS);
  const started = performance.now();
  const detail = (await fn()) || {};
  const ms = performance.now() - started;
  await sleep(SETTLE_MS);
  histogram.disable();
  const peak = watch.take();
  collect();
  report.phases[name] = {
    ms: round(ms),
    maxBlockMs: round(Math.max(0, histogram.max / NS_PER_MS - RESOLUTION_MS)),
    peakHeapMB: mb(peak.heap),
    peakRssMB: mb(peak.rss),
    heapAfterGcMB: mb(process.memoryUsage().heapUsed),
    ...detail,
  };
}

/** The sessions the search covers: saved conversations and agent-view rows, once per conversation, with their transcript files (src/vscode/searching.js `searchable`). O(P + S). */
function searchable(projectRows, agentRows, configDir) {
  const byId = new Map();
  for (const p of projectRows) byId.set(p.sessionId, { ...p });
  for (const s of agentRows) {
    if (!s.sessionId || s.empty) continue;
    const known = byId.get(s.sessionId) || {};
    byId.set(s.sessionId, { ...known, ...s, title: known.title });
  }
  return [...byId.values()].filter((s) => s.cwd).map((s) => ({ session: s, file: sources.transcriptOf(s.sessionId, s.cwd, configDir) }));
}

/** One search as `Searching.run` does it (gather, then the chunked match), with the time of both steps; `loads` counts the files the index read from disk meanwhile. */
async function runSearch(index, list, query, counters) {
  const before = counters.loads;
  const t0 = performance.now();
  const found = await index.gather(list.map((x) => x.file));
  const entries = list.map(({ session }, i) => ({ key: model.keyOf(session), title: model.labelOf(session), session, messages: found[i] }));
  const t1 = performance.now();
  const results = await search.searchEntriesChunked(entries, query);
  const t2 = performance.now();
  return {
    gatherMs: round(t1 - t0), matchMs: round(t2 - t1), filesReadFromDisk: counters.loads - before,
    results: results.length, hits: results.reduce((n, r) => n + r.count, 0),
  };
}

/** Appends one record to `count` transcripts (the first ones by path, so the choice is the same every run). */
function grow(rows, count) {
  const line = '{"type":"last-prompt","lastPrompt":"Synthetic growth","leafUuid":"00000000-0000-4000-8000-000000000000"}\n';
  for (const row of [...rows].sort((a, b) => a.file.localeCompare(b.file)).slice(0, count)) fs.appendFileSync(row.file, line);
}

function optionsFrom(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { dir: { type: 'string' }, 'index-mb': { type: 'string', default: String(DEFAULT_INDEX_MB) }, grow: { type: 'string', default: String(DEFAULT_GROW) }, 'json-out': { type: 'string' } },
  });
  if (!values.dir) throw new Error('--dir <folder made by tools/bench/generate.js> is required');
  const number = (v, name) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a non-negative number`);
    return n;
  };
  return { dir: path.resolve(values.dir), indexMb: number(values['index-mb'], 'index-mb'), grow: Math.floor(number(values.grow, 'grow')), jsonOut: values['json-out'] && path.resolve(values['json-out']) };
}

/** The machine, for the report. */
function machine() {
  const cpus = os.cpus();
  return { platform: process.platform, arch: process.arch, node: process.version, cpu: cpus.length ? cpus[0].model : 'unknown', cpus: cpus.length, memoryGB: round(os.totalmem() / (1024 * MIB)) };
}

/**
 * `{ configDir, workRoot }` of a manifest, only when both are absolute, lie inside `dir` (links resolved) and none of
 * `dir`, `configDir`, `workRoot` is a Claude config folder: the run reads and appends to transcripts there, so a
 * hand-edited or copied manifest must not point it at real sessions. Throws otherwise, before anything is touched.
 */
function treeOf(manifest, dir) {
  const paths = { configDir: manifest.configDir, workRoot: manifest.workRoot };
  refuseRealConfig(dir);
  for (const [name, value] of Object.entries(paths)) {
    if (!ids.isAbsolutePath(value)) throw new Error(`manifest ${name} is not an absolute path`);
    refuseRealConfig(value);
    if (!isWithin(realPathOf(value), realPathOf(dir))) throw new Error(`manifest ${name} is outside --dir, so nothing was read or changed`);
  }
  return paths;
}

/**
 * The view path of a poll (src/vscode/views.js, on the fake `vscode` of the tests): a poll that brought changed rows makes the provider build
 * its root rows in time slices, compare them with the last ones and answer VS Code's fetch (`getChildren`); a poll with the same rows builds
 * nothing. Per view (Projects, Background), with only the roots fetched and with Expand All (every folder fetched). Each phase is one poll:
 * its wall time and longest event-loop block. `rows` is what the view lists; `rootRows` how many rows it has at the top.
 */
async function viewPollPhases(phase, { workRoot, projectRows, agentRows }) {
  const { createFake, installFake } = require('../../test/vscode/fake-vscode');
  const hook = installFake(createFake());
  try {
    const { ProjectsProvider, BackgroundProvider } = require('../../src/vscode/views');
    const { stableRows } = require('../../src/vscode/stable-rows');
    const compare = model.comparator('timeDesc');
    const finder = new grouping.RootFinder();
    const store = { groups: [], assign: {}, archived: {}, unarchivedAt: {}, alias: {} };
    const data = {
      folders: [workRoot], sessions: agentRows, projects: projectRows, projectsLoading: false, agentsLoaded: true, store: () => store, compare: () => compare,
      retryable: () => false, groupBy: () => 'folder', background: () => data.sessions.filter((s) => s.kind === 'background'), panelRows: () => [], archived: () => false,
      folderGroups: (sessions, aliases) => grouping.folderGroups(sessions, { folders: [workRoot], finder, compare, home: os.homedir(), aliases }),
      setSessions(rows) { data.sessions = stableRows(data.sessions, rows); },
      setProjects(rows) { data.projects = stableRows(data.projects, rows); },
    };
    // The same rows as new objects (what a poll returns), and the same with one row changed.
    const copy = (rows) => rows.map((r) => ({ ...r }));
    const changed = (rows) => rows.map((r, i) => (i === 0 ? { ...r, name: `${r.name || 'session'} (changed)` } : { ...r }));
    for (const [name, Provider, key] of [['Projects', ProjectsProvider, 'projects'], ['Background', BackgroundProvider, 'sessions']]) {
      const provider = new Provider(data);
      provider.isVisible = () => true;
      let fires = 0;
      provider.onDidChangeTreeData(() => { fires += 1; });
      const poll = async (rows) => {
        data[key === 'projects' ? 'setProjects' : 'setSessions'](rows);
        await provider.changed();
        const top = await provider.getChildren();
        return { rows: data[key].length, rootRows: top.length, fires };
      };
      await phase(`viewPoll${name}Roots`, () => poll(changed(data[key])));
      await phase(`viewPoll${name}Idle`, () => poll(copy(data[key])));
      const top = await provider.getChildren();
      let fetched = 0;
      const stack = [...top];
      while (stack.length) {
        const node = stack.pop();
        if (typeof node.children !== 'function') continue;
        fetched += 1;
        stack.push(...await provider.getChildren(node));
      }
      await phase(`viewPoll${name}Expanded`, async () => ({ ...(await poll(changed(data[key]))), fetchedRows: fetched }));
    }
  } finally {
    hook.uninstall();
  }
}

/** Runs every phase and returns the report. */
async function bench(options) {
  const manifest = JSON.parse(fs.readFileSync(path.join(options.dir, 'manifest.json'), 'utf8'));
  const { configDir, workRoot } = treeOf(manifest, options.dir);
  const report = { schema: 1, machine: machine(), tree: { ...manifest.counts, ...manifest.bytes, megabytes: mb(manifest.bytes.total), expect: manifest.expect }, settings: { indexMB: options.indexMb }, phases: {} };
  const watch = new MemoryWatch();
  const projectsSource = new projects.ProjectsSource({ configDir });
  const agentsJson = path.join(configDir, 'agents.json');
  const agents = new sources.AgentsSource(() => 'claude', { configDir, runner: () => fs.promises.readFile(agentsJson, 'utf8'), table: { snapshot: async () => new Map() } });
  const tracker = new tasks.PendingTracker({ configDir });
  let projectRows = [];
  let agentRows = [];
  const phase = (name, fn) => measure(name, report, watch, fn);

  await phase('projectsCold', async () => {
    projectRows = await projectsSource.list([workRoot]);
    return { rows: projectRows.length };
  });
  await phase('agentsCold', async () => {
    agentRows = await agents.list();
    return { rows: agentRows.length };
  });
  await phase('pendingCold', async () => {
    const running = agentRows.filter((s) => s.kind === 'background' && s.pid);
    await tracker.observe(running);
    return { rows: running.length, withPending: running.filter((s) => tracker.count(s.sessionId) > 0).length };
  });
  await phase('viewModel', async () => {
    const byId = new Map(agentRows.filter((s) => s.sessionId).map((s) => [s.sessionId, s]));
    const merged = projectRows.map((p) => (byId.has(p.sessionId) ? { ...p, ...byId.get(p.sessionId), title: p.title } : p));
    const tree = model.buildProjectTree(workRoot, merged.filter((s) => model.isInside(s.cwd, [workRoot])), model.comparator('timeDesc'));
    const groups = grouping.folderGroups(agentRows.filter((s) => s.cwd), { folders: [workRoot], finder: new grouping.RootFinder(), compare: model.comparator('timeDesc'), home: os.homedir() });
    return { sessions: model.countSessions(tree), groups: groups.length };
  });
  await viewPollPhases(phase, { workRoot, projectRows, agentRows });
  const times = { projects: [], agents: [] };
  for (let i = 1; i <= WARM_RUNS; i += 1) {
    await phase(`projectsWarm${i}`, async () => ({ rows: (await projectsSource.list([workRoot])).length }));
    await phase(`agentsWarm${i}`, async () => ({ rows: (await agents.list()).length }));
    times.projects.push(report.phases[`projectsWarm${i}`].ms);
    times.agents.push(report.phases[`agentsWarm${i}`].ms);
  }

  const index = new search.SearchIndex({ maxBytes: options.indexMb * MIB });
  const counters = { loads: 0 };
  const load = index.load.bind(index);
  index.load = (...args) => { counters.loads += 1; return load(...args); };
  const list = searchable(projectRows, agentRows, configDir);
  await phase('indexBuild', async () => {
    await index.build(list);
    return { files: list.length, indexed: index.stats().files, indexMB: mb(index.stats().bytes), filesReadFromDisk: counters.loads };
  });
  for (const [name, query] of [['searchCommon', manifest.words.common], ['searchRare', manifest.words.rare], ['searchCommonAgain', manifest.words.common]]) {
    await phase(name, async () => ({ query, ...(await runSearch(index, list, query, counters)), indexed: index.stats().files, indexMB: mb(index.stats().bytes) }));
  }

  if (options.grow) {
    grow(projectRows, options.grow);
    await phase('projectsAfterGrow', async () => ({ grown: options.grow, rows: (await projectsSource.list([workRoot])).length }));
  }
  watch.stop();
  const p = report.phases;
  const all = Object.values(p);
  report.summary = {
    coldListingMs: p.projectsCold.ms,
    coldAgentsListingMs: p.agentsCold.ms,
    warmRefreshMs: median(times.projects),
    warmAgentsRefreshMs: median(times.agents),
    warmRefreshAfterGrowMs: p.projectsAfterGrow && p.projectsAfterGrow.ms,
    indexBuildMs: p.indexBuild.ms,
    searchCommonMs: p.searchCommon.ms,
    searchRareMs: p.searchRare.ms,
    peakHeapMB: Math.max(...all.map((x) => x.peakHeapMB)),
    peakRssMB: Math.max(...all.map((x) => x.peakRssMB)),
    viewPollMaxBlockMs: Math.max(...Object.keys(p).filter((k) => k.startsWith('viewPoll')).map((k) => p[k].maxBlockMs)),
    maxBlockMs: Math.max(...all.map((x) => x.maxBlockMs)),
    maxBlockPhase: Object.keys(p).reduce((best, k) => (p[k].maxBlockMs > p[best].maxBlockMs ? k : best)),
  };
  return report;
}

async function main() {
  let options;
  try {
    options = optionsFrom(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
  let report;
  try {
    report = await bench(options);
  } catch (e) {
    process.stderr.write(`benchmark failed: ${e.message}\n`);
    process.exit(1);
  }
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (options.jsonOut) fs.writeFileSync(options.jsonOut, text);
  process.stdout.write(text);
}

if (require.main === module) main();

module.exports = { bench, optionsFrom, searchable };
