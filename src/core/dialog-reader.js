'use strict';
// The dialog signature of a session, read at this moment (no `vscode` import; condition B5): a read-only attach at the size the session's
// terminal has now (so it changes nothing), matched against dialog-signatures.js. Undefined, and therefore no key, on an unknown CLI version,
// where the screen cannot be read (Windows, no `script` program, no size) and for any screen that does not show the call's own dialog.
const { sessionScreen, READABLE } = require('./session-screen');
const { matchDialog, SIGNED_VERSIONS } = require('./dialog-signatures');

/**
 * `row(sessionId)` resolves `{ jobId, cwd, row: { pid } }` of the live background job; `claudePath()` the program; `cliVersion()` its
 * version; `Terminal` the emulator of @xterm/headless. The other parameters are test seams.
 */
function dialogReader({ cliVersion, versions = SIGNED_VERSIONS, platform = process.platform, ...screen }) {
  const supported = () => READABLE.includes(platform) && versions.includes(cliVersion());
  const lookAt = sessionScreen({ ...screen, platform });
  return {
    supported,
    /** The matched signature of `call` in `sessionId`, or undefined. */
    async read(sessionId, call) {
      if (!call || !supported()) return undefined;
      return lookAt(sessionId, (live) => {
        const options = { cwd: live.row.cwd || live.cwd };
        return (rows, cols) => matchDialog(rows, cols, call, options);
      });
    },
  };
}

module.exports = { dialogReader };
