'use strict';
// Processes that stand in for a `claude` held somewhere Familiar cannot identify. A child of the extension host is what the chat panel of
// the Claude Code extension leaves behind (Familiar calls it `inPanel`: lib/session.js `startProcess`). A process whose parent is neither this
// host nor another window's host is "unknown": a `claude` typed into a shell, or a window that has no Familiar. Familiar must not open
// such a session a second time (two processes on one conversation would fork it).
const { spawn } = require('child_process');

const IDLE = 'setInterval(() => {}, 1000)';
const SPAWN_BOUND_MS = 10000;
const orphans = new Set();

/**
 * Starts an idle process that is NOT a child of this extension host: a short-lived parent starts it detached and exits, so the system
 * re-parents it. Resolves its pid; `killOrphans()` ends it.
 */
function startOrphan() {
  const launcher = `const c = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(IDLE)}], { detached: true, stdio: 'ignore', env: process.env }); c.unref(); process.stdout.write(String(c.pid));`;
  return new Promise((resolve, reject) => {
    const parent = spawn(process.execPath, ['-e', launcher], { stdio: ['ignore', 'pipe', 'ignore'], timeout: SPAWN_BOUND_MS, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    let out = '';
    parent.stdout.on('data', (chunk) => { out += chunk; });
    parent.once('error', reject);
    parent.once('close', () => {
      const pid = Number(out);
      if (!Number.isSafeInteger(pid) || pid <= 0) return reject(new Error(`the helper printed no pid: ${JSON.stringify(out)}`));
      orphans.add(pid);
      return resolve(pid);
    });
  });
}

/** Ends every process `startOrphan` made. */
function killOrphans() {
  for (const pid of orphans) {
    try {
      process.kill(pid);
    } catch {
      // Already gone.
    }
  }
  orphans.clear();
}

module.exports = { startOrphan, killOrphans, IDLE };
