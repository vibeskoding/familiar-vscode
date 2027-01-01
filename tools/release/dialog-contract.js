'use strict';
// The real-CLI contract test of the dialog signatures (condition B5), run once per CLI release: `node tools/release/dialog-contract.js
// [--cli <path>] [--only <kind>,...]`. For each dialog kind it starts its own `famspike-*` background session with a first prompt, in a
// temporary HOME under `.cache/`, holds the wide attach the panel types through, reads the screen with the product's own reader, checks that
// the signature matches the session's unresolved call (and that no other request matches), writes the key the card would write, checks what
// it did, and removes the session. A full passing run writes the record the release preflight requires (dialog-contract-record.js).
// It needs an account token in the environment (ANTHROPIC_AUTH_TOKEN, ANTHROPIC_API_KEY or CLAUDE_CODE_OAUTH_TOKEN), Linux or macOS with
// `script`, and it calls the model (haiku) once or twice per kind. It never reads or writes the user's own HOME. The `panel` kind is no dialog
// (dialog-contract-panel.js): it needs no token and calls no model.
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { Terminal } = require('@xterm/headless');
const { attachLaunch } = require('../../src/core/attach-plan');
const { dialogReader } = require('../../src/core/dialog-reader');
const { OpenCalls } = require('../../src/core/open-calls');
const { sessionScreen } = require('../../src/core/session-screen');
const { ANSWER_KEYS, rememberOption } = require('../../src/core/answer-keys');
const { writeRecord, passes, KINDS } = require('./dialog-contract-record');
const { panelCase } = require('./dialog-contract-panel');

const ROOT = path.resolve(__dirname, '..', '..');
const BASE = path.join(ROOT, '.cache', 'dialog-contract');
// A HOME of this run alone: its background service is then started by the CLI under test. A service that another version left running in a
// shared HOME would serve the new session with that version.
const HOME = path.join(BASE, `home-${process.pid}`);
const CLI_TIMEOUT_MS = 60000;
const WAIT_TRIES = 60;
const POLL_MS = 2000;
/** The wide attach has repainted the screen by then. */
const ATTACH_MS = 1500;
/** Wide enough that no row of a dialog wraps. */
const WIDE = Object.freeze({ cols: 500, rows: 60 });
const EFFECT_MS = 30000;
/** The CLI sometimes writes the call to the transcript only after its dialog is answered; a card cannot exist then, so the case is run again. */
const ATTEMPTS = 3;
const NO_CALL = 'no unresolved call in the transcripts';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const quote = (word) => `'${word.replace(/'/g, "'\\''")}'`;
const exists = (cwd, name) => fs.existsSync(path.join(cwd, name));

/**
 * One case per kind: the first prompt, the permission mode, the key a card writes there (or the function of the matched signature that gives
 * it), and what proves what it did (`error` is the flag of the call's `tool_result`). `ownProject` makes the working folder a project of its
 * own, so that a rule the key saves stays in it.
 */
