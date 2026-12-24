#!/usr/bin/env node
'use strict';
// A fake `claude` CLI for the end-to-end tests. It never talks to a network or a real session: every answer comes from
// the JSON state file named by FAKE_CLAUDE_STATE, and every call is appended to FAKE_CLAUDE_LOG (one JSON line each).
// Supported: agents --json --all | --bg [--name <name>] [-- <prompt>] | --resume <session> --bg [-- <prompt>] | stop <id> | rm <id> | attach <id> | --version.
// `attach <id>` stays attached until its input ends or it is told to stop: it records the bytes written to it and writes the transcript
// records the real CLI would (see fake-attach.js).
// The prompts it understands are `/rename <name>` and `/cd <folder>` (see `cd`); any other prompt just marks the session running.
// `attach` sets raw mode before anything else: bytes that arrive before it are changed or held by the terminal (CR becomes LF; a Windows
// console keeps them as a line being edited), and the real CLI draws its first frame in about 45 ms.
if (process.argv[2] === 'attach' && process.stdin.isTTY) process.stdin.setRawMode(true);
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { replaceFile } = require('./replace-file');

const stateFile = process.env.FAKE_CLAUDE_STATE;
const logFile = process.env.FAKE_CLAUDE_LOG;
const args = process.argv.slice(2);

function fail(message) {
  process.stderr.write(`fake claude: ${message}\n`);
  process.exit(2);
}

