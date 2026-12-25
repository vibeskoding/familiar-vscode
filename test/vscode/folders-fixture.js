'use strict';
// A window with sessions in several folders, for the tests of moving and of the batch actions. Everything lives under the
// harness's scratch folder; the agents listing and the claude calls are stubbed.
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { FakeTabInputWebview } = require('./fake-vscode');
const { activateExtension, ensureJobStates } = require('./harness');

const DEAD_PID = 2147483646;
// The `cd` modes that list the new job as blocked, and what its row says it waits for ('' = nothing).
const BLOCKED_WAITING = { blocked: 'dialog open', 'blocked-bare': '', 'blocked-other': 'permission prompt' };
const FOLDER = path.join(__dirname);
const AGENTS = 'agents --json --all';
const sid = (n) => `0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e${String(n).padStart(2, '0')}`;
const encode = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');
const job = (n, over = {}) => ({ kind: 'background', id: `ab12cd${String(n).padStart(2, '0')}`, sessionId: sid(n), name: `Chat ${n}`, state: 'done', ...over });

/**
 * Replace `host.run` with a fake `claude`: the agents listing answers the mutable `rows`; `rm <id>` drops that row and erases
 * the job's folder; and `--resume <id> --bg -- "/cd <folder>"` does what Claude Code's /cd does: moves the session's transcript (and side folder)
 * to the target's project folder and lists the session as a new job in the target. `cd` (a test's choice): `blocked` lists the
 * new job waiting on a folder dialog, `blocked-bare` blocked with no `waitingFor` and `blocked-other` blocked on something else;
 * `fails` makes the command fail. `onCall(args, opts)` may delay or inspect any call.
 */
function stubRun(rows, { configDir, cd, onCall, listingMs = 0 } = {}) {
  const { host } = require('../../src/core');
  const original = host.run;
  const calls = [];
  let counter = 0;
  const cdTo = (args, opts) => {
    const id = args[1];
    const target = args[args.indexOf('--') + 1].slice('/cd '.length);
    if (cd === 'fails') throw Object.assign(new Error('/cd failed: no such folder'), { code: 1 });
    const from = path.join(configDir(), 'projects', encode(opts.cwd));
    const to = path.join(configDir(), 'projects', encode(target));
    fs.mkdirSync(to, { recursive: true });
    if (fs.existsSync(path.join(to, `${id}.jsonl`))) throw Object.assign(new Error('/cd failed: the target already has this session'), { code: 1 });
    // Claude Code's /cd moves the transcript and points its records at the new folder.
    const text = fs.readFileSync(path.join(from, `${id}.jsonl`), 'utf8').split(JSON.stringify(opts.cwd)).join(JSON.stringify(target));
    fs.writeFileSync(path.join(to, `${id}.jsonl`), text);
    fs.rmSync(path.join(from, `${id}.jsonl`));
    if (fs.existsSync(path.join(from, id))) fs.renameSync(path.join(from, id), path.join(to, id));
    const old = rows.filter((r) => r.sessionId === id);
    rows.splice(0, rows.length, ...rows.filter((r) => r.sessionId !== id));
    counter += 1;
    const jobId = `ee00${String(counter).padStart(4, '0')}`;
    rows.push({ kind: 'background', id: jobId, sessionId: id, cwd: target, name: old[0] ? old[0].name : 'moved', state: BLOCKED_WAITING[cd] !== undefined ? 'blocked' : (cd === 'idle' ? 'working' : 'done'), status: cd === 'idle' ? 'idle' : undefined, waitingFor: BLOCKED_WAITING[cd] || undefined, pid: cd === 'live' || cd === 'idle' ? DEAD_PID : undefined });
    return `claude attach ${jobId}\n`;
  };
  // Every listed job gets the state.json Claude Code writes (no worktree of its own), once, unless the test made its folder.
  const seen = new Set();
  const ensureStates = () => ensureJobStates(rows, { configDir: configDir(), seen });
  host.run = async (file, args, opts = {}) => {
    calls.push({ args, cwd: opts.cwd });
    if (args.join(' ') === AGENTS) {
      ensureStates();
      if (listingMs) await delay(listingMs);
      return JSON.stringify(rows);
    }
    if (onCall) await onCall(args, opts);
    if (args[0] === 'stop') for (const r of rows) if (r.id === args[1]) r.state = 'stopped';
    if (args[0] === 'rm') {
      rows.splice(0, rows.length, ...rows.filter((r) => r.id !== args[1]));
      // Like the CLI (2.1.357): rm erases the job's folder, tmp/ included.
      if (/^[0-9a-f]{6,64}$/.test(args[1])) fs.rmSync(path.join(configDir(), 'jobs', args[1]), { recursive: true, force: true });
    }
    if (args[0] === '--resume' && /^\/cd /.test(args[args.indexOf('--') + 1] || '')) return cdTo(args, opts);
    return '';
  };
  const only = (...verbs) => calls.map((c) => c.args).filter((a) => verbs.includes(a[0]));
  return {
    get calls() { return calls.map((c) => c.args); },
    cdCalls: () => calls.filter((c) => c.args[0] === '--resume' && /^\/cd /.test(c.args[c.args.indexOf('--') + 1] || '')).map((c) => ({ args: c.args, cwd: c.cwd })),
    listings: () => calls.filter((c) => c.args.join(' ') === AGENTS).length,
    jobCalls: () => only('stop', 'rm'),
    restore: () => { host.run = original; },
  };
}