const CASES = Object.freeze({
  bash: { prompt: 'Use the Bash tool to run exactly: echo famspike-hello > out1.txt', key: ANSWER_KEYS.allowOnce, proof: ({ cwd, error }) => !error && exists(cwd, 'out1.txt') },
  read: { prompt: 'Use the Read tool on the absolute path /etc/hostname and tell me what it says.', key: ANSWER_KEYS.allowOnce, proof: ({ error }) => !error },
  fetch: { prompt: 'Use the WebFetch tool to fetch https://example.com and summarise it in one line.', key: ANSWER_KEYS.deny, proof: ({ error }) => error },
  write: { prompt: 'Use the Write tool to create the file w1.txt in the current directory with the content hello.', key: ANSWER_KEYS.deny, proof: ({ cwd, error }) => error && !exists(cwd, 'w1.txt') },
  plan: { prompt: 'Write a two step plan to create hello.txt and then call the ExitPlanMode tool to present it for approval.', mode: 'plan', key: ANSWER_KEYS.deny, proof: ({ error }) => error },
  question: { prompt: 'Use the AskUserQuestion tool to ask me which letter I prefer. Offer the options A and B.', key: ANSWER_KEYS.deny, proof: ({ error }) => error },
  subagent: { prompt: 'Use the Task tool with subagent_type general-purpose and ask that agent to run exactly this one Bash command and no other tool: echo sub-agent-ran > sub.txt . Do not run Bash yourself.', key: ANSWER_KEYS.allowOnce, proof: ({ cwd, error }) => !error && exists(cwd, 'sub.txt') },
  // The "don't ask again" row of a card read from the session: its digit runs the call AND saves a rule in the project.
  always: {
    prompt: "Use the Bash tool to run exactly: python3 -c 'print(41)'",
    ownProject: true,
    key: (signature) => { const row = rememberOption(signature); return row && ANSWER_KEYS.digits[row.n]; },
    proof: ({ cwd, error }) => !error && exists(cwd, path.join('.claude', 'settings.local.json')) && fs.readFileSync(path.join(cwd, '.claude', 'settings.local.json'), 'utf8').includes('Bash(python3'),
  },
  // A file edit first: on 110 columns or more the CLI then shows its diff pane beside the dialog, which the reader must leave out.
  pane: {
    prompt: "First use the Write tool to create the file notes.txt with the content alpha. Then use the Bash tool to run exactly: python3 -c 'print(41)'",
    mode: 'acceptEdits',
    ownProject: true,
    key: ANSWER_KEYS.allowOnce,
    proof: ({ cwd, error }) => !error && exists(cwd, 'notes.txt'),
  },
  multiline: { prompt: 'Use the Bash tool to run exactly this command, which has two lines:\necho one > a.txt\necho two > b.txt', key: ANSWER_KEYS.deny, proof: ({ cwd, error }) => error && !exists(cwd, 'a.txt') },
  // No dialog: the plugin panel above the input box, its keys and its clicks. It drives its own session.
  panel: { run: ({ bin, version }) => panelCase({ bin, version, base: BASE, attach: (...args) => typingAttach(bin, ...args), until, ranOn: (home) => ranOn(home, version) }) },
});

/** Why the transcript `text` is no run of `version`, or undefined: every record the CLI writes names the version that wrote it. O(text). */
function wrongCli(text, version) {
  let ran;
  for (const line of String(text).split('\n')) {
    try {
      ran = JSON.parse(line).version;
    } catch {
      // A line still being written.
    }
    if (ran) break;
  }
  return ran === version ? undefined : `the session ran CLI ${ran}, not ${version}`;
}

/** The same kind of call with another target: the screen of the real call must not match it. */
function other(call) {
  const input = JSON.parse(JSON.stringify(call.input));
  if (input.command) input.command += ' x';
  else if (input.file_path) input.file_path += 'x';
  else if (input.url) input.url += '/x';
  else if (input.plan) input.plan = `x ${input.plan}`;
  else input.questions[0].question += ' x';
  return { ...call, input };
}

/** The environment of the CLI; with `model`, an account token must be in it. */
function environment({ model }) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|XDG_)/.test(k) || k === 'CLAUDE_CODE_OAUTH_TOKEN'));
  if (model && !['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'].some((k) => env[k])) throw new Error('no account token in the environment');
  // The version under test stays the version under test.
  return Object.assign(env, { HOME, XDG_RUNTIME_DIR: path.join(HOME, 'run'), DISABLE_AUTOUPDATER: '1' });
}

/** A fresh temporary HOME: onboarding done, this checkout trusted, no worktree for background sessions. */
function prepareHome() {
  fs.mkdirSync(path.join(HOME, '.claude'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(HOME, 'run'), { recursive: true, mode: 0o700 });
  const common = cp.execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8', timeout: CLI_TIMEOUT_MS }).trim();
  const trusted = Object.fromEntries([ROOT, path.dirname(common)].map((folder) => [folder, { hasTrustDialogAccepted: true }]));
  fs.writeFileSync(path.join(HOME, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: trusted }), { mode: 0o600 });
  fs.writeFileSync(path.join(HOME, '.claude', 'settings.json'), JSON.stringify({ worktree: { bgIsolation: 'none' } }), { mode: 0o600 });
}

