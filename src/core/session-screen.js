'use strict';
// One read-only look at the screen of a live session (no `vscode` import), shared by the readers that need it (dialog-reader.js, mode-screen.js):
// attach at the size the session's terminal has now (so nothing changes), from the home folder (attaching needs no project folder, so none of its
// settings are read). Undefined where the screen cannot be read: no live row, no size, no `script` program.
const os = require('os');
const hostPlan = require('./host');
const { streamLaunch } = require('./stream-launch');
const { sessionSize } = require('./session-size');
const { lookAtScreen } = require('./screen-snapshot');

/** The platforms whose screen can be read. */
const READABLE = Object.freeze(['linux', 'darwin']);

/**
 * `(sessionId, matchFor)`: `matchFor(live)` gives the `match(rows, cols)` of lookAtScreen. `row(sessionId)` resolves `{ jobId, cwd, row: { pid } }` of the live
 * background job; `claudePath()` the program; `Terminal` the emulator of @xterm/headless. The other parameters are test seams.
 */
function sessionScreen({ row, claudePath, Terminal, platform = process.platform, env = process.env, spawnPlan = hostPlan.spawnPlan, size = sessionSize, launchOf = streamLaunch, look = lookAtScreen }) {
  return async (sessionId, matchFor) => {
    const live = await row(sessionId);
    const dimensions = live && live.row && await size(live.row.pid, { platform });
    if (!dimensions) return undefined;
    const launch = launchOf(await spawnPlan(claudePath(), ['attach', live.jobId]), dimensions, { platform, env });
    if (!launch) return undefined;
    return look({ launch, Terminal, cwd: os.homedir(), match: matchFor(live) });
  };
}

module.exports = { sessionScreen, READABLE };
