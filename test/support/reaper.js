'use strict';
// The process behind instance-guard.js. Usage: node reaper.js <profile folder> [runner pid]
// Waits for its stdin to end (the launcher released the instance, or died) or for the runner to be gone, then ends the instance and
// removes the folder unless it was told `keep`. It only ever signals processes that name this folder, and their descendants.
// Windows keeps a dead parent's pid on a process and gives that pid to a new one, so a parent id alone can adopt a stranger (the runner's
// console host among them): a child there is also no older than its parent. Each stranger left alone is written to .cache/reaper.log.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { removeTreeBestEffort } = require('./remove-tree');

const RUNNER_POLL_MS = 500;
const ROUND_MS = 200;
const TERM_ROUNDS = 15;
const MAX_ROUNDS = 50;
// On Windows the listing starts PowerShell, which alone can take more than 10 s on a loaded machine.
const LIST_TIMEOUT_MS = process.platform === 'win32' ? 30000 : 10000;
const LIST_MAX_BYTES = 32 * 1024 * 1024;
/** Printed by ci.yml on Windows. */
const LOG_FILE = path.resolve(__dirname, '..', '..', '.cache', 'reaper.log');

/** Matches a command line with a `--flag=` argument that is `folder` or lies below it (profile, crash database, logs). */
function marker(folder) {
  const literal = folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`--[A-Za-z-]+=${literal}(?=$|[\\0 "/\\\\])`);
}

function linuxProcesses() {
  const list = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, 'utf8');
      // The fields after the parenthesised name: state, then the parent's pid.
      const [state, ppid] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (state === 'Z') continue;
      list.push({ pid: Number(name), ppid: Number(ppid), command: fs.readFileSync(`/proc/${name}/cmdline`, 'utf8') });
    } catch {
      // Ended while being read.
    }
  }
  return list;
}

function listedProcesses() {
  const windows = process.platform === 'win32';
  const file = windows ? 'powershell.exe' : 'ps';
  const args = windows
    ? ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $([int64]$_.CreationDate.Ticks) $($_.CommandLine)" }']
    : ['-axww', '-o', 'pid=,ppid=,command='];
  const out = execFileSync(file, args, { encoding: 'utf8', timeout: LIST_TIMEOUT_MS, maxBuffer: LIST_MAX_BYTES, windowsHide: true });
  if (windows) return parseCimLines(out);
  return out.split(/\r?\n/).map((line) => /^\s*(\d+)\s+(\d+)\s?(.*)$/.exec(line)).filter(Boolean)
    .map(([, pid, ppid, command]) => ({ pid: Number(pid), ppid: Number(ppid), command }));
}

const processes = () => (process.platform === 'linux' ? linuxProcesses() : listedProcesses());

/** `pid ppid created command` lines; `created` is the start time in ticks (Windows only, 0 when the system gives none). */
function parseCimLines(out) {
  return out.split(/\r?\n/).map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s?(.*)$/.exec(line)).filter(Boolean)
    .map(([, pid, ppid, created, command]) => ({ pid: Number(pid), ppid: Number(ppid), created: Number(created), command }));
}

/** False when `child` started before `parent`: its parent id is a reused one. Without both start times the id is trusted. */
const bornOf = (child, parent) => !child.created || !parent.created || child.created >= parent.created;

/**
 * The processes of `list` that match `mark`, and all their descendants, never this one. `onStranger(entry, parent)` is told each process
 * whose parent id names a member of the instance that is younger than it. O(n) in the processes.
 */
function instanceOf(list, mark, onStranger = () => {}) {
  const children = new Map();
  for (const entry of list) {
    if (!children.has(entry.ppid)) children.set(entry.ppid, []);
    children.get(entry.ppid).push(entry);
  }
  const found = new Map();
  const queue = list.filter((entry) => mark.test(entry.command));
  for (const entry of queue) {
    if (entry.pid === process.pid || found.has(entry.pid)) continue;
    found.set(entry.pid, entry);
    for (const child of children.get(entry.pid) || []) {
      if (bornOf(child, entry)) queue.push(child);
      else onStranger(child, entry);
    }
  }
  return found;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The program's file name only: a whole command line can carry what a log must not. */
const programOf = (command) => (/^\s*(?:"([^"]*)"|(\S+))/.exec(command) || []).slice(1).join('').split(/[/\\]/).pop() || '?';

/** A line of the CI diagnostic; the cleanup goes on without it when it cannot be written. */
function note(line) {
  try {
    fs.appendFileSync(LOG_FILE, `${line}\n`);
  } catch {
    // Nothing to do: it is only a diagnostic.
  }
}

/** One line for each stranger of a run, so a failing CI run shows what a parent id alone would have ended. */
function reportStrangers(told) {
  return (stranger, parent) => {
    if (told.has(stranger.pid)) return;
    told.add(stranger.pid);
    note(`left alone: ${programOf(stranger.command)} (pid ${stranger.pid}) is older than ${programOf(parent.command)} (pid ${parent.pid}), which has its parent id`);
  };
}

/** End the instance: ask first, force after `TERM_ROUNDS`; a descendant stays a target after its parent has gone. */
async function endInstance(mark) {
  const known = new Map();
  const onStranger = reportStrangers(new Set());
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const list = processes();
    for (const [pid, entry] of instanceOf(list, mark, onStranger)) {
      // Windows: what is ended only for its parent id is named too, so a lost console or runner process can be traced to here.
      if (process.platform === 'win32' && !known.has(pid) && !mark.test(entry.command)) note(`ends a descendant: ${programOf(entry.command)} (pid ${pid}, parent ${entry.ppid})`);
      known.set(pid, entry.command);
    }
    const left = list.filter((entry) => known.get(entry.pid) === entry.command);
    if (!left.length) return;
    for (const { pid } of left) {
      try {
        process.kill(pid, round < TERM_ROUNDS ? 'SIGTERM' : 'SIGKILL');
      } catch {
        // Already gone.
      }
    }
    await sleep(ROUND_MS);
  }
}

const running = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

function main([folder, runner]) {
  if (!folder || !path.isAbsolute(folder) || !folder.split(path.sep).includes('.cache')) throw new Error(`not a test folder: ${folder}`);
  let told = '';
  let started = false;
  const reap = async () => {
    if (started) return;
    started = true;
    await endInstance(marker(folder));
    if (!told.includes('keep')) removeTreeBestEffort(folder);
    process.exit(0);
  };
  process.stdin.on('data', (chunk) => { told += chunk; });
  process.stdin.on('end', reap);
  process.stdin.on('error', reap);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, reap);
  if (runner) setInterval(() => { if (!running(Number(runner))) reap(); }, RUNNER_POLL_MS);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { marker, instanceOf, parseCimLines, programOf, processes };