if (!stateFile) fail('FAKE_CLAUDE_STATE is not set, refusing to run');
// The fake's own helper process (fake-attach.js `work`) is no call of Familiar's and is not logged.
// The verb is written out: a module loaded up here would delay every other command.
const isWork = args[0] === 'fake-session-work';
if (logFile && !isWork) fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), args })}\n`);

const read = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
/** Write through a rename, so a concurrent reader never sees half a file. */
const write = (state) => {
  fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify(state, null, 2));
  replaceFile(`${stateFile}.tmp`, stateFile);
};
/** `stop`: the job ends. A row marked `endsOnStop` (by the test that made it) owns a real process, which is ended too. */
function stop(target) {
  if (target.endsOnStop && target.pid) {
    try {
      process.kill(target.pid);
    } catch {
      // Already gone.
    }
  }
  Object.assign(target, { pid: undefined, state: 'stopped' });
}
const find = (state, key) => state.sessions.find((s) => s.id === key || s.sessionId === key);

/** One delayed piece of a session's work: `<job> <ms> <method of FakeAttach> <json arguments>`. */
function sessionWork([jobId, ms, method, json]) {
  const { FakeAttach } = require('./fake-attach');
  const io = { stateFile, configDir: process.env.CLAUDE_CONFIG_DIR, readState: read, writeState: write, find };
  setTimeout(() => new FakeAttach(io, jobId)[method](...JSON.parse(json)), Number(ms));
}

// Agent view off, as the real CLI says it (2.1.357 and 2.1.138 in a throwaway HOME, 2026-12-25): the same words on stderr and exit status 1. The
// highest settings file with a boolean `disableAgentView` decides (local, project, user; a project `false` over a user `true` keeps it on); an `env`
// block or the variable itself turns it off too. A test can force a refusal through `agentView` in the state file (`setting`, `env` or `old`),
// which stands for a source the extension cannot read (managed settings) or for an old CLI.
const OFF_VALUES = new Set(['1', 'true', 'yes']);
const settingsOf = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
};
function agentViewRefusal(verb, rest) {
  const label = verb === 'agents' && rest.includes('--json') ? 'claude agents --json' : args.includes('--bg') ? '--bg' : ['attach', 'logs', 'stop', 'rm', 'respawn'].includes(verb) ? verb : undefined;
  if (!label) return undefined;
  const forced = read().agentView;
  if (forced === 'old') return label === '--bg' ? "'--bg' is not enabled. If this is unexpected, retry in a moment." : "error: unknown option '--json'";
  const files = [path.join(process.cwd(), '.claude', 'settings.local.json'), path.join(process.cwd(), '.claude', 'settings.json'), path.join(process.env.CLAUDE_CONFIG_DIR || '', 'settings.json')].map(settingsOf);
  const viaEnv = OFF_VALUES.has(String(process.env.CLAUDE_CODE_DISABLE_AGENT_VIEW || '').toLowerCase()) || files.some((f) => f && f.env && OFF_VALUES.has(String(f.env.CLAUDE_CODE_DISABLE_AGENT_VIEW || '').toLowerCase()));
  if (forced === 'env' || viaEnv) return `'${label}' is disabled by CLAUDE_CODE_DISABLE_AGENT_VIEW.`;
  const decided = files.find((f) => f && typeof f.disableAgentView === 'boolean');
  if (forced === 'setting' || (decided && decided.disableAgentView)) return `'${label}' is disabled by the 'disableAgentView' setting.`;
  return undefined;
}

/** The CLI lists a job from its folder: a fixture row whose folder was moved away is gone from the listing (CLI 2.1.357, checked 2026-12-25). */
function isListed(row) {
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  return !row.hasJobFolder || !configDir || fs.existsSync(path.join(configDir, 'jobs', row.id));
}

function main() {
  const [verb, ...rest] = args;
  if (isWork) return sessionWork(rest);
  const refusal = agentViewRefusal(verb, rest);
  if (refusal) {
    process.stderr.write(`${refusal}\n`);
    process.exit(1);
  }
  // A version Familiar was tested with, so the startup probe shows no "untested version" notice over the screens under test.
  if (verb === '--version') return process.stdout.write('2.1.353 (Claude Code)\n');
  if (verb === 'agents' && rest.includes('--json')) return process.stdout.write(`${JSON.stringify(read().sessions.filter(isListed))}\n`);
  if (verb === '--bg') return startNew(rest);
  if (verb === '--resume') return resume(rest);
  if (!['stop', 'rm', 'attach'].includes(verb)) return fail(`unsupported command: ${args.join(' ')}`);
  const state = read();
  const target = find(state, rest[0]);
  if (!target) return fail(`no such session: ${rest[0]}`);
  if (verb === 'stop') stop(target);
  if (verb === 'rm') state.sessions = state.sessions.filter((s) => s !== target);
  if (verb === 'attach') return attach(target);
  write(state);
  return process.stdout.write(`${verb} ${target.id} ok\n`);
}

/** `attach <id>`: the pty-less stand-in of the session's terminal screen; ends when its input ends or on SIGTERM. */
function attach(target) {
  process.stdout.write(`attach ${target.id} ok\n`);
  const { FakeAttach } = require('./fake-attach');
  const io = { stateFile, configDir: process.env.CLAUDE_CONFIG_DIR, readState: read, writeState: write, find };
  return new FakeAttach(io, target.id).run().then(() => process.exit(0));
}

/** Claude Code's folder name for a project: every character outside A-Za-z0-9 becomes `-`. */
const encode = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');

/**
 * `/cd <folder>`, as Claude Code does it (its own behaviour, observed through the CLI): the transcript moves to the project
 * folder of `folder` and keeps its session id, the records name the new folder, and a NEW background job of the session is
 * listed in `folder` (state `working`, status `idle`: a local slash command never ends a turn) with a state file of its own.
 * The jobs the session already had stay listed; whoever asked for the move removes them.
 */
function cd(state, target, folder) {
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  if (!configDir) return fail('CLAUDE_CONFIG_DIR is not set, refusing to move a transcript');
  const from = path.join(configDir, 'projects', encode(target.cwd), `${target.sessionId}.jsonl`);
  const toDir = path.join(configDir, 'projects', encode(folder));
  fs.mkdirSync(toDir, { recursive: true });
  const to = path.join(toDir, `${target.sessionId}.jsonl`);
  const renamed = (line) => {
    const record = JSON.parse(line);
    return JSON.stringify(record.cwd ? { ...record, cwd: folder } : record);
  };
  const moved = `${fs.readFileSync(from, 'utf8').split('\n').filter(Boolean).map(renamed).join('\n')}\n`;
  fs.writeFileSync(to, moved);
  fs.unlinkSync(from);
  const id = crypto.createHash('sha1').update(`${target.sessionId}:${folder}`).digest('hex').slice(0, 8);
  const jobDir = path.join(configDir, 'jobs', id);
  fs.mkdirSync(jobDir, { recursive: true });
  fs.writeFileSync(path.join(jobDir, 'state.json'), JSON.stringify({ state: 'working', detail: 'cd', updatedAt: new Date().toISOString(), bgIsolation: 'none' }));
  state.sessions.push({
    kind: 'background', id, sessionId: target.sessionId, cwd: folder, name: target.name, state: 'working', status: 'idle', startedAt: Date.now(),
  });
}

/**
 * `--bg [--name <name>] [-- <prompt>]`: a new background session in the current folder, listed at once. Without a prompt it waits for one
 * (state `blocked`, status `idle`) and the output says so, as the CLI 2.1.348 does (checked 2026-12-22); the id is 8 hex digits.
 */
function startNew(flags) {
  const state = read();
  const nameAt = flags.indexOf('--name');
  const name = nameAt >= 0 ? flags[nameAt + 1] : undefined;
  const promptAt = flags.indexOf('--');
  const prompt = promptAt >= 0 ? flags.slice(promptAt + 1).join(' ') : '';
  const id = crypto.randomBytes(4).toString('hex');
  state.sessions.push({
    kind: 'background', id, sessionId: crypto.randomUUID(), cwd: process.cwd(), ...(name ? { name } : {}), state: prompt ? 'working' : 'blocked', status: 'idle', startedAt: Date.now(),
  });
  write(state);
  return process.stdout.write(`backgrounded \u00b7 ${id}${name ? ` \u00b7 ${name}` : ''}${prompt ? '' : ' (idle \u2014 send a prompt to start)'}\n  claude attach ${id}    open in this terminal\n`);
}

/** True when the conversation of `sessionId` is saved under the current folder. */
function hasTranscript(sessionId) {
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  return Boolean(configDir) && fs.existsSync(path.join(configDir, 'projects', encode(process.cwd()), `${sessionId}.jsonl`));
}

/**
 * The copy CLI 2.1.357 makes instead of continuing (checked 2026-12-24): a job under a new session id, with no turn and no transcript, whose
 * state file says where it was copied from.
 */
function copy(state, target) {
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  if (!configDir) return fail('CLAUDE_CONFIG_DIR is not set, refusing to write a job');
  const sessionId = crypto.randomUUID();
  const id = sessionId.slice(0, 8);
  fs.mkdirSync(path.join(configDir, 'jobs', id), { recursive: true });
  fs.writeFileSync(path.join(configDir, 'jobs', id, 'state.json'), JSON.stringify({
    state: 'working', tempo: 'blocked', sessionId, copiedFromSessionId: target.sessionId, cwd: process.cwd(), createdAt: new Date().toISOString(),
  }));
  state.sessions.push({ kind: 'background', id, sessionId, cwd: process.cwd(), state: 'blocked', status: 'idle', startedAt: Date.now() });
  write(state);
  return process.stdout.write(`backgrounded \u00b7 ${id} (idle \u2014 send a prompt to start)\n  claude attach ${id}    open in this terminal\n`);
}

/** `--resume <session> --bg [-- <prompt>]`: marks the session as running again, renames it for `/rename`, moves it for `/cd`. */
function resume([sessionId, ...flags]) {
  if (!flags.includes('--bg')) return fail('only --resume <id> --bg is supported');
  const state = read();
  let target = find(state, sessionId);
  if (!target && hasTranscript(sessionId)) {
    // A saved conversation that no job lists is continued under the same id, as `--resume <full id> --bg` does (agent view docs).
    target = { kind: 'background', id: crypto.randomBytes(4).toString('hex'), sessionId, cwd: process.cwd(), state: 'blocked', status: 'idle', startedAt: Date.now() };
    state.sessions.push(target);
    write(state);
    return process.stdout.write(`started in background, claude attach ${target.id}\n`);
  }
  if (!target) return fail(`no such session: ${sessionId}`);
  // A session with a job keeps its saved options, so any flag starts a copy; `copies` makes the CLI copy whatever it is given.
  const promptAt = flags.indexOf('--');
  const options = flags.slice(0, promptAt < 0 ? flags.length : promptAt).filter((f) => f !== '--bg');
  if (target.kind === 'background' && (options.length || target.copies)) return copy(state, target);
  // A row a test marked `resumesIdle`: continued with no prompt it waits for one, with no process whose terminal size could be read.
  if (target.resumesIdle && !flags.includes('--')) {
    Object.assign(target, { pid: undefined, state: 'blocked', status: 'idle' });
    write(state);
    return process.stdout.write(`started in background, claude attach ${target.id}\n`);
  }
  const prompt = flags.slice(flags.indexOf('--') + 1).join(' ');
  const rename = /^\/rename (.+)$/.exec(prompt);
  const move = /^\/cd (.+)$/.exec(prompt);
  if (move) cd(state, target, move[1]);
  else if (rename) target.name = rename[1];
  else Object.assign(target, { pid: process.pid, state: 'working' });
  write(state);
  return process.stdout.write(`started in background, claude attach ${target.id}\n`);
}

main();