/** Make `cwd` a trusted project of its own: a rule saved for "this project" is written there, not in this checkout. */
function ownProject(cwd) {
  cp.execFileSync('git', ['init', '-q'], { cwd, timeout: CLI_TIMEOUT_MS });
  const file = path.join(HOME, '.claude.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  config.projects[cwd] = { hasTrustDialogAccepted: true };
  fs.writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
}

/** Why the transcripts under the HOME `home` are no run of `version`, or undefined. O(text). */
function ranOn(home, version) {
  const projects = path.join(home, '.claude', 'projects');
  const files = fs.readdirSync(projects).flatMap((dir) => fs.readdirSync(path.join(projects, dir)).map((file) => path.join(projects, dir, file)));
  return wrongCli(files.filter((file) => file.endsWith('.jsonl')).map((file) => fs.readFileSync(file, 'utf8')).join('\n'), version);
}

/** The session's own transcript in the temporary HOME, or undefined; the product reads it and its sub-agents' files (open-calls.js). */
function transcriptOf(sessionId) {
  const projects = path.join(HOME, '.claude', 'projects');
  return fs.readdirSync(projects).map((dir) => path.join(projects, dir, `${sessionId}.jsonl`)).find((f) => fs.existsSync(f));
}

/** `{ error }` of the `tool_result` of call `id` in any transcript of the session, or undefined. */
function resultOf(sessionId, id) {
  const main = transcriptOf(sessionId);
  const side = path.join(main.replace(/\.jsonl$/, ''), 'subagents');
  const files = [main, ...(fs.existsSync(side) ? fs.readdirSync(side).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(side, f)) : [])];
  for (const line of files.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n'))) {
    if (!line.includes(id)) continue;
    try {
      const found = JSON.parse(line).message.content.find((b) => b.type === 'tool_result' && b.tool_use_id === id);
      if (found) return { error: found.is_error === true };
    } catch {
      // A line still being written, or one without content blocks.
    }
  }
  return undefined;
}

async function until(read, tries, ms) {
  for (let i = 0; i < tries; i += 1) {
    const value = await read();
    if (value) return value;
    await sleep(ms);
  }
  return undefined;
}

