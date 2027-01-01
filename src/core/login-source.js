'use strict';
// What on disk decides the login a session starts with (no `vscode` import): the time of `.credentials.json` (never its content: the file is only
// `stat`ed) and the NAMES of the credential variables in the `env` block of the settings files (a value is parsed with the file and dropped at once:
// never kept, compared, logged or stored). https://code.claude.com/docs/en/authentication#authentication-precedence (read 2027-01-01).
const fs = require('fs');
const path = require('path');
const { boundedText } = require('./claude-settings');
const { LOGIN_VARIABLES } = require('./login-env');

const CREDENTIALS_FILE = '.credentials.json';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The text of the user's own settings file. A link (dotfiles) is followed; one that leads nowhere is a missing file. */
const settingsText = async (file) => boundedText(await fs.promises.realpath(file));

/** The parsed settings file, or undefined when it is missing, too big, not a regular file or not JSON. */
async function readJson(file) {
  try {
    return JSON.parse(await settingsText(file));
  } catch {
    return undefined;
  }
}

/** As readJson, for a caller that must not take a file it cannot read for one that sets nothing: only a missing file is undefined, else it rejects. */
async function readStrict(file) {
  try {
    return JSON.parse(await settingsText(file));
  } catch (err) {
    if (err && err.code === 'ENOENT') return undefined;
    throw err;
  }
}

/** The names of the login variables the settings files set, sorted; an unreadable or missing file sets none. O(files). */
async function settingsCredentialNames(files, { strict = false, read = strict ? readStrict : readJson } = {}) {
  const found = new Set();
  for (const parsed of await Promise.all(files.map((file) => read(file)))) {
    const env = parsed && parsed.env;
    if (isObject(env)) for (const name of LOGIN_VARIABLES) if (Object.prototype.hasOwnProperty.call(env, name)) found.add(name);
  }
  return [...found].sort();
}

/** The change time of the stored login, 0 when there is no file (macOS keeps it in the Keychain). */
async function credentialsTime(configDir, { stat = fs.promises.stat } = {}) {
  try {
    return Math.round((await stat(path.join(configDir, CREDENTIALS_FILE))).mtimeMs);
  } catch {
    return 0;
  }
}

/** A stamp of the login on disk for the user's own settings: equal while the stored login and the login variables are the same ones. */
async function loginStamp(configDir, options = {}) {
  const [time, names] = await Promise.all([
    credentialsTime(configDir, options),
    settingsCredentialNames([path.join(configDir, 'settings.json')], options),
  ]);
  return `${time}|${names.join(',')}`;
}

module.exports = { CREDENTIALS_FILE, LOGIN_VARIABLES, settingsCredentialNames, credentialsTime, loginStamp };
