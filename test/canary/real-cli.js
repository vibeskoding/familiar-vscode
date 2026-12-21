'use strict';
// Canary: Familiar's own listing code against the REAL Claude Code CLI binary (not the fake of test/e2e).
//
//   node test/canary/real-cli.js <prefix the CLI was installed into with `npm install -g --prefix`>
//
// Not part of `npm test`: it needs the real CLI, which CI installs into a temporary npm prefix (.github/workflows/ci.yml,
// job `real-cli`; .github/workflows/canary.yml runs it weekly against the newest release). What it proves, per operating system:
//   1. spawnPlan resolves the installed launcher to a program Node can run without a shell (on Windows the npm `.cmd` shim
//      becomes the native `claude.exe`; never cmd.exe).
//   2. The real CLI runs through Familiar's `run` (`--version`), and `claude agents --json --all`, called by
//      AgentsSource.list() with an empty CLAUDE_CONFIG_DIR, exits 0 with JSON that parses to `[]` (no account, no sessions).
//   3. The process table reads this process and its parent with the operating system's own tool (/proc, `ps`, PowerShell).
//   4. A wrong path fails visibly: AgentsSource.list() rejects with ENOENT, and so does the script's exit code when the
//      prefix holds no CLI.
// The run never starts, stops or removes a session: the config folder is empty and private to this run.
// Time O(1): three short child processes, each with a timeout. Memory O(1).
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const host = require('../../src/core/host');
const { AgentsSource } = require('../../src/core/sources');

const STEP_TIMEOUT_MS = 60_000;

/**
 * The launcher a global npm install (`npm install -g --prefix <prefix>`) creates: `<prefix>/bin/claude` (a symlink), or
 * `<prefix>\claude.cmd` on Windows. This is the layout a user's `npm i -g` makes; a project-local `node_modules\.bin\claude.cmd`
 * reaches its target through `..` and is refused by spawnPlan on purpose.
 */
function launcherOf(prefix) {
  return process.platform === 'win32' ? path.join(prefix, 'claude.cmd') : path.join(prefix, 'bin', 'claude');
}

function log(step, detail) {
  console.log(`[canary] ${step}: ${detail}`);
}

/** Fails with `message` unless `promise` rejects with `code`. */
async function assertRejects(promise, code, message) {
  try {
    await promise;
  } catch (err) {
    assert.strictEqual(err && err.code, code, `${message}: expected ${code}, got ${err && err.code} (${err && err.message})`);
    return err;
  }
  throw new assert.AssertionError({ message: `${message}: it resolved` });
}

async function main(prefix) {
  const launcher = launcherOf(prefix);
  const configDir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'familiar-canary-'));
  // The CLI reads its config folder from the environment; the run's own child processes inherit it (host.run passes no env).
  process.env.CLAUDE_CONFIG_DIR = configDir;
  process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']) delete process.env[key];

  // 1. What Familiar would execute for the launcher.
  const plan = await host.spawnPlan(launcher, ['--version']).catch((err) => {
    if (err.code === 'ESHIM' && fs.existsSync(launcher)) console.log(`[canary] launcher text:\n${fs.readFileSync(launcher, 'utf8').slice(0, 2048)}`);
    throw err;
  });
  log('spawnPlan', `${path.basename(launcher)} -> ${plan.file}${plan.args.length > 1 ? ` (+${plan.args.length - 1} leading args)` : ''}`);
  assert.ok(path.isAbsolute(plan.file), 'spawnPlan must give an absolute program');
  if (process.platform === 'win32') {
    assert.match(path.basename(plan.file), /^claude\.exe$/i, 'on Windows the npm shim must resolve to the native claude.exe');
  } else {
    assert.strictEqual(plan.file, launcher, 'on macOS and Linux the launcher is run as it is');
  }

  // 2. The real CLI through Familiar's runner and listing.
  const version = (await host.run(launcher, ['--version'], { timeoutMs: STEP_TIMEOUT_MS })).trim();
  log('version', version);
  assert.match(version, /^\d+\.\d+\.\d+/, 'claude --version must start with a semantic version');
  const expected = process.env.FAMILIAR_CANARY_EXPECT_VERSION;
  if (expected) assert.ok(version.startsWith(expected), `expected ${expected}, the CLI says ${version}`);

  const source = new AgentsSource(() => launcher, { configDir });
  const rows = await source.list();
  log('agents', `AgentsSource.list() -> ${JSON.stringify(rows)}`);
  assert.deepStrictEqual(rows, [], 'an empty config folder must list no sessions');

  // 3. The operating system's process table, which `claude agents` rows are matched against.
  // The first PowerShell/CIM query on a fresh Windows runner can outlast Familiar's 10 s bound (seen once in CI, run 50708270925);
  // one retry tells a cold start from a broken query, and is logged so a slow runner stays visible.
  let table;
  try {
    table = await new host.ProcessTable().snapshot([process.pid]);
  } catch (e) {
    if (!/timed out/.test(String(e && e.message))) throw e;
    log('process table', `first query: ${e.message}; trying once more`);
    table = await new host.ProcessTable().snapshot([process.pid]);
  }
  const self = table.get(process.pid);
  log('process table', `${table.size} rows, own row ${self ? 'found' : 'MISSING'}`);
  assert.ok(self, 'the process table must hold this process');
  assert.ok(Number.isSafeInteger(self.ppid) && self.ppid > 0, 'the row must name a parent pid');
  assert.ok(typeof self.command === 'string' && self.command.length > 0, 'the row must hold a command line');
  assert.ok(typeof self.startKey === 'string' && self.startKey.length > 0, 'the row must hold a start key');

  // 4. A wrong path fails visibly, with the code Familiar turns into "program not found".
  const missing = path.join(configDir, 'no-such-dir', process.platform === 'win32' ? 'claude.exe' : 'claude');
  const err = await assertRejects(new AgentsSource(() => missing, { configDir }).list(), 'ENOENT', 'a wrong path');
  assert.ok(host.isMissingProgram(err), 'isMissingProgram must recognise the error');
  log('wrong path', `rejected with ${err.code}: ${err.message}`);

  fs.rmSync(configDir, { recursive: true, force: true });
  console.log('[canary] OK');
}

const prefix = process.argv[2];
if (!prefix) {
  console.error('usage: node test/canary/real-cli.js <npm global prefix holding @anthropic-ai/claude-code>');
  process.exit(2);
}
main(path.resolve(prefix)).catch((err) => {
  console.error(`[canary] FAILED: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
