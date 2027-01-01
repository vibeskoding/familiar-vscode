'use strict';
// A login variable that was taken out of the user settings stays out of a session whose own settings set it to an empty value: the CLI takes empty for
// not set, reads the file at each start of the session's process, and it wins over what the CLI's background service still holds
// (docs/chat-panel/spikes/login-change.md, measured on CLI 2.1.348 and 2.1.357). It also wins over every settings file below it and over the
// environment, so a name the user holds elsewhere must not be emptied. Only names leave this file: a value is looked at for being a text that is not
// empty and is never kept, written or logged (no `vscode` import).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { LOGIN_VARIABLES, SECRET_VARIABLES } = require('./login-env');
const { boundedText } = require('./claude-settings');
const { localRoot } = require('./settings-places');
const { realpathNoShare } = require('./safe-path');
const { TRUSTED, WINDOW_UNTRUSTED } = require('./panel-trust');
const compactWindow = require('./compact-window');
const { writeAtomic } = require('./approval-plugin');

/** What is sent to `ANTHROPIC_BASE_URL` in place of the login stored on this computer; the secret of another provider is not, without its flag. */
const TOKENS_FOR_BASE_URL = Object.freeze(['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']);
/** Names a folder: an empty value would not mean unset. */
const NEVER_EMPTIED = Object.freeze(['ANTHROPIC_CONFIG_DIR']);

/** The `removed` names that may be emptied: not one the environment Familiar passes on (`env`) carries, which is the user's own choice. O(names). */
function emptyableNames(removed, env) {
  return removed.filter((name) => !NEVER_EMPTIED.includes(name) && env[name] === undefined).sort();
}

/** The `env` block that takes `names` away, or undefined when there is nothing to take. */
function emptyEnv(names) {
  return names.length ? Object.fromEntries(names.map((name) => [name, ''])) : undefined;
}

/** True when the settings `doc` gives `name` a text that is not empty. `null` or `""` holds nothing, and must not bring a removed login back. */
function holds(doc, name) {
  const env = doc && doc.env;
  return Boolean(env) && typeof env[name] === 'string' && env[name] !== '';
}

/** True when `doc` names `name` and gives it nothing: in a file that wins over another it takes the name of that one away. */
function empties(doc, name) {
  return Boolean(doc && doc.env && name in Object(doc.env)) && !holds(doc, name);
}

/** The settings of `file`. One that cannot be read holds nothing it is not known to hold; one behind a network share is not gone to. */
async function settingsOf(file, trusted) {
  try {
    const real = await realpathNoShare(file, trusted);
    return real ? JSON.parse(await boundedText(real)) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The names `.claude/settings.json` and `settings.local.json` of `cwd` hold (also the local file of the repository's root, where the CLI reads it), by
 * `trust`, a verdict of panel-trust.js on the folder. None in Restricted Mode. A folder no trust decision covers counts only with a secret of its own:
 * beside it an emptied token would leave the folder's address with the login stored on this computer, and so would an address that comes without a token
 * that is sent there. O(files).
 */
async function projectNames(cwd, trust, home) {
  if (!cwd || trust === WINDOW_UNTRUSTED) return [];
  const root = await localRoot(cwd, { home }).catch(() => cwd);
  const files = new Set([path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.local.json')]);
  const docs = await Promise.all([...files].map((file) => settingsOf(file, [cwd, home])));
  // The local files win over the first one.
  const names = LOGIN_VARIABLES.filter((name) => docs.some((doc) => holds(doc, name)) && !docs.slice(1).some((doc) => empties(doc, name)));
  const holdsOneOf = (secrets) => names.some((name) => secrets.includes(name));
  if (trust === TRUSTED || holdsOneOf(TOKENS_FOR_BASE_URL)) return names;
  return holdsOneOf(SECRET_VARIABLES) ? names.filter((name) => name !== 'ANTHROPIC_BASE_URL') : [];
}

/** The login names that settings a session in `cwd` reads besides the user's own hold: the managed ones and the folder's (`projectNames`). O(files). */
async function folderNames(cwd, { trust = WINDOW_UNTRUSTED, managedDir = compactWindow.MANAGED_DIRS[process.platform], home = os.homedir() } = {}) {
  const managed = compactWindow.managedDocs(managedDir).then((docs) => LOGIN_VARIABLES.filter((name) => docs.some((doc) => holds(doc, name))), () => []);
  return (await Promise.all([managed, projectNames(cwd, trust, home)])).flat();
}

/** The file that `--settings` names in `flags` (a job's launch flags or an argument list), or undefined. */
function settingsFlag(flags) {
  if (!Array.isArray(flags)) return undefined;
  const at = flags.findIndex((flag) => flag === '--settings' || (typeof flag === 'string' && flag.startsWith('--settings=')));
  if (at < 0) return undefined;
  const given = flags[at] === '--settings' ? flags[at + 1] : flags[at].slice('--settings='.length);
  return typeof given === 'string' && given ? given : undefined;
}

/** The settings of `file`, or undefined when there is no such file. Rejects for one that cannot be read. */
async function readSettings(file) {
  try {
    return JSON.parse(await fs.promises.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  }
}

/**
 * Give the settings file Familiar wrote at `file` the block `envFor(held)`, `held` being its block now; undefined takes it out. A missing file is
 * made only with `create` and a block to put in it. Written only when it differs. Resolves false when there is no file, rejects when it cannot be
 * read or written.
 */
async function writeEnv(file, envFor, { create = false } = {}) {
  const settings = await readSettings(file);
  if (!settings && !(create && envFor(undefined))) return false;
  const next = JSON.stringify({ ...settings, env: envFor(settings && settings.env) }, null, 1);
  if (settings && next === JSON.stringify(settings, null, 1)) return true;
  if (!settings) await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  // Swapped in whole: a session may be starting and reading it.
  await writeAtomic(file, `${next}\n`);
  return true;
}

module.exports = { NEVER_EMPTIED, emptyableNames, emptyEnv, folderNames, settingsFlag, writeEnv };
