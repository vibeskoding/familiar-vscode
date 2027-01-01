'use strict';
// What on disk decides the login a session starts with (no `vscode` import): the time of `.credentials.json` (never its content: the file is only
// `stat`ed) and the NAMES of the credential variables in the `env` block of the settings files (a value is parsed with the file and dropped at once:
// never kept, compared, logged or stored). https://code.claude.com/docs/en/authentication#authentication-precedence (read 2027-01-01).
const fs = require('fs');
const path = require('path');
const { boundedText } = require('./claude-settings');

const CREDENTIALS_FILE = '.credentials.json';
/** The variables of a settings `env` block (or of an environment) that choose the credential or the address requests go to. */
const CREDENTIAL_VARIABLES = Object.freeze([
  'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The parsed settings file, or undefined when it is missing, too big, not a regular file or not JSON. */
async function readJson(file) {
  try {
    return JSON.parse(await boundedText(file));
  } catch {
    return undefined;
  }
}

/** The names of the credential variables the settings files set, sorted; an unreadable or missing file sets none. O(files). */
async function settingsCredentialNames(files, { read = readJson } = {}) {
  const found = new Set();
  for (const parsed of await Promise.all(files.map((file) => read(file)))) {
    const env = parsed && parsed.env;
    if (isObject(env)) for (const name of CREDENTIAL_VARIABLES) if (Object.prototype.hasOwnProperty.call(env, name)) found.add(name);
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

/** A stamp of the login on disk for the user's own settings: equal while the stored login and the chosen variables are the same ones. */
async function loginStamp(configDir, options = {}) {
  const [time, names] = await Promise.all([
    credentialsTime(configDir, options),
    settingsCredentialNames([path.join(configDir, 'settings.json')], options),
  ]);
  return `${time}|${names.join(',')}`;
}

module.exports = { CREDENTIALS_FILE, CREDENTIAL_VARIABLES, settingsCredentialNames, credentialsTime, loginStamp };
