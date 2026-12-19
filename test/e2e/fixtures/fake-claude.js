#!/usr/bin/env node
'use strict';
// A fake `claude` CLI for the end-to-end tests. It never talks to a network or a real session: every answer comes from
// the JSON state file named by FAKE_CLAUDE_STATE, and every call is appended to FAKE_CLAUDE_LOG (one JSON line each).
// Supported: agents --json --all | --resume <session> --bg [-- <prompt>] | stop <id> | rm <id> | attach <id> | --version.
const fs = require('fs');

const stateFile = process.env.FAKE_CLAUDE_STATE;
const logFile = process.env.FAKE_CLAUDE_LOG;
const args = process.argv.slice(2);

function fail(message) {
  process.stderr.write(`fake claude: ${message}\n`);
  process.exit(2);
}

if (!stateFile) fail('FAKE_CLAUDE_STATE is not set, refusing to run');
if (logFile) fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), args })}\n`);

const read = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
/** Write through a rename, so a concurrent reader never sees half a file. */
const write = (state) => {
  fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify(state, null, 2));
  fs.renameSync(`${stateFile}.tmp`, stateFile);
};
const find = (state, key) => state.sessions.find((s) => s.id === key || s.sessionId === key);

function main() {
  const [verb, ...rest] = args;
  if (verb === '--version') return process.stdout.write('0.0.0-fake\n');
  if (verb === 'agents' && rest.includes('--json')) return process.stdout.write(`${JSON.stringify(read().sessions)}\n`);
  if (verb === '--resume') return resume(rest);
  if (!['stop', 'rm', 'attach'].includes(verb)) return fail(`unsupported command: ${args.join(' ')}`);
  const state = read();
  const target = find(state, rest[0]);
  if (!target) return fail(`no such session: ${rest[0]}`);
  if (verb === 'stop') Object.assign(target, { pid: undefined, state: 'stopped' });
  if (verb === 'rm') state.sessions = state.sessions.filter((s) => s !== target);
  if (verb !== 'attach') write(state);
  return process.stdout.write(`${verb} ${target.id} ok\n`);
}

/** `--resume <session> --bg [-- <prompt>]`: marks the session as running again, or renames it for a `/rename` prompt. */
function resume([sessionId, ...flags]) {
  if (!flags.includes('--bg')) return fail('only --resume <id> --bg is supported');
  const state = read();
  const target = find(state, sessionId);
  if (!target) return fail(`no such session: ${sessionId}`);
  const prompt = flags.slice(flags.indexOf('--') + 1).join(' ');
  const rename = /^\/rename (.+)$/.exec(prompt);
  if (rename) target.name = rename[1];
  else Object.assign(target, { pid: process.pid, state: 'working' });
  write(state);
  return process.stdout.write(`started in background, claude attach ${target.id}\n`);
}

main();
