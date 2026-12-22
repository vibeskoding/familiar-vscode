'use strict';
// No browser or VS Code window outlives the process that started it. An `after` hook or a timer cannot promise that: a signal or a kill
// ends the launcher without running either, and the window stays, reparented. So each instance gets a small reaper process of its own,
// joined to the launcher by a pipe. The operating system closes that pipe however the launcher ends (SIGKILL included); the reaper then
// ends every process that carries the instance's profile folder on its command line, with their descendants, and removes the folder.
// Call `guardInstance(profile)` before the instance starts and `release()` after it: both ways end in the same cleanup.
const { spawn } = require('child_process');

const REAPER = require.resolve('./reaper');
const RELEASE_TIMEOUT_MS = 20000;

/**
 * Start the reaper for the instance whose profile is `profile` (an absolute path below a `.cache` folder).
 * `keepOnExit`: a launcher that ends itself (`process.exit`, its own watchdog) keeps the folder for its logs; a killed one does not.
 * Returns `{ release({ keep }) }`, which resolves once the instance is gone; `keep` leaves the folder.
 */
function guardInstance(profile, { keepOnExit = false } = {}) {
  // Under `node --test` the launcher is a test file's process, which survives a killed runner: the reaper watches the runner too.
  const runner = process.env.NODE_TEST_CONTEXT ? [String(process.ppid)] : [];
  // Detached: a signal to the launcher's process group (Ctrl+C, `timeout`) must not take the reaper with it.
  const reaper = spawn(process.execPath, [REAPER, profile, ...runner], { stdio: ['pipe', 'ignore', 'ignore'], detached: true });
  const exited = new Promise((resolve) => { reaper.once('exit', resolve); reaper.once('error', resolve); });
  reaper.stdin.on('error', () => undefined);
  reaper.unref();
  reaper.stdin.unref();
  const keepFolder = () => reaper.stdin.write('keep\n');
  if (keepOnExit) process.once('exit', keepFolder);

  let released;
  const release = ({ keep = false } = {}) => {
    if (released) return released;
    process.removeListener('exit', keepFolder);
    reaper.ref();
    reaper.stdin.end(keep ? 'keep\n' : '');
    let timer;
    const bound = new Promise((resolve) => { timer = setTimeout(resolve, RELEASE_TIMEOUT_MS); });
    released = Promise.race([exited, bound]).then(() => { clearTimeout(timer); reaper.unref(); });
    return released;
  };
  return { release };
}

module.exports = { guardInstance };
