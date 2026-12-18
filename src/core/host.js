'use strict';
// Process and CLI helpers of Familiar (no `vscode` import).
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const model = require('./model');

const EXEC_TIMEOUT_MS = 30000;
const MAX_BUFFER_BYTES = 32 * 1024 * 1024;
const EXIT_POLL_MS = 250;
const HEAD_BYTES = 65536;

/** Claude Code's config folder (`CLAUDE_CONFIG_DIR` aware). */
function configDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

/** A program from a setting, else `~/.local/bin/<name>` when it exists, else `<name>` on PATH. */
function resolveProgram(configured, name) {
  if (configured && configured.trim()) return configured.trim();
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const local = path.join(os.homedir(), '.local', 'bin', exe);
  return fs.existsSync(local) ? local : name;
}

/** Run a program without a shell; resolves stdout, rejects with stderr. */
function run(file, args, cwd) {
  return new Promise((resolve, reject) => {
    cp.execFile(file, args, { cwd, timeout: EXEC_TIMEOUT_MS, maxBuffer: MAX_BUFFER_BYTES, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new Error(String(stderr || stdout || err.message).trim()));
        else resolve(String(stdout));
      });
  });
}

/** True while process `pid` exists. */
function alive(pid) {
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

/** Parent pid of `pid` (Linux /proc, else `ps`); undefined when unknown (e.g. Windows). */
async function parentOf(pid) {
  if (process.platform === 'linux') {
    try {
      return model.parsePpid(await fs.promises.readFile(`/proc/${pid}/stat`, 'utf8'));
    } catch {
      return undefined;
    }
  }
  if (process.platform === 'win32') return undefined;
  try {
    const ppid = Number((await run('ps', ['-o', 'ppid=', '-p', String(pid)])).trim());
    return Number.isInteger(ppid) && ppid > 0 ? ppid : undefined;
  } catch {
    return undefined;
  }
}

/** Command line of `pid` (Linux /proc, else `ps`); '' when unknown. */
async function commandOf(pid) {
  if (process.platform === 'linux') {
    try {
      return await fs.promises.readFile(`/proc/${pid}/cmdline`, 'utf8');
    } catch {
      return '';
    }
  }
  if (process.platform === 'win32') return '';
  try {
    return (await run('ps', ['-o', 'command=', '-p', String(pid)])).trim();
  } catch {
    return '';
  }
}

/** The first `bytes` of a file as text. */
async function readHead(file, bytes = HEAD_BYTES) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

/** The last `bytes` of a file as text (the first line may be cut). */
async function readTail(file, bytes) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const length = Math.min(bytes, size);
    const buf = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buf, 0, length, size - length);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

module.exports = { configDir, resolveProgram, run, alive, waitForExit, parentOf, commandOf, readHead, readTail };
