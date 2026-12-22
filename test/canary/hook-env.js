'use strict';
// Canary: the REAL Claude Code CLI loads Familiar's approval plugin from CLAUDE_CODE_PLUGIN_DIRS (E5b B6c, spike hook-in-extension).
//
//   node test/canary/hook-env.js <prefix the CLI was installed into with `npm install -g --prefix`>
//
// Not part of `npm test`: it needs the real CLI (job `real-cli` of .github/workflows/real-cli.yml installs it on ubuntu, macos and windows).
// It needs no account and starts no session: `claude plugin list --json` reports the plugins a session would load, and a plugin that comes
// from the variable shows as scope `session`. What it proves, per operating system:
//   1. The plugin that src/core/approval-plugin.js renders passes `claude plugin validate` and is listed once, as `familiar-approvals`, when
//      the variable holds exactly what src/core/plugin-env.js builds (folder with a space in its name, the platform's own delimiter).
//   2. The shapes the editor can produce when it concatenates our value with the terminal's own value all load (nothing, a user folder
//      after ours, a user folder before ours): ours is listed once in each.
//   3. The check can fail: with no variable, and with a relative folder, the plugin is not listed.
// That a hook fires and an answer comes back is not provable here (a hook runs only after a model call); test/canary/hook-live.js does it
// with an account, by hand. The hook program is not started. Time O(1): a handful of short child processes, each with a timeout.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const host = require('../../src/core/host');
const approvalPlugin = require('../../src/core/approval-plugin');
const pluginEnv = require('../../src/core/plugin-env');
const spoolAuth = require('../../src/core/spool-auth');

const STEP_TIMEOUT_MS = 60_000;
const PLUGIN_ID = `${approvalPlugin.PLUGIN_NAME}@inline`;

/** The launcher a global npm install creates (see test/canary/real-cli.js). */
const launcherOf = (prefix) => (process.platform === 'win32' ? path.join(prefix, 'claude.cmd') : path.join(prefix, 'bin', 'claude'));

const log = (step, detail) => console.log(`[canary:hook-env] ${step}: ${detail}`);

/** The environment of every CLI call: ours plus an empty private config folder, no account, no markers of an outer session. */
function cliEnv(configDir, pluginDirs) {
  const env = { ...process.env, CLAUDE_CONFIG_DIR: configDir, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  for (const key of Object.keys(env)) {
    if (/^(CLAUDE_CODE_|CLAUDECODE|ANTHROPIC_)/.test(key) && !['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'].includes(key)) delete env[key];
  }
  if (pluginDirs !== undefined) env[pluginEnv.VARIABLE] = pluginDirs;
  return env;
}

/** How many times the plugin is listed as a session plugin when the variable is `pluginDirs`. */
async function listed(launcher, configDir, pluginDirs) {
  const out = await host.run(launcher, ['plugin', 'list', '--json'], { timeoutMs: STEP_TIMEOUT_MS, env: cliEnv(configDir, pluginDirs), cwd: configDir });
  const rows = JSON.parse(out);
  assert.ok(Array.isArray(rows), 'plugin list --json must print an array');
  return rows.filter((row) => row && row.id === PLUGIN_ID && row.scope === 'session').length;
}

async function main(prefix) {
  const launcher = launcherOf(prefix);
  const base = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'familiar-hook-env-'));
  const configDir = path.join(base, 'config');
  const storage = path.join(base, 'Familiar Storage');
  const other = path.join(base, 'user plugins');
  fs.mkdirSync(configDir);
  fs.mkdirSync(other);

  // The files are rendered for the Linux hook form on every OS: this check is about how the CLI reads the plugin and the variable, and no
  // hook program runs. (The hook itself is not built on Windows, see src/core/hook-settings.js.)
  const files = approvalPlugin.renderFiles({
    spoolDir: path.join(storage, 'spool'), hookDir: path.join(storage, 'bin'), publicKey: spoolAuth.generateKeys().publicKey, platform: 'linux', execPath: process.execPath,
  });
  const dir = approvalPlugin.pluginDirOf(storage);
  await approvalPlugin.write(storage, dir, files);
  const value = pluginEnv.pluginValue(dir);
  const delimiter = pluginEnv.delimiterOf();
  log('value', `${value} (delimiter ${delimiter})`);

  // 1. Valid, and listed once.
  await host.run(launcher, ['plugin', 'validate', dir], { timeoutMs: STEP_TIMEOUT_MS, env: cliEnv(configDir), cwd: configDir });
  log('validate', 'ok');
  assert.strictEqual(await listed(launcher, configDir, value), 1, 'the plugin must be listed once for the value Familiar builds');
  log('listed', 'once');

  // 2. The shapes of the editor's concatenation.
  const shapes = { 'ours only': value, 'user folder after ours': `${value}${other}`, 'user folder before ours': `${other}${delimiter}${value}`, 'user entries both sides': `${other}${delimiter}${value}${other}` };
  for (const [name, text] of Object.entries(shapes)) {
    assert.strictEqual(await listed(launcher, configDir, text), 1, `${name}: the plugin must be listed once`);
    log('shape', `${name}: once`);
  }

  // 3. The check can fail.
  assert.strictEqual(await listed(launcher, configDir, undefined), 0, 'with no variable the plugin must not be listed');
  assert.strictEqual(await listed(launcher, configDir, `plugin-folder${delimiter}`), 0, 'a relative folder must not load');
  log('controls', 'not listed without the variable and for a relative folder');

  fs.rmSync(base, { recursive: true, force: true });
  console.log('[canary:hook-env] OK');
}

const prefix = process.argv[2];
if (!prefix) {
  console.error('usage: node test/canary/hook-env.js <npm global prefix holding @anthropic-ai/claude-code>');
  process.exit(2);
}
main(path.resolve(prefix)).catch((err) => {
  console.error(`[canary:hook-env] FAILED: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
