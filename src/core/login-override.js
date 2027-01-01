'use strict';
// A login variable that was taken out of the user settings stays out of a session whose own settings set it to an empty value: the CLI takes empty for
// not set, reads the file at each start of the session's process, and it wins over what the CLI's background service still holds
// (docs/chat-panel/spikes/login-change.md, measured on CLI 2.1.348 and 2.1.357). It wins over the user settings too, so the name has to leave the file
// once it is back there. Names only: no value is ever written (no `vscode` import).
const fs = require('fs');

/** Names a folder: an empty value would not mean unset. */
const NEVER_EMPTIED = Object.freeze(['ANTHROPIC_CONFIG_DIR']);

/** The `env` block that takes the `removed` names away, or undefined when there is nothing to take. O(names). */
function emptyEnv(removed) {
  const names = removed.filter((name) => !NEVER_EMPTIED.includes(name)).sort();
  return names.length ? Object.fromEntries(names.map((name) => [name, ''])) : undefined;
}

/**
 * Give the settings file Familiar wrote at `file` the block `env`, or take its block out when `env` is undefined. A file that is not there, or that
 * is not JSON, is left alone; `create` makes a missing one. Written only when it differs, and swapped in whole: a session may be starting.
 */
async function writeEnv(file, env, { create = false } = {}) {
  let settings;
  try {
    settings = JSON.parse(await fs.promises.readFile(file, 'utf8'));
  } catch (err) {
    if (!create || !env || err.code !== 'ENOENT') return;
    settings = {};
  }
  const next = JSON.stringify({ ...settings, env }, null, 1);
  if (next === JSON.stringify(settings, null, 1)) return;
  const draft = `${file}.${process.pid}.tmp`;
  await fs.promises.writeFile(draft, `${next}\n`, { mode: 0o600 });
  await fs.promises.rename(draft, file);
}

module.exports = { NEVER_EMPTIED, emptyEnv, writeEnv };
