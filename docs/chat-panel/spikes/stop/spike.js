'use strict';
// SPK-P4 stop: does a per-task stop (a sub-agent or a background task) exist through a supported route, and what does stopping the job do?
// Throwaway driver. Safety rules (the orchestrator's condition set, 2026-12-22):
//  - every session is started HERE, with `--name famspike-stop-<n>`, with HOME pointed at a temporary folder (never the real ~/.claude), and its id is
//    recorded in state.json;
//  - the environment passed on is scrubbed of every CLAUDE_* / CLAUDECODE variable, so the spike can never join the session that runs it;
//  - `stopOwn(id)` REFUSES unless the id is in state.json AND `claude agents --json --all` lists that id with a name that starts with `famspike-stop-`;
//    it prints the id and the name before it stops anything. There is no other stop in this file.
// Usage: node spike.js <step> [args]   steps: start, rows, procs, tui-open, tui-send, tui-capture, tui-close, stop-job, cleanup
const { spawnSync } = require('child_process');
const fs = require('fs');

const BASE = '/home/ifundeasy/Developer/vibeskoding/familiar-vscode/.cache/20261222_stop-spike';
const SPIKE_HOME = `${BASE}/home`;
const WORK = `${BASE}/work`;
const STATE = `${BASE}/state.json`;
const PREFIX = 'famspike-stop-';
const PROMPT_SHELLS = "Use the Bash tool twice, each call with run_in_background true: first command 'sleep 280', second command 'sleep 281'. After both have started, reply with the single word started and do nothing else.";
const PROMPTS = {
  shells: PROMPT_SHELLS,
  mixed: "Do two things, both in the background: (1) call the Agent tool once with run_in_background true, subagent_type general-purpose, description 'sleepy agent', prompt 'Run the bash command sleep 250 using the Bash tool, then reply with the word done.'; (2) call the Bash tool once with run_in_background true and command 'sleep 282'. After both have started, reply with the single word started and do nothing else.",
};

const state = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { ids: [], log: [] });
const save = (s) => fs.writeFileSync(STATE, JSON.stringify(s, null, 2));

/** The environment of every child: no CLAUDE_* and no CLAUDECODE, HOME is the spike's own. */
function env() {
  const out = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^CLAUDE/.test(k)) out[k] = v;
  return { ...out, HOME: SPIKE_HOME };
}

function claude(args, { timeout = 60000 } = {}) {
  const r = spawnSync('claude', args, { cwd: WORK, env: env(), timeout, encoding: 'utf8' });
  const line = `$ claude ${args.join(' ')}\n${(r.stdout || '').trim()}${r.stderr ? `\n[stderr] ${r.stderr.trim()}` : ''}\n[exit ${r.status}]`;
  console.log(line);
  return r;
}

function rows() {
  const r = spawnSync('claude', ['agents', '--json', '--all'], { cwd: WORK, env: env(), timeout: 30000, encoding: 'utf8' });
  try {
    return JSON.parse(r.stdout);
  } catch {
    return [];
  }
}

/** The only stop in this file. Throws (and stops nothing) unless `id` is one this spike started and is listed with a famspike-stop- name. */
function stopOwn(id) {
  const s = state();
  const row = rows().find((r) => r.id === id);
  console.log(`STOP check: id=${id} name=${row && row.name} known=${s.ids.includes(id)}`);
  if (!s.ids.includes(id)) throw new Error(`refused: ${id} was not started by this spike`);
  if (!row || typeof row.name !== 'string' || !row.name.startsWith(PREFIX)) throw new Error(`refused: ${id} is not listed with a ${PREFIX} name`);
  console.log(`STOP ${id} (${row.name})`);
  return claude(['stop', id]);
}

const SOCKET = 'famspike-stop';

/** tmux on the spike's own socket (its own server, scrubbed environment), so the user's tmux is never touched. */
function tmux(args) {
  const r = spawnSync('tmux', ['-L', SOCKET, ...args], { cwd: WORK, env: env(), timeout: 20000, encoding: 'utf8' });
  return r;
}

/** Throws unless `id` is a session this spike started and that is listed with a famspike-stop- name (the same test as the stop's). */
function assertOwn(id) {
  const row = rows().find((r) => r.id === id);
  if (!state().ids.includes(id) || !row || !String(row.name).startsWith(PREFIX)) throw new Error(`refused: ${id} is not a famspike-stop- session of this spike`);
  return row;
}

const steps = {
  /** The processes of this spike's own HOME: the sleeps its sessions started, and the daemon (found by the spike HOME in their environment). */
  procs() {
    const r = spawnSync('ps', ['-eo', 'pid,ppid,etimes,args'], { encoding: 'utf8' });
    const out = r.stdout.split('\n').filter((l) => /sleep 28[01]$|--daemon|supervis|stop-spike/.test(l) && !/ps -eo/.test(l)).map((l) => l.slice(0, 200));
    console.log(out.join('\n'));
  },
  'tui-open'(id) {
    assertOwn(id);
    tmux(['kill-server']);
    const r = tmux(['new-session', '-d', '-s', 's', '-x', '130', '-y', '45', `claude attach ${id}`]);
    console.log('tmux new-session exit', r.status, (r.stderr || '').trim());
  },
  'tui-send'(...keys) {
    const r = tmux(['send-keys', '-t', 's', ...keys]);
    console.log('send-keys', JSON.stringify(keys), 'exit', r.status, (r.stderr || '').trim());
  },
  'tui-capture'() {
    console.log(tmux(['capture-pane', '-p', '-t', 's']).stdout);
  },
  'tui-close'() {
    // Ends only the attach client in the spike's own tmux server; the background session itself keeps running.
    tmux(['kill-server']);
    console.log('tmux server of the spike closed');
  },
  start(n = '1', kind = 'shells') {
    const r = claude(['--bg', '--model', 'haiku', '--name', `${PREFIX}${n}`, '--allowed-tools', 'Bash,Agent', '--', PROMPTS[kind]]);
    const id = /\b([0-9a-f]{6,10})\b/.exec(r.stdout || '');
    const s = state();
    const row = rows().find((x) => typeof x.name === 'string' && x.name === `${PREFIX}${n}`);
    const found = row ? row.id : id && id[1];
    if (found && !s.ids.includes(found)) s.ids.push(found);
    save(s);
    console.log('recorded', found);
  },
  rows() {
    console.log(JSON.stringify(rows(), null, 2));
  },
  'stop-job'(id) {
    stopOwn(id);
  },
  cleanup() {
    for (const id of state().ids) {
      try {
        stopOwn(id);
      } catch (e) {
        console.log(String(e.message));
      }
    }
  },
};

const [step, ...args] = process.argv.slice(2);
if (!steps[step]) throw new Error(`unknown step ${step}`);
steps[step](...args);
