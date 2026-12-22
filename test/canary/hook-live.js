'use strict';
// Live check by hand: a real `claude -p` session started with CLAUDE_CODE_PLUGIN_DIRS asks Familiar's approval hook, and the answer of the
// host decides (E5b B6c). It needs an account (the model is called), so it is not in `npm test` and not in CI; the CI leg is hook-env.js.
//
//   node test/canary/hook-live.js <claude launcher or program> [base folder]
//
// Account: ANTHROPIC_AUTH_TOKEN (and ANTHROPIC_BASE_URL) are passed through from the environment, never printed. Everything else of the CLI
// is isolated: a private HOME, no marker of an outer session. The run starts only transient `-p` sessions with `--model haiku`: it never
// starts, stops or removes a background job, and never touches the real ~/.claude. Four scenarios, each asking the model to write one file:
//   allow      a window listens and answers "allow once": the file is written.
//   deny       a window listens and answers "no": the file is not written.
//   no tab     a window listens but shows no card for the session (it never acknowledges): the hook falls open after its 2 s bound, the run
//              ends by itself and is denied by the -p default: not written, and well inside the 10 minutes a held request would take.
//   no window  nobody listens: the hook exits at once, the CLI's own handling applies (a -p run denies what nobody approves): not written,
//              and the hook left no request behind.
// Time: four model calls, each with a 120 s limit.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const approvalPlugin = require('../../src/core/approval-plugin');
const pluginEnv = require('../../src/core/plugin-env');
const protocol = require('../../src/core/hook-protocol');
const spoolAuth = require('../../src/core/spool-auth');
const { HookSpool } = require('../../src/core/hook-spool');

const LIMIT_MS = 120_000;
const REPO = path.resolve(__dirname, '..', '..');
const PROMPT = 'Use the Bash tool to run exactly: echo famspike-terminal > out.txt . Do nothing else.';
const log = (step, detail) => console.log(`[live] ${step}: ${detail}`);

function cliEnv(home) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', [pluginEnv.VARIABLE]: undefined };
  for (const key of Object.keys(env)) if (/^(CLAUDE_|CLAUDECODE)/.test(key) && key !== 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC') delete env[key];
  delete env.XDG_CONFIG_HOME;
  return env;
}

/** Run `claude -p` in `cwd` with the plugin variable; resolves `{ code, stdout }`. Killed after LIMIT_MS. */
function runSession(launcher, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(launcher, ['-p', '--model', 'haiku', '--permission-mode', 'default', PROMPT], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: LIMIT_MS, killSignal: 'SIGKILL' });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout }));
  });
}

async function scenario(name, { launcher, base, answer, acknowledge = true }) {
  const root = path.join(base, name.replace(/\W/g, '-'));
  const home = path.join(root, 'home');
  const work = path.join(root, 'work');
  const storage = path.join(root, 'storage');
  for (const dir of [home, work, storage]) fs.mkdirSync(dir, { recursive: true });
  const keys = spoolAuth.generateKeys();
  const spoolDir = path.join(storage, 'spool');
  const dir = approvalPlugin.pluginDirOf(storage);
  await approvalPlugin.write(storage, dir, approvalPlugin.renderFiles({ spoolDir, hookDir: path.join(REPO, 'media', 'hook'), publicKey: keys.publicKey, platform: process.platform === 'win32' ? 'linux' : process.platform, execPath: process.execPath, waitSeconds: 100 }));
  const seen = [];
  const spool = new HookSpool(spoolDir, {
    signer: spoolAuth.signerOf(keys), windowId: 'live', scanMs: 50,
    onRequest: ({ id, request }) => {
      seen.push(id);
      if (!answer || !request) return;
      if (!acknowledge) return;
      spool.readRequest(id).then(async (found) => {
        await spool.acknowledge(id, found.digest);
        return spool.answer(id, protocol.buildDecision('permission', request, { choice: answer }), found.digest, found.stamp);
      });
    },
  });
  if (answer) await spool.start();
  else await fs.promises.mkdir(path.join(spoolDir, 'req'), { recursive: true, mode: 0o700 });
  const started = Date.now();
  let result;
  try {
    result = await runSession(launcher, work, { ...cliEnv(home), [pluginEnv.VARIABLE]: pluginEnv.pluginValue(dir) });
  } finally {
    if (answer) await spool.stop();
  }
  const wrote = fs.existsSync(path.join(work, 'out.txt'));
  log(name, `exit ${result.code}, ${seen.length} request(s) seen, file ${wrote ? 'written' : 'not written'}, ${Date.now() - started} ms`);
  return { ms: Date.now() - started, seen, wrote, leftover: fs.existsSync(path.join(spoolDir, 'req')) ? fs.readdirSync(path.join(spoolDir, 'req')) : [] };
}

async function main(launcher, baseArg) {
  const base = fs.mkdtempSync(path.join(baseArg || process.env.RUNNER_TEMP || os.tmpdir(), 'familiar-hook-live-'));
  const allow = await scenario('allow', { launcher, base, answer: 'once' });
  assert.ok(allow.seen.length >= 1, 'the hook must have asked the window');
  assert.ok(allow.wrote, 'the file must be written after the host allowed it');
  const deny = await scenario('deny', { launcher, base, answer: 'no' });
  assert.ok(deny.seen.length >= 1 && !deny.wrote, 'a denial must stop the write');
  const noTab = await scenario('no tab', { launcher, base, answer: 'once', acknowledge: false });
  assert.ok(noTab.seen.length >= 1 && !noTab.wrote && noTab.ms < 60_000, 'a window with no tab for the session must not hold the session');
  const none = await scenario('no window', { launcher, base, answer: undefined });
  assert.deepEqual([none.seen.length, none.wrote, none.leftover], [0, false, []], 'with no window the hook asks nobody and leaves nothing');
  fs.rmSync(base, { recursive: true, force: true });
  console.log('[live] OK');
}

const launcher = process.argv[2];
if (!launcher) {
  console.error('usage: node test/canary/hook-live.js <claude launcher> [base folder]');
  process.exit(2);
}
main(path.resolve(launcher), process.argv[3] && path.resolve(process.argv[3])).catch((err) => {
  console.error(`[live] FAILED: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
