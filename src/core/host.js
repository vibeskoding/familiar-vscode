'use strict';
// Process and CLI helpers of Familiar (no `vscode` import). Paths come from `path` and `os.homedir()` only.
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const timers = require('timers');
const ids = require('./ids');
const model = require('./model');
const loginEnv = require('./login-env');
const { openRegular } = require('./util');

const EXEC_TIMEOUT_MS = 30000;
const MAX_BUFFER_BYTES = 32 * 1024 * 1024;
const MAX_ERROR_CHARS = 2048;
const EXIT_POLL_MS = 250;
const HEAD_BYTES = 65536;
const POWERSHELL_TIMEOUT_MS = 10000;
const PROC_STAT_STARTTIME_INDEX = 19; // field 22 of /proc/<pid>/stat, counted from the state field (field 3)
const WINDOWS_SHIM_EXT = /\.(cmd|bat)$/i;
const MAX_SHIM_BYTES = 65536;
const SHIM_ENTRY_GLOBAL = /"%dp0%\\([^"%]+\.(?:[cm]?js|exe))"/gi;
const TABLE_MAX_BUFFER = 8 * 1024 * 1024;
const BURST_MS = 1000;
const ROW_MAX_AGE_MS = 60000;
const CIM_PIDS_PER_QUERY = 64;
const PS_PATH = '/bin/ps';

/** Claude Code's config folder: `CLAUDE_CONFIG_DIR` when it is an absolute path, else `<home>/.claude`. */
function configDir({ env = process.env, home = os.homedir() } = {}) {
  const fromEnv = typeof env.CLAUDE_CONFIG_DIR === 'string' ? env.CLAUDE_CONFIG_DIR.trim() : '';
  return ids.isAbsolutePath(fromEnv) ? fromEnv : path.join(home, '.claude');
}

/** The absolute entries of PATH (empty, `.` and relative entries are skipped: never the working directory). */
function pathEntries(env, p) {
  const raw = typeof env.PATH === 'string' ? env.PATH : (typeof env.Path === 'string' ? env.Path : '');
  return raw.split(p.delimiter).filter((e) => ids.isAbsolutePath(e, p));
}

/** Program file names to try for `name`: on Windows `.exe` first, then `.cmd`. */
function candidatesOf(name, win) {
  return win ? [`${name}.exe`, `${name}.cmd`] : [name];
}

