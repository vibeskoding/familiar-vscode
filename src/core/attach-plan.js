'use strict';
// How the hidden terminal of the chat panel runs `claude attach <job id>` (no `vscode` import).
// A shared session lays out at the smallest size among all attached clients (spike attach-size, 2026-12-22): the hidden terminal is an
// 80x30 pty, so while it is attached every other client of the session is laid out at 80 columns. On POSIX the attach therefore starts
// through `sh`, which first widens its pty with `stty`, so the panel is never the smallest client. Measured safe: a 500x60 pty beside a
// 160x45 client left that client at 160 (spikes/attach-size.md, evidence 4). Windows has no `stty` and no way to size a terminal
// from the extension API (`TerminalOptions` has no size), so there the plain attach stays and the width limit is documented.
const ATTACH_COLS = 500;
const ATTACH_ROWS = 60;
const POSIX_SHELL = '/bin/sh';
/** The folders `stty` is looked up in: system folders only, so a planted `stty` earlier in the user's PATH (a relative or workspace entry) never runs. */
const SYSTEM_PATH = '/usr/bin:/bin';

/**
 * `{ file, args }` for a launch plan `{ file, args }` of the attach (from `host.spawnPlan`). POSIX: `sh -c 'stty cols C rows R; exec "$@"'
 * sh <file> <args...>`: the program and its arguments (the job id included) travel as positional parameters, never inside the script
 * text, so nothing in them is interpreted by the shell. The script text is a constant. A failing `stty` is not an error: the attach
 * still starts, at the pty's own size.
 */
function attachLaunch(launch, { platform = process.platform } = {}) {
  if (platform === 'win32') return { file: launch.file, args: launch.args };
  // The PATH assignment is a prefix of `stty` alone: it is gone when `exec` starts the program, which keeps the user's own environment and PATH.
  const script = `PATH=${SYSTEM_PATH} stty cols ${ATTACH_COLS} rows ${ATTACH_ROWS} 2>/dev/null; exec "$@"`;
  return { file: POSIX_SHELL, args: ['-c', script, 'sh', launch.file, ...launch.args] };
}

module.exports = { attachLaunch, ATTACH_COLS, ATTACH_ROWS, POSIX_SHELL, SYSTEM_PATH };