/** A DataTransfer of the tests: a map of mime type to item. */
function dataTransfer() {
  const map = new Map();
  return { get: (k) => map.get(k), set: (k, v) => map.set(k, v), map };
}

/**
 * `options`: listing (array, mutable), onCall, folders (default [FOLDER]), settings, answers, quickPick, openDialog, globalState (keys
 * present before activation), workspaceState, extensionMode (the context's), restoreWindowMs (a shorter restore window for Dismiss; the real one is 60 s).
 * Returns the window `run`, helpers to write sessions, and `cleanup`.
 */
function window(options = {}) {
  const rows = options.rows || [];
  const previousWindow = process.env.FAMILIAR_RESTORE_WINDOW_MS;
  if (options.restoreWindowMs) process.env.FAMILIAR_RESTORE_WINDOW_MS = String(options.restoreWindowMs);
  let run;
  const stub = stubRun(rows, { configDir: () => run.configDir, cd: options.cd, onCall: options.onCall, listingMs: options.listingMs });
  run = activateExtension({
    settings: { 'familiar.claudePath': process.execPath, ...options.settings }, folders: options.folders || [FOLDER], claudeInstalled: true, trusted: options.trusted, globalState: options.globalState, workspaceState: options.workspaceState, extensionMode: options.extensionMode,
    answers: options.answers, quickPick: options.quickPick, openDialog: options.openDialog, manifestDefaults: options.manifestDefaults,
  });
  const projects = path.join(run.configDir, 'projects');
  // Every project folder is a repository root (own .git), so the folder groups and the folder pick name it, not this checkout.
  const dir = (name) => {
    const folder = path.join(run.scratch, name);
    fs.mkdirSync(path.join(folder, '.git'), { recursive: true });
    return folder;
  };
  const transcriptIn = (cwd, id) => path.join(projects, encode(cwd), `${id}.jsonl`);
  const write = (cwd, id) => {
    fs.mkdirSync(path.join(projects, encode(cwd), id), { recursive: true });
    fs.writeFileSync(path.join(projects, encode(cwd), id, 'note.txt'), 'side');
    fs.writeFileSync(transcriptIn(cwd, id), `${JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: 'hello' } })}\n`);
  };
  const view = (name) => run.fake.state.views[`familiar.${name}`];
  const messages = (level) => run.fake.state.messages.filter((m) => m.level === level);
  const panelAccepts = (named) => {
    run.fake.vscode.env.openExternal = async (uri) => {
      run.fake.state.opened.push(String(uri));
      const label = (/session=([\w-]+)/.exec(String(uri)) || [])[1];
      run.fake.state.tabGroups.push({ viewColumn: 1, tabs: [{ label: named || options.tabLabel || label, input: new FakeTabInputWebview('claudeVSCodePanel') }] });
      return true;
    };
  };
  return {
    run, rows, stub, dir, write, transcriptIn, view, messages, panelAccepts,
    command: (id, arg) => run.fake.vscode.commands.executeCommand(id, arg),
    controller: (name) => view(name).options.dragAndDropController,
    cleanup() {
      stub.restore();
      run.cleanup();
      if (previousWindow === undefined) delete process.env.FAMILIAR_RESTORE_WINDOW_MS;
      else process.env.FAMILIAR_RESTORE_WINDOW_MS = previousWindow;
    },
  };
}

module.exports = { window, stubRun, dataTransfer, job, sid, encode, FOLDER, DEAD_PID, AGENTS };