/** First existing `<dir>/<name>` over the absolute PATH entries; undefined when none. O(entries). */
function resolveOnPath(name, { platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  for (const dir of pathEntries(env, p)) {
    const hit = candidatesOf(name, win).map((c) => p.join(dir, c)).find((c) => exists(c));
    if (hit) return hit;
  }
  return undefined;
}

/**
 * A program from a setting (trimmed), else `<home>/.local/bin/<name>` when it exists, else the first match on the
 * absolute PATH entries, else the bare `<name>` (which `run` refuses: it never lets the OS search the working directory).
 * On Windows each folder is tried for `<name>.exe` first, then `<name>.cmd`.
 */
function resolveProgram(configured, name, { platform = process.platform, home = os.homedir(), env = process.env, exists = fs.existsSync } = {}) {
  if (typeof configured === 'string' && configured.trim()) return configured.trim();
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const dir = p.join(home, '.local', 'bin');
  const local = candidatesOf(name, win).map((c) => p.join(dir, c)).find((c) => exists(c));
  return local || resolveOnPath(name, { platform, env, exists }) || name;
}

/** A folder that does not answer (a dead share) is given this long before it counts as "no such file". */
const EXISTS_TIMEOUT_MS = 1500;

/** Whether `file` exists, asked off the event loop and abandoned after `timeoutMs`: a path that does not answer is "no", never a wait. */
async function existsWithin(file, { access = fs.promises.access, timeoutMs = EXISTS_TIMEOUT_MS } = {}) {
  let handle;
  const limit = new Promise((resolve) => { handle = timers.setTimeout(() => resolve(false), timeoutMs); });
  try {
    return await Promise.race([Promise.resolve().then(() => access(file)).then(() => true, () => false), limit]);
  } finally {
    timers.clearTimeout(handle);
  }
}

/**
 * `resolveProgram` without a blocking call: the same order (setting, `<home>/.local/bin`, absolute PATH entries, bare name), each candidate
 * asked with `existsWithin`, one after the other so the first in order wins. A dead PATH entry costs `timeoutMs` here, in the background,
 * and never stalls the extension host. O(candidates).
 */
async function resolveProgramAsync(configured, name, { platform = process.platform, home = os.homedir(), env = process.env, access, timeoutMs } = {}) {
  if (typeof configured === 'string' && configured.trim()) return configured.trim();
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const dirs = [p.join(home, '.local', 'bin'), ...pathEntries(env, p)];
  for (const dir of dirs) {
    for (const candidate of candidatesOf(name, win).map((c) => p.join(dir, c))) {
      if (await existsWithin(candidate, { access, timeoutMs })) return candidate;
    }
  }
  return name;
}

const PATH_TTL_MS = 5 * 60 * 1000;
const pathAnswers = new Map();

/** Forget the remembered PATH lookups (tests, and a changed PATH is a new key anyway). */
const forgetPathAnswers = () => pathAnswers.clear();

/**
 * `resolveOnPath` without a blocking call, for a bare program name: each candidate is asked with `existsWithin` (a dead PATH entry costs its
 * limit once, in the background), and the answer is remembered per (platform, PATH, name) for 5 minutes, so the next spawn does not look again.
 * With `exists` (a synchronous test seam) nothing is cached and nothing is limited. O(entries) the first time, O(1) after.
 */
async function resolveOnPathAsync(name, { platform = process.platform, env = process.env, exists, access, timeoutMs, now = Date.now } = {}) {
  if (exists) return resolveOnPath(name, { platform, env, exists });
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const key = `${platform}\0${name}\0${typeof env.PATH === 'string' ? env.PATH : env.Path}`;
  const known = pathAnswers.get(key);
  if (known && now() - known.at < PATH_TTL_MS) return known.found;
  let found;
  for (const dir of pathEntries(env, p)) {
    for (const candidate of candidatesOf(name, win).map((c) => p.join(dir, c))) {
      if (!found && await existsWithin(candidate, { access, timeoutMs })) found = candidate;
    }
    if (found) break;
  }
  pathAnswers.set(key, { found, at: now() });
  return found;
}

/** A Windows system tool from `%SystemRoot%\System32`, so no planted program in the working directory or PATH can stand in. */
function windowsTool(relative, env = process.env) {
  return path.win32.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', relative);
}

/** The JS or `.exe` entry an npm `.cmd` shim runs (`"%dp0%\node_modules\x\cli.js"`), relative to the shim's folder; undefined when none. */
function shimEntry(text) {
  const entries = [...String(text || '').matchAll(SHIM_ENTRY_GLOBAL)].map((m) => m[1]).filter((e) => !/^node\.exe$/i.test(e));
  const entry = entries[entries.length - 1];
  return entry && ids.isSafeRel(entry, path.win32) ? entry : undefined;
}

function spawnRefused(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/** `node` and the JS entry of an npm shim `file` (.cmd), or its native `.exe` entry run directly: the arguments reach the program byte for byte and no cmd.exe is involved. */
async function planShim(file, args, { readFile, exists, env }) {
  const w = path.win32;
  let text = '';
  try {
    text = (await readFile(file)).subarray(0, MAX_SHIM_BYTES).toString('utf8');
  } catch {
    throw spawnRefused('Cannot read the .cmd launcher; set a .exe path in the settings.', 'ESHIM');
  }
  const entry = shimEntry(text);
  const dir = w.dirname(file);
  if (entry && /\.exe$/i.test(entry)) return { file: w.join(dir, entry), args, options: {} };
  const local = w.join(dir, 'node.exe');
  const here = exists ? exists(local) : await existsWithin(local);
  const node = here ? local : await resolveOnPathAsync('node', { platform: 'win32', env, exists });
  if (!entry || !node) throw spawnRefused('This .cmd launcher cannot be run without cmd.exe; install the native claude.exe or set a .exe path in the settings.', 'ESHIM');
  return { file: node, args: [w.join(dir, entry), ...args], options: {} };
}

/**
 * `{ file, args, options }` for execFile: always an absolute `file` (a bare name is searched on the absolute PATH
 * entries and refused with `ENOENT` when absent); never a shell. A `.cmd` shim on Windows becomes `node <entry.js>`;
 * a shim whose entry is a native `.exe` runs that file; a shim that cannot be resolved, or a `.bat`, is refused with code `ESHIM` (CVE-2024-27980: Node cannot spawn it safely).
 */
async function spawnPlan(file, args, { platform = process.platform, env = process.env, exists, readFile = fs.promises.readFile } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (typeof file !== 'string' || !file || file.includes('\0') || !Array.isArray(args) || args.some((a) => typeof a !== 'string' || a.includes('\0'))) {
    throw spawnRefused('Invalid program or argument', 'EINVAL');
  }
  const bare = !/[\\/]/.test(file);
  const target = p.isAbsolute(file) ? file : (bare && await resolveOnPathAsync(file, { platform, env, exists }));
  if (!target) throw spawnRefused(`${file} was not found`, 'ENOENT');
  if (platform !== 'win32' || !WINDOWS_SHIM_EXT.test(target)) return { file: target, args, options: {} };
  if (!/\.cmd$/i.test(target)) throw spawnRefused('A .bat launcher cannot be run safely; set a .exe path in the settings.', 'ESHIM');
  return planShim(target, args, { readFile, exists, env });
}

/** What went wrong without echoing the command line (it may hold a prompt): the program's stderr, else a fixed phrase. */
function failureText(err, stderr, timeoutMs, file) {
  const text = String(stderr || '').trim();
  if (text) return text;
  if (err.code === 'ENOENT') return `${path.basename(file)} was not found`;
  if (err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'the program printed more than the allowed output';
  if (err.killed === true && err.signal) return `timed out after ${timeoutMs} ms`;
  return `the program exited with code ${err.code}`;
}

/**
 * The error `run` rejects with: `.code` is 'ENOENT', 'ETIMEDOUT' or the exit code; the message is stderr cut to 2 KB; `.stdout` is what the program
 * printed before it failed (a CLI that reports a failure as JSON on stdout, such as `claude plugin ... --json`), bounded like a success.
 */
function runError(err, stderr, timeoutMs, file, stdout = '') {
  const timedOut = err.killed === true && Boolean(err.signal) && err.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
  const out = new Error(failureText(err, stderr, timeoutMs, file).slice(0, MAX_ERROR_CHARS));
  out.code = timedOut ? 'ETIMEDOUT' : err.code;
  out.stdout = String(stdout || '');
  return out;
}

/** The error of a call whose working folder is gone (a renamed or deleted project): code 'ENOCWD', the folder in `.folder`. */
function missingFolderError(folder) {
  return Object.assign(new Error(`the folder ${folder} no longer exists`), { code: 'ENOCWD', folder });
}

/** True when `dir` is an existing directory (not a file). One synchronous `stat`, for checks on a hot path that must not yield. */
function isDirectorySync(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** `isDirectory` that gives up after `timeoutMs` (a dead share, an asleep NAS): a folder that does not answer is "no". */
async function isDirectoryWithin(dir, timeoutMs = EXISTS_TIMEOUT_MS) {
  let handle;
  const limit = new Promise((resolve) => { handle = timers.setTimeout(() => resolve(false), timeoutMs); });
  try {
    return await Promise.race([isDirectory(dir), limit]);
  } finally {
    timers.clearTimeout(handle);
  }
}

/** True when `dir` is an existing directory. One `stat`. */
async function isDirectory(dir) {
  try {
    return (await fs.promises.stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Run a program without a shell; resolves stdout. Always has a timeout (child is killed). Rejects with an Error whose
 * `.code` is 'ENOENT' (program missing), 'ENOCWD' (the working folder is gone: spawning there would also say ENOENT,
 * which must not read as a missing program), 'ETIMEDOUT', 'ESHIM' (see spawnPlan) or the exit code. `signal` (an AbortSignal):
 * aborting it kills the child (SIGKILL) and rejects with code 'ABORT_ERR'; an already aborted one starts nothing that lives on.
 * O(output) time and memory, bounded by `maxBuffer`.
 */
async function run(file, args, { cwd, timeoutMs = EXEC_TIMEOUT_MS, maxBuffer = MAX_BUFFER_BYTES, env, signal, group = false } = {}) {
  if (cwd !== undefined && !await isDirectory(cwd)) throw missingFolderError(cwd);
  const plan = await spawnPlan(file, args);
  // Without an `env` the program gets ours, less a credential left over from an earlier login (login-env.js).
  const given = env || loginEnv.current();
  if (group && process.platform !== 'win32') return runInGroup(plan, { cwd, env: given, maxBuffer, signal, windowsHide: true, shell: false }, timeoutMs);
  const options = { ...plan.options, cwd, env: given, timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer, signal, windowsHide: true, shell: false };
  return new Promise((resolve, reject) => {
    cp.execFile(plan.file, plan.args, options, (err, stdout, stderr) => {
      if (err) reject(runError(err, stderr, timeoutMs, plan.file, stdout));
      else resolve(String(stdout));
    });
  });
}

/** Time a process group gets to end after SIGTERM before SIGKILL. */
const GROUP_GRACE_MS = 2000;
/** How long the output of a program that has ended may stay silent before it counts as complete: a child of it can hold the pipe open for hours. */
const DRAIN_MS = 300;

/**
 * `run` for a program that starts children of its own (the CLI starts the user's hook and MCP servers): the program leads its own process
 * group; on timeout the whole group gets SIGTERM and, after GROUP_GRACE_MS, SIGKILL, and when the program ends the group is ended too, so
 * nothing it started outlives the call. The call ends when the program has ended and its output is read, not when every child has closed the
 * output. POSIX only: `run` keeps the single-process kill on Windows.
 */
function runInGroup(plan, options, timeoutMs) {
  return new Promise((resolve, reject) => {
    // `execFile` does not pass `detached` on, so the group is made with `spawn` and the output is collected here, bounded by maxBuffer.
    const child = cp.spawn(plan.file, plan.args, { ...plan.options, cwd: options.cwd, env: options.env, signal: options.signal, windowsHide: true, shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let bytes = 0;
    let stderr = '';
    let failure;
    let hardKill;
    let settled = false;
    /** What the program ended with, once it has. */
    let ended;
    const killGroup = (signalName) => {
      try {
        process.kill(-child.pid, signalName);
      } catch {
        // The group is gone.
      }
    };
    const timer = setTimeout(() => {
      if (ended) {
        cutOff();
        return;
      }
      failure = { code: 'ETIMEDOUT', message: `timed out after ${timeoutMs} ms` };
      killGroup('SIGTERM');
      hardKill = setTimeout(() => killGroup('SIGKILL'), GROUP_GRACE_MS);
    }, timeoutMs);
    child.stdout.on('data', (data) => {
      bytes += data.length;
      if (bytes > options.maxBuffer) {
        failure = failure || { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', message: 'the program printed more than the allowed output' };
        killGroup('SIGKILL');
      } else chunks.push(data);
    });
    child.stderr.on('data', (data) => {
      if (stderr.length < MAX_ERROR_CHARS) stderr += data.toString('utf8');
    });
    const finish = (code, err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(hardKill);
      killGroup('SIGTERM');
      if (failure) return reject(Object.assign(new Error((failure.code === 'ETIMEDOUT' ? failure.message : String(stderr.trim() || failure.message)).slice(0, MAX_ERROR_CHARS)), { code: failure.code }));
      if (err) return reject(runError(err, stderr, timeoutMs, plan.file));
      if (code !== 0) return reject(runError(Object.assign(new Error('exit'), { code }), stderr, timeoutMs, plan.file, Buffer.concat(chunks).toString('utf8')));
      return resolve(Buffer.concat(chunks).toString('utf8'));
    };
    /** End the call of a program that has ended although something it started still holds its output open: that is ended too. */
    const cutOff = () => {
      finish(ended.code);
      child.stdout.destroy();
      child.stderr.destroy();
      setTimeout(() => killGroup('SIGKILL'), GROUP_GRACE_MS).unref();
    };
    /** `cutOff` once the output brought nothing new for DRAIN_MS. */
    const drain = () => {
      const read = bytes + stderr.length;
      setTimeout(() => setImmediate(() => {
        // The immediate runs after the event loop looked at the pipes: output that waited behind a busy moment is counted.
        if (settled) return;
        if (bytes + stderr.length === read) cutOff();
        else drain();
      }), DRAIN_MS);
    };
    child.on('error', (err) => finish(undefined, err));
    child.on('exit', (code) => {
      ended = { code };
      // After a timeout or too much output the group is being killed: its own steps end the call.
      if (!failure) drain();
    });
    child.on('close', (code) => finish(code));
  });
}

/** True when `err` says the program does not exist. */
function isMissingProgram(err) {
  return Boolean(err) && err.code === 'ENOENT';
}

/** True when `err` says the working folder of the call does not exist (see `run`). */
function isMissingFolder(err) {
  return Boolean(err) && err.code === 'ENOCWD';
}

/** True while process `pid` exists. */
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** Resolves true once `pid` exits, false after `timeoutMs`. */
async function waitForExit(pid, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (!alive(pid)) return true;
    await new Promise((r) => setTimeout(r, EXIT_POLL_MS));
  }
  return !alive(pid);
}

/** `{ pid, ppid, startKey, command }` from the text of `/proc/<pid>/stat` (the command name may hold spaces and parentheses). */
function parseProcStat(text) {
  if (typeof text !== 'string') return undefined;
  const open = text.indexOf(' (');
  const close = text.lastIndexOf(')');
  if (open < 1 || close < open) return undefined;
  const pid = Number(text.slice(0, open));
  const fields = text.slice(close + 2).trim().split(' ');
  const ppid = Number(fields[1]);
  const startKey = fields[PROC_STAT_STARTTIME_INDEX];
  if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(ppid) || !/^\d+$/.test(startKey || '')) return undefined;
  return { pid, ppid, startKey, command: text.slice(open + 2, close) };
}

const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.*)$/;

/** Rows `{ pid, ppid, startKey, command }` from `ps -A -o pid=,ppid=,lstart=,command=` (macOS); other lines are skipped. O(lines). */
function parsePsOutput(text) {
  const rows = [];
  for (const line of String(text || '').split('\n')) {
    const m = PS_LINE.exec(line);
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), startKey: m[3].replace(/\s+/g, ' '), command: m[4].trim() });
  }
  return rows;
}

const CIM_DATE = /^\/Date\((-?\d+)\)\/$/;

/** A CIM creation date as a stable string: epoch ms from the `/Date(ms)/` form of Windows PowerShell, else the ISO text. */
function cimStartKey(value) {
  const raw = value && typeof value === 'object' ? value.value : value;
  if (typeof raw !== 'string' || !raw) return '';
  const m = CIM_DATE.exec(raw);
  return m ? m[1] : raw;
}

/** Rows `{ pid, ppid, startKey, command }` from the JSON of `Get-CimInstance Win32_Process` (one object or an array). O(rows). */
function parseCimJson(text) {
  const clean = String(text || '').replace(/^\ufeff/, '').trim();
  if (!clean) return [];
  let data;
  try {
    data = JSON.parse(clean);
  } catch {
    throw new Error('The process list is not valid JSON');
  }
  const list = Array.isArray(data) ? data : [data];
  return list
    .filter((o) => o && Number.isSafeInteger(o.ProcessId))
    .map((o) => ({ pid: o.ProcessId, ppid: Number.isSafeInteger(o.ParentProcessId) ? o.ParentProcessId : 0, startKey: cimStartKey(o.CreationDate), command: typeof o.CommandLine === 'string' ? o.CommandLine : '' }));
}

/** One process of Linux read from /proc; undefined when it is gone. */
async function readProc(pid, fsp) {
  try {
    const row = parseProcStat(await fsp.readFile(`/proc/${pid}/stat`, 'utf8'));
    if (!row || row.pid !== pid) return undefined;
    const cmdline = await fsp.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '');
    return { ...row, command: cmdline.replace(/\0+/g, ' ').trim() || row.command };
  } catch {
    return undefined;
  }
}

/** The CIM query for the processes `pids` (safe integers only, formatted from numbers). */
function cimQueryFor(pids) {
  const filter = pids.map((pid) => `ProcessId=${Number(pid)}`).join(' OR ');
  return `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,ParentProcessId,CreationDate,CommandLine | ConvertTo-Json -Compress`;
}

const PS_ENV = { LC_ALL: 'C', LANG: 'C' };

/**
 * Process facts for the pids Familiar tracks. `snapshot(pids)` returns a Map pid -> `{ ppid, command, startKey }` for
 * the requested pids and their parents that are alive. `ppid` and `startKey` never change during a pid's life, so on
 * macOS and Windows they are cached per pid: alive cached pids cost no process at all (a `kill(pid, 0)` each), unknown
 * pids cost one `ps` (macOS, run under LC_ALL=C: `lstart` is locale dependent) or one filtered CIM query per 64 pids
 * (Windows, plus one for unknown parents), a pid that was looked up and not found is not looked up again for 1 s, and
 * never more than one external command runs at a time. A cached row is asked again after 60 s and is forgotten as soon as
 * its pid is neither requested nor the parent of a requested pid, so a pid that the system reuses cannot keep the
 * previous process's facts (a fresh answer with another start key replaces the row). `snapshot(pids, { fresh: true })` skips the cache for the
 * requested pids (no parents): the identity check before a kill. Linux reads /proc for the requested pids only.
 * Time O(pids + cached pids); the cache holds only live pids that were requested, or their parents.
 */
class ProcessTable {
  constructor({ platform = process.platform, runner = run, fsp = fs.promises, isAlive = alive, clock = Date.now } = {}) {
    this.platform = platform;
    this.runner = runner;
    this.fsp = fsp;
    this.isAlive = isAlive;
    this.clock = clock;
    this.rows = new Map();
    this.confirmedAt = new Map();
    this.missed = new Map();
    this.tail = Promise.resolve();
  }

  /** Map of the requested pids and their parents that are alive now. */
  async snapshot(pids, { fresh = false } = {}) {
    const wanted = [...new Set((pids || []).filter((n) => Number.isSafeInteger(n) && n > 0))];
    if (!wanted.length) return new Map();
    if (this.platform === 'linux') return this.pick(await this.readLinux(wanted), wanted);
    const turn = this.tail.then(() => this.lookup(wanted, fresh));
    this.tail = turn.catch(() => undefined);
    return turn;
  }

  /** Requested rows plus their parents, without the pids of other processes. */
  pick(table, wanted) {
    const out = new Map();
    for (const pid of wanted) {
      const row = table.get(pid);
      if (!row) continue;
      out.set(pid, row);
      const parent = table.get(row.ppid);
      if (parent) out.set(row.ppid, parent);
    }
    return out;
  }

  async readLinux(wanted) {
    const table = new Map();
    const known = new Set(wanted);
    const rows = await Promise.all(wanted.map((pid) => readProc(pid, this.fsp)));
    const parents = [...new Set(rows.filter(Boolean).map((r) => r.ppid))].filter((pid) => !known.has(pid));
    const parentRows = await Promise.all(parents.map((pid) => readProc(pid, this.fsp)));
    for (const r of [...rows, ...parentRows]) if (r) table.set(r.pid, { ppid: r.ppid, command: r.command, startKey: r.startKey });
    return table;
  }

  recentlyMissed(pid, now) {
    return now - (this.missed.get(pid) ?? -Infinity) < BURST_MS;
  }

  /** Cached rows of the pids to answer for, after asking the system for the ones it does not know. */
  async lookup(wanted, fresh) {
    const now = this.clock();
    for (const pid of [...this.rows.keys()]) if (!this.isAlive(pid)) this.forget(pid);
    for (const [pid, at] of [...this.missed]) if (now - at >= BURST_MS) this.missed.delete(pid);
    const stale = (pid) => now - (this.confirmedAt.get(pid) ?? -Infinity) > ROW_MAX_AGE_MS;
    const ask = (pid) => fresh || ((!this.rows.has(pid) || stale(pid)) && !this.recentlyMissed(pid, now) && this.isAlive(pid));
    const source = {};
    const unknown = wanted.filter(ask);
    if (unknown.length) await this.fetch(unknown, now, source);
    if (fresh) return new Map(wanted.filter((pid) => this.rows.has(pid)).map((pid) => [pid, this.rows.get(pid)]));
    const parents = [...new Set(wanted.filter((pid) => this.rows.has(pid)).map((pid) => this.rows.get(pid).ppid))].filter((pid) => pid > 0 && ask(pid));
    if (parents.length) await this.fetch(parents, now, source);
    this.forgetUnrelated(wanted);
    return this.pick(this.rows, wanted);
  }

  /** Drop cached rows that are neither in `wanted` nor the parent of a wanted pid. */
  forgetUnrelated(wanted) {
    const keep = new Set(wanted);
    for (const pid of wanted) if (this.rows.has(pid)) keep.add(this.rows.get(pid).ppid);
    for (const pid of [...this.rows.keys()]) if (!keep.has(pid)) this.forget(pid);
  }

  forget(pid) {
    this.rows.delete(pid);
    this.confirmedAt.delete(pid);
  }

  /** Ask the system about `pids`; what it returns is cached, the rest is remembered as missed (or dropped when fresh). */
  async fetch(pids, now, source) {
    const found = new Map();
    if (this.platform === 'win32') {
      for (let i = 0; i < pids.length; i += CIM_PIDS_PER_QUERY) {
        const query = cimQueryFor(pids.slice(i, i + CIM_PIDS_PER_QUERY));
        const text = await this.runner(windowsTool('WindowsPowerShell\\v1.0\\powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', query], { timeoutMs: POWERSHELL_TIMEOUT_MS, maxBuffer: TABLE_MAX_BUFFER });
        for (const r of parseCimJson(text)) found.set(r.pid, r);
      }
    } else {
      if (!source.table) source.table = new Map(parsePsOutput(await this.runner(PS_PATH, ['-A', '-o', 'pid=,ppid=,lstart=,command='], { maxBuffer: TABLE_MAX_BUFFER, env: { ...process.env, ...PS_ENV } })).map((r) => [r.pid, r]));
      for (const pid of pids) if (source.table.has(pid)) found.set(pid, source.table.get(pid));
    }
    for (const pid of pids) {
      const r = found.get(pid);
      if (r) {
        this.rows.set(pid, { ppid: r.ppid, command: r.command, startKey: r.startKey });
        this.confirmedAt.set(pid, now);
        this.missed.delete(pid);
      } else {
        this.forget(pid);
        this.missed.set(pid, now);
      }
    }
  }
}

const defaultTable = new ProcessTable();

/** A pid that may be signalled: a safe integer of at least 2 that is neither this process nor its parent (-1 and 0 address groups). */
function isKillablePid(pid) {
  return Number.isSafeInteger(pid) && pid >= 2 && pid !== process.pid && pid !== process.ppid;
}

/** True when `pid` runs now and started at `startKey`; false when it is gone, was reused, or `startKey` is unknown. */
async function sameProcess(pid, startKey, { table = defaultTable } = {}) {
  if (!isKillablePid(pid) || typeof startKey !== 'string' || !startKey) return false;
  const row = (await table.snapshot([pid], { fresh: true })).get(pid);
  return Boolean(row) && row.startKey === startKey;
}

/** SIGKILL `pid` after proving it is still the process that started at `startKey`; throws otherwise, and for pids that are not killable. */
async function killProcess(pid, startKey, { table = defaultTable, kill = process.kill.bind(process) } = {}) {
  if (!isKillablePid(pid)) throw new Error(`Refusing to signal pid ${pid}`);
  if (!await sameProcess(pid, startKey, { table })) throw new Error(`Process ${pid} is gone or was reused; not killed`);
  kill(pid, 'SIGKILL');
}

/** Bytes `[start, end)` of an open file as text, clamped to its size; '' for an empty range. */
async function readFromHandle(handle, start, end) {
  const { size } = await handle.stat();
  const from = Math.max(0, Math.floor(start));
  const length = Math.min(end, size) - from;
  if (!(length > 0)) return '';
  const buf = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buf, 0, length, from);
  return buf.subarray(0, bytesRead).toString('utf8');
}

/** Bytes `[start, end)` of a regular file as text, clamped to the file size; '' for an empty range; a FIFO, device or link is refused (ENOTREG). */
async function readRange(file, start, end) {
  const handle = await openRegular(file);
  try {
    return await readFromHandle(handle, start, end);
  } finally {
    await handle.close();
  }
}

/** The first `bytes` of a file as text. */
function readHead(file, bytes = HEAD_BYTES) {
  return readRange(file, 0, bytes);
}

/** The last `bytes` of a regular file as text (the first line may be cut). */
async function readTail(file, bytes) {
  const handle = await openRegular(file);
  try {
    const { size } = await handle.stat();
    return await readFromHandle(handle, size - bytes, size);
  } finally {
    await handle.close();
  }
}

module.exports = {
  EXEC_TIMEOUT_MS, HEAD_BYTES, configDir, resolveProgram, resolveProgramAsync, existsWithin, EXISTS_TIMEOUT_MS, resolveOnPath, resolveOnPathAsync, forgetPathAnswers, isDirectoryWithin, spawnPlan, shimEntry, windowsTool, run, isMissingProgram, isMissingFolder, isDirectory, isDirectorySync, ProcessTable, parseProcStat, parsePsOutput,
  parseCimJson, cimQueryFor, isExtensionHost: model.isExtensionHost, alive, waitForExit, sameProcess, killProcess, readHead, readTail, readRange,
};
