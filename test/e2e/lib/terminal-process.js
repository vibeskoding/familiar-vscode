'use strict';
// An idle process on a terminal of its own, as the CLI's session process is: Familiar reads that terminal's size before it attaches, and
// attaches to no job whose size it cannot read. Shared by the launcher (the fixture's running jobs) and the tests (added jobs).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

/** How long `script` may take to start the process. */
const START_MS = 5000;
let started = 0;

/**
 * `{ pid, kill(), child }` of an idle process on a 160x45 pty; its pid file goes to `folder`. POSIX only.
 */
function spawnTerminalProcess(folder) {
  const pidFile = path.join(folder, `terminal-${process.pid}-${started += 1}.pid`);
  const inner = `PATH=/usr/bin:/bin stty cols 160 rows 45; echo $$ > '${pidFile}'; exec /bin/sleep 3600`;
  const script = process.platform === 'darwin' ? '/usr/bin/script -q /dev/null /bin/sh -c "$INNER"' : 'SHELL=/bin/sh /usr/bin/script -qfec "$INNER" /dev/null';
  // `script` reads a pipe that stays open; its own group, so `kill` ends all of it.
  const child = spawn('/bin/sh', ['-c', `/bin/sleep 3600 | ${script}`], { env: { ...process.env, INNER: inner }, stdio: 'ignore', detached: true });
  const kill = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ } };
  const end = Date.now() + START_MS;
  while (Date.now() < end) {
    const pid = fs.existsSync(pidFile) && Number(fs.readFileSync(pidFile, 'utf8').trim());
    if (pid) return { pid, kill, child };
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  kill();
  throw new Error('the terminal process did not start');
}

module.exports = { spawnTerminalProcess };
