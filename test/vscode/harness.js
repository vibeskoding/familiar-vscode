'use strict';
// Loads and activates src/vscode/extension.js against the fake `vscode` module, inside a scratch folder under <repo>/.cache.
const fs = require('fs');
const path = require('path');
const { createFake, installFake, createContext, REPO } = require('./fake-vscode');
const { removeTreeBestEffort } = require('../support/remove-tree');
const model = require('../../src/core/model');

const SCRATCH_PREFIX = 'test-vscode-';
const CLAUDE_DIR = 'claude-config';
const STORAGE_DIR = 'global-storage';
const TEMP_VARIABLES = ['TMPDIR', 'TEMP', 'TMP'];

// The bound of a condition wait: what the slowest hosted runner needs, not what a developer machine does. A Windows runner takes
// up to the 10 s timeout of its process query before an extension poll ends and the next one is armed (CI run 50481099597).
// A wait returns the moment its condition holds, so the bound only decides how long a real failure takes to show.
const SLOWEST_RUNNER_MS = 15000;

/** Poll `check()` every 10 ms until it returns truthy or `timeoutMs` passes; resolves the value, rejects on timeout. */
async function waitFor(check, what, timeoutMs = SLOWEST_RUNNER_MS) {
  const { setTimeout: delay } = require('node:timers/promises');
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await delay(10);
  }
}

/**
 * Press Refresh and resolve when a poll that began after the press has been fully processed: the Background view redraws as the
 * last step of every poll, so the first redraw that follows a new listing marks the end of its run. `listings()` counts the
 * agents listings the test's stand-in has served. Replaces fixed sleeps, which a slow runner outgrows.
 */
async function refreshAndWait(run, listings, timeoutMs = SLOWEST_RUNNER_MS) {
  const provider = run.fake.state.views['familiar.background'].options.treeDataProvider;
  const before = listings();
  let done = false;
  const subscription = provider.onDidChangeTreeData(() => { if (listings() > before) done = true; });
  try {
    await run.fake.vscode.commands.executeCommand('familiar.refresh');
    await waitFor(() => done, 'the poll to finish', timeoutMs);
  } finally {
    subscription.dispose();
  }
}

/**
 * Activate the extension with a fake editor. `options`: trusted, folders, settings (user scope), answers, globalState (keys present
 * before activation, as left by an earlier version), workspaceState (keys seeded into the window's workspace state, as after a reload).
 * `dispose()` runs context.subscriptions and deactivate(); `cleanup()` removes this harness's scratch folder only.
 */
function activateExtension(options = {}) {
  fs.mkdirSync(path.join(REPO, '.cache'), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(REPO, '.cache', SCRATCH_PREFIX));
  const configDir = path.join(scratch, CLAUDE_DIR);
  fs.mkdirSync(path.join(configDir, 'projects'), { recursive: true });
  const previousConfig = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = configDir;
  // The cross-process session locks live in os.tmpdir(); point it into the scratch folder so no test writes to the system temp folder.
  const tmpDir = path.join(scratch, 'tmp');
  fs.mkdirSync(tmpDir);
  const previousTemp = Object.fromEntries(TEMP_VARIABLES.map((k) => [k, process.env[k]]));
  for (const k of TEMP_VARIABLES) process.env[k] = tmpDir;
  const missing = path.join(scratch, 'no-such-claude');
  const fake = createFake({ settings: { 'familiar.claudePath': missing }, ...options });
  const hook = installFake(fake);
  const extension = require(path.join(REPO, 'src', 'vscode', 'extension.js'));
  const context = createContext(path.join(scratch, STORAGE_DIR), options.globalState);
  for (const [key, value] of Object.entries(options.workspaceState || {})) context.workspaceState.update(key, value);
  if (options.extensionMode !== undefined) context.extensionMode = options.extensionMode;
  extension.activate(context);
  let disposed = false;
  return {
    fake, context, extension, scratch, configDir, missing, tmpDir,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const d of [...context.subscriptions].reverse()) d.dispose();
      extension.deactivate();
    },
    cleanup() {
      this.dispose();
      hook.uninstall();
      if (previousConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previousConfig;
      for (const k of TEMP_VARIABLES) {
        if (previousTemp[k] === undefined) delete process.env[k];
        else process.env[k] = previousTemp[k];
      }
      // Windows can still hold a file (PowerShell's policy probe in the redirected temp folder, a write in flight).
      removeTreeBestEffort(scratch);
    },
  };
}

