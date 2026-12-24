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
/** True when `call`'s command, on one line, is `lines` joined with nothing or with one space between them. */
function joinsTo(call, lines) {
  const command = call && call.input && typeof call.input.command === 'string' ? call.input.command.trim() : '';
  return Boolean(command) && !command.includes('\n') && (command === lines.join('') || command === lines.join(' '));
}

function dialogReader({ cliVersion, versions = SIGNED_VERSIONS, platform = process.platform, ...screen }) {
  const supported = () => READABLE.includes(platform) && versions.includes(cliVersion());
  const lookAt = sessionScreen({ ...screen, platform });
  return {
    supported,
    /**
     * `{ call, signature }` when the screen of `sessionId` shows the own dialog of exactly one of `calls`, else undefined: a frame that matches two
     * calls (the same command twice) is no answer, and the look goes on until one frame names one call or the look ends. O(calls) per frame.
     */
    async readAny(sessionId, calls) {
      if (!Array.isArray(calls) || !calls.length || !supported()) return undefined;
      return lookAt(sessionId, (live) => {
        const options = { cwd: live.row.cwd || live.cwd };
        return (rows, cols) => {
          const matched = [];
          for (const call of calls) {
            const signature = matchDialog(rows, cols, call, options);
            if (signature) matched.push({ call, signature });
          }
          if (matched.length !== 1) return undefined;
          // A one-line command the screen wrapped into rows can read like a listed command of several lines (security review KR-3): when the
          // matched lines, joined, are another listed call's command, the screen does not tell them apart.
          const [only] = matched;
          const lines = String(only.signature.request || '').split('\n');
          if (lines.length > 1 && calls.some((c) => c !== only.call && joinsTo(c, lines))) return undefined;
          return only;
        };
      });
    },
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
