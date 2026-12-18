'use strict';
// Loads and activates src/vscode/extension.js against the fake `vscode` module, inside a scratch folder under <repo>/.cache.
const fs = require('fs');
const path = require('path');
const { createFake, installFake, createContext, REPO } = require('./fake-vscode');

const SCRATCH_PREFIX = 'test-vscode-';
const CLAUDE_DIR = 'claude-config';
const STORAGE_DIR = 'global-storage';

/** Poll `check()` every 10 ms until it returns truthy or `timeoutMs` passes; resolves the value, rejects on timeout. */
async function waitFor(check, what, timeoutMs = 5000) {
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
 * Activate the extension with a fake editor. `options`: trusted, folders, settings (user scope), answers.
 * `dispose()` runs context.subscriptions and deactivate(); `cleanup()` removes this harness's scratch folder only.
 */
function activateExtension(options = {}) {
  fs.mkdirSync(path.join(REPO, '.cache'), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(REPO, '.cache', SCRATCH_PREFIX));
  const configDir = path.join(scratch, CLAUDE_DIR);
  fs.mkdirSync(path.join(configDir, 'projects'), { recursive: true });
  const previousConfig = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = configDir;
  const missing = path.join(scratch, 'no-such-claude');
  const fake = createFake({ settings: { 'familiar.claudePath': missing }, ...options });
  const hook = installFake(fake);
  const extension = require(path.join(REPO, 'src', 'vscode', 'extension.js'));
  const context = createContext(path.join(scratch, STORAGE_DIR));
  extension.activate(context);
  let disposed = false;
  return {
    fake, context, extension, scratch, configDir, missing,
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
      fs.rmSync(scratch, { recursive: true, force: true });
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
    live.add(handle);
    return handle;
  };
  globalThis.setInterval = (fn, ms, ...args) => {
    const handle = original.setInterval(fn, ms, ...args);
    live.add(handle);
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

module.exports = { activateExtension, spyOnTimers, waitFor };