/** Replace the global timer functions with ones that track every handle still armed; `restore()` puts the originals back. */
function spyOnTimers() {
  const original = {
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
  };
  const live = new Set();
  globalThis.setTimeout = (fn, ms, ...args) => {
    const handle = original.setTimeout((...a) => { live.delete(handle); fn(...a); }, ms, ...args);
    live.add(handle); handle.where = String(ms) + ' ' + new Error().stack;
    return handle;
  };
  globalThis.setInterval = (fn, ms, ...args) => {
    const handle = original.setInterval(fn, ms, ...args);
    live.add(handle); handle.where = String(ms) + ' ' + new Error().stack;
    return handle;
  };
  globalThis.clearTimeout = (handle) => { live.delete(handle); original.clearTimeout(handle); };
  globalThis.clearInterval = (handle) => { live.delete(handle); original.clearInterval(handle); };
  return {
    live,
    restore() {
      for (const handle of live) { original.clearTimeout(handle); original.clearInterval(handle); }
      Object.assign(globalThis, original);
    },
  };
}

const JOB_ID = /^[0-9a-f]{8}$/;

/**
 * Give each listed background job the state.json Claude Code writes, saying it runs in its session's folder (no worktree
 * of its own), once per job and never where the job folder exists already (a test that made it chose its state, or none).
 * Familiar gives a job to `claude rm` only when that state says so. Also give each chat a row marks as open in a chat
 * panel (`inPanel` / `inOtherWindow`) and each running background job the one-line transcript a real chat has, unless the
 * row says `noTranscript` (a panel process with no conversation, which Familiar does not list; a running job whose
 * background work Familiar cannot read, so it is never stopped unasked) or the file exists. `configDir` defaults to
 * CLAUDE_CONFIG_DIR, which the harness and the hand-off fixture point at their scratch folder. O(rows).
 */
function ensureJobStates(rows, { configDir = process.env.CLAUDE_CONFIG_DIR, seen = ensureJobStates.seen } = {}) {
  if (!configDir) return;
  for (const r of rows) ensureTranscript(r, configDir, seen);
  for (const r of rows) {
    if (!r || r.kind !== 'background' || !JOB_ID.test(String(r.id))) continue;
    const dir = path.join(configDir, 'jobs', r.id);
    if (seen.has(dir)) continue;
    seen.add(dir);
    if (fs.existsSync(dir)) continue;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessionId: r.sessionId, cwd: r.cwd, state: r.state || 'done', bgIsolation: 'none' }));
  }
}
ensureJobStates.seen = new Set();

/** The transcript of a chat-panel row or a running job (see ensureJobStates), written once and never over an existing file. O(1). */
function ensureTranscript(r, configDir, seen) {
  const holdsChat = r && (r.kind === 'background' ? model.isRunningJob(r) : Boolean(r.inPanel || r.inOtherWindow));
  if (!holdsChat || r.noTranscript || !r.sessionId || typeof r.cwd !== 'string') return;
  const file = path.join(configDir, 'projects', r.cwd.replace(/[^A-Za-z0-9]/g, '-'), `${r.sessionId}.jsonl`);
  if (seen.has(file)) return;
  seen.add(file);
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', cwd: r.cwd, sessionId: r.sessionId, message: { role: 'user', content: 'hello' } })}\n`);
}

module.exports = { activateExtension, spyOnTimers, waitFor, refreshAndWait, ensureJobStates, SLOWEST_RUNNER_MS };
