'use strict';
// How the reader of the reply being written runs `claude attach <job id>` (no `vscode` import): on its own pseudo terminal made by `script`,
// sized with `stty` to the size the session's terminal has now (session-size.js). The session takes the size of the client that attached or
// resized last (measured 2026-12-23, CLI 2.1.348), so a client of any other size would change the layout in the user's own terminal.
// It only reads. Nothing may ever reach the pty as input, and `script` turns an end of its own input into an end-of-file keystroke, so its
// input is a pipe that never ends (`sleep`): the shell watches the extension's pipe instead and ends the whole group when that closes (the
// panel stops reading, or VS Code is gone), `script` first.
const fs = require('fs');
const { POSIX_SHELL, SYSTEM_PATH } = require('./attach-plan');

const SCRIPT_BIN = '/usr/bin/script';
const ARG = 'FAMILIAR_ATTACH_ARG';

/** The command the pty runs: the program and its arguments come from the environment, never from the script text. */
// A failing `stty` ends the reader: an attach at the pty's own default size would resize the session.
const inner = (count, { cols, rows }) => `PATH=${SYSTEM_PATH} stty cols ${cols} rows ${rows} && exec ${Array.from({ length: count }, (_, i) => `"$${ARG}${i}"`).join(' ')}`;

const PTY = Object.freeze({
  linux: `${SCRIPT_BIN} -qfec "$FAMILIAR_ATTACH_INNER" /dev/null`,
  darwin: `${SCRIPT_BIN} -q /dev/null ${POSIX_SHELL} -c "$FAMILIAR_ATTACH_INNER"`,
});

const watched = (pty) => `trap : TERM; (trap "" TERM; exec /bin/sleep 86400) | { trap : TERM; ${pty}; kill -KILL 0; } & /bin/cat >/dev/null; kill -TERM 0; /bin/sleep 2; kill -KILL 0`;

/**
 * `{ file, args, env, cols, rows }` for the launch plan `{ file, args }` of the attach at `size` `{ cols, rows }` (integers), or undefined
 * where the reply cannot be read: Windows (no `stty`, and a pipe attach without a terminal would resize the session to 120 x 30), no
 * `script` program, or no size. The process must be spawned as the leader of its own group; closing its standard input ends it.
 */
function streamLaunch(launch, size, { platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  if (!Object.prototype.hasOwnProperty.call(PTY, platform) || !exists(SCRIPT_BIN) || !size || !Number.isInteger(size.cols) || !Number.isInteger(size.rows)) return undefined;
  const words = [launch.file, ...launch.args];
  const childEnv = { ...env, SHELL: POSIX_SHELL, TERM: 'xterm-256color', COLORTERM: 'truecolor', FAMILIAR_ATTACH_INNER: inner(words.length, size) };
  words.forEach((word, i) => { childEnv[`${ARG}${i}`] = word; });
  return { file: POSIX_SHELL, args: ['-c', watched(PTY[platform])], env: childEnv, cols: size.cols, rows: size.rows };
}

module.exports = { streamLaunch, SCRIPT_BIN };
