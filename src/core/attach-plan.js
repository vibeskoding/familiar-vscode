'use strict';
// How the hidden terminal of the chat panel runs `claude attach <job id>` (no `vscode` import).
// A background session has ONE terminal size: it takes the size of the client that attached or resized last (measured 2026-12-23, CLI
// 2.1.348; typing and detaching do not set it). The owner's rule is that Familiar never changes what another client sees, so on POSIX
// the attach gets exactly the size the session has now (session-size.js), and keeps it: the program runs on a pty of its own, made by
// `script` and fed through a pipe, so a resize of the editor's terminal (it grows when it is first shown) never reaches it. Without a size
// there is no attach at all: any other size would redraw the user's own terminal. Windows has no `stty` and no way to read or set a
// size from the extension API, so there the plain attach stays and the limit is documented.
const fs = require('fs');

const POSIX_SHELL = '/bin/sh';
/** The folders `stty` is looked up in: system folders only, so a planted `stty` earlier in the user's PATH (a relative or workspace entry) never runs. */
const SYSTEM_PATH = '/usr/bin:/bin';
const SCRIPT_BIN = '/usr/bin/script';
const INNER = 'FAMILIAR_ATTACH_INNER';
const ARG = 'FAMILIAR_ATTACH_ARG';

/** `script` running the command in `$FAMILIAR_ATTACH_INNER` on a new pty. */
const PTY = Object.freeze({
  linux: `SHELL=${POSIX_SHELL} ${SCRIPT_BIN} -qfec "$${INNER}" /dev/null`,
  darwin: `${SCRIPT_BIN} -q /dev/null ${POSIX_SHELL} -c "$${INNER}"`,
});

/**
 * The editor's pty is raw, so every byte goes on as written; `cat` carries it to `script`, whose input is then not a terminal and so has no
 * size to copy. The end of `script` ends the whole group, `cat` included, and with it the terminal. A constant: nothing is interpolated.
 */
const outer = (pty) => `PATH=${SYSTEM_PATH} stty raw -echo && /bin/cat | { ${pty}; kill -TERM 0; }`;

/** The command of the new pty. The program and its arguments come from the environment; a failing `stty` ends it (never attach at another size). */
const inner = (count, { cols, rows }) => `PATH=${SYSTEM_PATH} stty cols ${cols} rows ${rows} && exec ${Array.from({ length: count }, (_, i) => `"$${ARG}${i}"`).join(' ')}`;

/** The environment of the new pty's command: `words` (the program and its arguments) at `size`. The panel's screen reader uses it too. */
function sizedEnv(words, size) {
  const env = { [INNER]: inner(words.length, size) };
  words.forEach((word, i) => { env[`${ARG}${i}`] = word; });
  return env;
}

const isSize = (size) => Boolean(size) && [size.cols, size.rows].every((n) => Number.isInteger(n) && n > 0);

/**
 * `{ file, args, env? }` for a launch plan `{ file, args }` of the attach (from `host.spawnPlan`) at `size` `{ cols, rows }`, or undefined
 * when the attach must not be opened (no size, no `script` program, an unknown POSIX platform). Windows: the plan, unchanged.
 */
function attachLaunch(launch, size, { platform = process.platform, exists = fs.existsSync } = {}) {
  if (platform === 'win32') return { file: launch.file, args: launch.args };
  if (!Object.prototype.hasOwnProperty.call(PTY, platform) || !exists(SCRIPT_BIN) || !isSize(size)) return undefined;
  return { file: POSIX_SHELL, args: ['-c', outer(PTY[platform])], env: sizedEnv([launch.file, ...launch.args], size) };
}

module.exports = { attachLaunch, sizedEnv, PTY, POSIX_SHELL, SYSTEM_PATH, SCRIPT_BIN };