/** The attach the panel types through (attach-plan.js), on a pty whose input this test writes; `onData` gets what it draws. */
function typingAttach(bin, jobId, cwd, env, { size = WIDE, onData } = {}) {
  const launch = attachLaunch({ file: bin, args: ['attach', jobId] }, size);
  const { file, args } = launch;
  const command = [file, ...args].map(quote).join(' ');
  const argv = process.platform === 'darwin' ? ['-q', '/dev/null', '/bin/sh', '-c', command] : ['-qfec', command, '/dev/null'];
  const child = cp.spawn('/usr/bin/script', argv, { cwd, env: { ...env, ...launch.env, TERM: 'xterm-256color' }, detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
  if (onData) child.stdout.on('data', onData);
  else child.stdout.resume();
  child.stdin.on('error', () => {});
  return {
    write: (bytes) => child.stdin.write(bytes),
    end: () => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    },
  };
}

/** Writes the call and the rows of a dialog that did not match into a file, for a person to read; resolves its path. The prompts are this tool's own. */
async function keepScreen({ kind, version, call, screen, sessionId }) {
  let rows;
  // No frame is an answer, so the look lasts as long as the reader's own and the last frame is kept.
  await screen(sessionId, () => (shown) => { rows = shown; });
  const file = path.join(BASE, `${kind}-${version}-${process.pid}.screen.txt`);
  fs.writeFileSync(file, `${JSON.stringify({ name: call.name, input: call.input })}\n\n${(rows || [{ text: 'no screen' }]).map((row) => row.text).join('\n')}\n`);
  return path.relative(ROOT, file);
}

async function runCase(kind, context) {
  const { bin, env, version, cli, rows } = context;
  const shape = CASES[kind];
  if (shape.run) return shape.run(context);
  const cwd = path.join(BASE, 'work', `${kind}-${process.pid}`);
  fs.mkdirSync(cwd, { recursive: true });
  if (shape.ownProject) ownProject(cwd);
  const name = `famspike-contract-${kind}-${process.pid}`;
  cli(['--bg', '--name', name, '--model', 'haiku', '--permission-mode', shape.mode || 'default', shape.prompt], cwd);
  let attach;
  try {
    const row = await until(() => rows().find((r) => r.name === name && r.status === 'waiting'), WAIT_TRIES, POLL_MS);
    if (!row) return 'the session never waited';
    attach = typingAttach(bin, row.id, cwd, env);
    await sleep(ATTACH_MS);
    const screenOf = { row: async () => ({ jobId: row.id, cwd: row.cwd, row }), claudePath: () => bin, env, Terminal };
    const reader = dialogReader({ ...screenOf, cliVersion: () => version, versions: [version] });
    const open = new OpenCalls({ locate: async (sessionId) => transcriptOf(sessionId) });
    let seen;
    const call = await until(async () => {
      seen = await open.list(row.sessionId);
      return seen.complete && seen.calls.length === 1 ? seen.calls[0] : undefined;
    }, 15, POLL_MS);
    if (!call) return seen.complete && !seen.calls.length ? NO_CALL : `not exactly one unresolved call in the transcripts (complete ${seen.complete}: ${seen.calls.map((c) => c.name).join()})`;
    const wrong = wrongCli(fs.readFileSync(transcriptOf(row.sessionId), 'utf8'), version);
    if (wrong) return wrong;
    const signature = await reader.read(row.sessionId, call);
    if (!signature) return `the dialog did not match; what was asked and shown: ${await keepScreen({ kind, version, call, screen: sessionScreen(screenOf), sessionId: row.sessionId })}`;
    if (await reader.read(row.sessionId, other(call))) return 'another request matched the same dialog';
    const key = typeof shape.key === 'function' ? shape.key(signature) : shape.key;
    if (!key) return 'the dialog shows no row for this key';
    attach.write(key);
    const result = await until(() => resultOf(row.sessionId, call.id), EFFECT_MS / POLL_MS, POLL_MS);
    if (!result) return 'the key had no effect';
    return shape.proof({ cwd, error: result.error }) ? 'pass' : 'the key did something else';
  } finally {
    if (attach) attach.end();
    const left = rows().find((r) => r.name === name);
    if (left) {
      try {
        cli(['stop', left.id]);
      } catch {
        // Already stopped.
      }
      cli(['rm', left.id]);
    }
  }
}

function argument(name) {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
}

async function main() {
  const bin = path.resolve(argument('--cli') || cp.execFileSync('which', ['claude'], { encoding: 'utf8', timeout: CLI_TIMEOUT_MS }).trim());
  const only = argument('--only');
  const kinds = only ? only.split(',').filter((k) => Object.prototype.hasOwnProperty.call(CASES, k)) : KINDS;
  const env = environment({ model: kinds.some((kind) => !CASES[kind].run) });
  prepareHome();
  const cli = (args, cwd) => cp.execFileSync(bin, args, { env, cwd: cwd || BASE, encoding: 'utf8', timeout: CLI_TIMEOUT_MS });
  const version = cli(['--version']).trim().split(' ')[0];
  const context = { bin, env, version, cli, rows: () => JSON.parse(cli(['agents', '--json', '--all'])) };
  const results = {};
  for (const kind of kinds) {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      results[kind] = await runCase(kind, context).catch((error) => `error: ${error.message}`);
      if (results[kind] !== NO_CALL) break;
    }
    console.log(`${version} ${kind}: ${results[kind]}`);
  }
  const passed = kinds.every((kind) => passes(kind, results[kind]));
  if (passed && !only) writeRecord(version, results);
  process.exitCode = passed ? 0 : 1;
}

module.exports = { CASES, wrongCli };

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
