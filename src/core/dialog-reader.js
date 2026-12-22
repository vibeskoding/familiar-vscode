'use strict';
// The dialog signature of a session, read at this moment (no `vscode` import; condition B5): a read-only attach at the size the session's
// terminal has now (so it changes nothing), matched against dialog-signatures.js. Undefined, and therefore no key, on an unknown CLI version,
// where the screen cannot be read (Windows, no `script` program, no size) and for any screen that does not show the call's own dialog.
const os = require('os');
const hostPlan = require('./host');
const { streamLaunch } = require('./stream-launch');
const { sessionSize } = require('./session-size');
const { lookAtScreen } = require('./screen-snapshot');
const { matchDialog, SIGNED_VERSIONS } = require('./dialog-signatures');

const READABLE = Object.freeze(['linux', 'darwin']);

/**
 * `row(sessionId)` resolves `{ jobId, cwd, row: { pid } }` of the live background job; `claudePath()` the program; `cliVersion()` its
 * version; `Terminal` the emulator of @xterm/headless. The other parameters are test seams.
 */
function dialogReader({ row, claudePath, cliVersion, Terminal, platform = process.platform, env = process.env, versions = SIGNED_VERSIONS, spawnPlan = hostPlan.spawnPlan, size = sessionSize, launchOf = streamLaunch, look = lookAtScreen }) {
  const supported = () => READABLE.includes(platform) && versions.includes(cliVersion());
  return {
    supported,
    /** The matched signature of `call` in `sessionId`, or undefined. */
    async read(sessionId, call) {
      if (!call || !supported()) return undefined;
      const live = await row(sessionId);
      const dimensions = live && live.row && await size(live.row.pid, { platform });
      if (!dimensions) return undefined;
      const launch = launchOf(await spawnPlan(claudePath(), ['attach', live.jobId]), dimensions, { platform, env });
      if (!launch) return undefined;
      const options = { cwd: live.row.cwd || live.cwd };
      // From the home folder: attaching needs no project folder, so none of its settings are read.
      return look({ launch, Terminal, cwd: os.homedir(), match: (rows, cols) => matchDialog(rows, cols, call, options) });
    },
  };
}

module.exports = { dialogReader };
