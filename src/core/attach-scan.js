'use strict';
// Whether a terminal on this machine is attached to a job: a process that runs `… attach <job id>` (no `vscode` import). The listing of sessions does not
// say it, and a job that is started again ends such a terminal's view. Read on Linux and macOS; elsewhere it is not known, and the caller leaves the job.
const fs = require('fs');
const host = require('./host');

const attaches = (words, jobId) => words.some((word, at) => word === 'attach' && words[at + 1] === jobId);

/** True or false, or undefined when the processes cannot be read. Time: one pass over the processes of the machine. */
async function hasAttach(jobId, { platform = process.platform, fsp = fs.promises, run = host.run } = {}) {
  try {
    if (platform === 'linux') {
      const pids = (await fsp.readdir('/proc')).filter((name) => /^\d+$/.test(name));
      // A process that ends meanwhile, or is another user's, cannot be an attach of this user's job that matters here.
      const lines = await Promise.all(pids.map((pid) => fsp.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')));
      return lines.some((line) => attaches(line.split('\0'), jobId));
    }
    if (platform === 'darwin') {
      const out = await run('/bin/ps', ['-A', '-o', 'command='], { timeoutMs: 5000 });
      return out.split('\n').some((line) => attaches(line.split(/\s+/), jobId));
    }
  } catch {
    return undefined;
  }
  return undefined;
}

module.exports = { hasAttach };
