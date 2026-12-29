'use strict';
// The size of the terminal a background session runs in (no `vscode` import), read from the operating system: the session process's terminal
// device and `stty size` on it, which only asks (nothing is written to the device). Undefined where it cannot be told.
const fs = require('fs');
const cp = require('child_process');
const { SYSTEM_PATH } = require('./attach-plan');

const TIMEOUT_MS = 2000;
const MAX_CELLS_PER_SIDE = 2000;
const STTY_BIN = '/bin/stty';
/** The flag that names the device `stty` asks. */
const DEVICE_FLAG = Object.freeze({ linux: '-F', darwin: '-f' });

const output = (run, file, args) => new Promise((resolve) => {
  run(file, args, { timeout: TIMEOUT_MS, env: { PATH: SYSTEM_PATH } }, (error, stdout) => resolve(error ? '' : String(stdout).trim()));
});

/** The terminal device of process `pid` (`/dev/pts/3`, `/dev/ttys003`), or undefined. */
async function deviceOf(pid, platform, run, readlink) {
  if (platform === 'linux') {
    const target = await readlink(`/proc/${pid}/fd/0`).catch(() => '');
    return /^\/dev\/pts\/\d{1,9}$/.test(target) ? target : undefined;
  }
  const name = await output(run, '/bin/ps', ['-o', 'tty=', '-p', String(pid)]);
  return /^ttys\d{1,9}$/.test(name) ? `/dev/${name}` : undefined;
}

/** `{ cols, rows }` of the terminal of the process `pid`, or undefined. */
async function sessionSize(pid, { platform = process.platform, run = cp.execFile, readlink = fs.promises.readlink } = {}) {
  if (!Number.isInteger(pid) || pid <= 1 || !Object.prototype.hasOwnProperty.call(DEVICE_FLAG, platform)) return undefined;
  const device = await deviceOf(pid, platform, run, readlink);
  if (!device) return undefined;
  const match = /^(\d+) (\d+)$/.exec(await output(run, STTY_BIN, [DEVICE_FLAG[platform], device, 'size']));
  if (!match) return undefined;
  const [rows, cols] = [Number(match[1]), Number(match[2])];
  return rows > 0 && cols > 0 && rows <= MAX_CELLS_PER_SIDE && cols <= MAX_CELLS_PER_SIDE ? { cols, rows } : undefined;
}

/** A size that cannot be read is "not known", not "resized"; one that stays unknown for this many looks in a row is given up. */
const UNREAD_LOOKS = 3;

/**
 * What judges each look at the size of a session whose attach was made for `size`: true while the attach may stay. A look that read nothing
 * does not count while `busy()`. O(1).
 */
function sizeWatch(size, busy = () => false) {
  let unread = 0;
  return (now) => {
    if (now) {
      unread = 0;
      return now.cols === size.cols && now.rows === size.rows;
    }
    if (!busy()) unread += 1;
    return unread < UNREAD_LOOKS;
  };
}

module.exports = { sessionSize, sizeWatch, UNREAD_LOOKS };
