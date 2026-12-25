'use strict';
// What the /plugin view reads from and passes to `claude plugin` (no `vscode` import): the installed and available lists of `plugin list --json
// [--available]`, the marketplaces of `plugin marketplace list --json` (plugins/cli-reference.md, read 2026-12-25), and the argument arrays of
// each action. Every value from the CLI is checked before it becomes an argument: an id or name that could read as an option is refused.
// Nothing that can carry a secret leaves: a marketplace URL is shown by its host only. O(entries) per call.
const { redactReport } = require('./redact');
const { showHidden, showHiddenProse, hasHidden } = require('./text');

/** A plugin id (`name@marketplace`) or marketplace name as the CLI prints them; never starts with `-`, so it cannot be read as an option. */
const ID = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,199}(@[A-Za-z0-9][A-Za-z0-9._:+-]{0,199})?$/;
const SCOPES = Object.freeze(['user', 'project', 'local']);
/** A marketplace source the user types: a GitHub `owner/repo`, a git or https URL, or a path. One line, and never an option. */
const MAX_SOURCE = 2048;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 2000) => (typeof value === 'string' ? redactReport(showHidden(value)).slice(0, max) : '');
/** A description or summary: prose, so an emoji keeps its variation selector. */
const prose = (value, max = 2000) => (typeof value === 'string' ? redactReport(showHiddenProse(value)).slice(0, max) : '');

/** `stdout` of a `--json` listing as a value, or undefined. */
function parse(stdout) {
  try {
    return JSON.parse(String(stdout));
  } catch {
    return undefined;
  }
}

/** One installed plugin as the view shows it; undefined for an entry with no usable id. */
function installedOf(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string' || !ID.test(raw.id)) return undefined;
  return {
    id: raw.id, name: text(raw.displayName, 200) || raw.id.split('@')[0], summary: prose(raw.summary || raw.description), version: text(raw.version, 80),
    scope: typeof raw.scope === 'string' ? raw.scope : '', enabled: raw.enabled === true, builtin: raw.id.endsWith('@builtin'),
    errors: Array.isArray(raw.errors) ? raw.errors.map((e) => text(e, 500)).filter(Boolean) : [],
  };
}

/** One plugin a marketplace offers; undefined for one with no usable id. */
function availableOf(raw) {
  if (!isObject(raw) || typeof raw.pluginId !== 'string' || !ID.test(raw.pluginId)) return undefined;
  return { id: raw.pluginId, name: text(raw.name, 200), marketplace: text(raw.marketplaceName, 200), description: prose(raw.description), version: text(raw.version, 80) };
}

/** `{ installed, available }` from `plugin list --json` (an array) or `--json --available` (an object). */
function listOf(stdout) {
  const value = parse(stdout);
  const installed = Array.isArray(value) ? value : isObject(value) && Array.isArray(value.installed) ? value.installed : [];
  const available = isObject(value) && Array.isArray(value.available) ? value.available : [];
  return { installed: installed.map(installedOf).filter(Boolean), available: available.map(availableOf).filter(Boolean) };
}

/** Where a marketplace comes from, with nothing that can carry a secret: `owner/repo`, a URL's host, or the path. */
function sourceText(raw) {
  if (typeof raw.repo === 'string') return text(raw.repo, 200);
  if (typeof raw.url === 'string') {
    try {
      return new URL(raw.url).hostname;
    } catch {
      return '';
    }
  }
  return text(raw.path, 500);
}

/** `[{ name, kind, source }]` from `plugin marketplace list --json`. */
function marketplacesOf(stdout) {
  const value = parse(stdout);
  return (Array.isArray(value) ? value : []).filter((m) => isObject(m) && typeof m.name === 'string' && ID.test(m.name))
    .map((m) => ({ name: m.name, kind: text(m.source, 40), source: sourceText(m) }));
}

/** The available plugins whose name, id, marketplace or description holds every word of `query`, case-insensitive. O(plugins x words). */
function search(available, query) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return available.filter((p) => {
    const hay = `${p.id} ${p.name} ${p.marketplace} ${p.description}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** True when typed `text` holds no hidden character and nothing the marks would change (a look-alike, an odd space). */
const plainText = (text) => !hasHidden(text) && showHidden(text) === text;

/** True when `text` is not an address, or its host is plain ASCII (a homoglyph host is not taken; type its punycode form). */
function asciiHost(text) {
  const found = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^/?#:]*)/.exec(text);
  return !found || /^[\x21-\x7e]*$/.test(found[1]);
}

/**
 * A typed marketplace source, with ASCII spaces trimmed, or undefined when it is empty, longer than MAX_SOURCE, holds a control, hidden or look-alike
 * character, has an address whose host is not ASCII, or starts with `-`.
 */
function cleanSource(value) {
  const source = String(value || '').replace(/^[ \t]+|[ \t]+$/g, '');
  return source && source.length <= MAX_SOURCE && !/[\u0000-\u001f\u007f]/.test(source) && plainText(source) && asciiHost(source) && !source.startsWith('-') ? source : undefined;
}

/**
 * A source as a question shows it: an address without its user part, query and fragment, which can hold a secret (`hidden` says one was left out);
 * anything else as it is. `{ text, hidden }`.
 */
function shownSource(source) {
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(source)) return { text: source, hidden: false };
  try {
    const url = new URL(source);
    return { text: `${url.protocol}//${url.host}${url.pathname}`, hidden: Boolean(url.username || url.password || url.search || url.hash) };
  } catch {
    return { text: source, hidden: false };
  }
}

/** The argument array of a plugin action, or undefined when a value would not be safe as an argument. */
function argsOf(action, { id, scope, source } = {}) {
  const scoped = SCOPES.includes(scope) ? ['--scope', scope] : undefined;
  switch (action) {
    case 'enable':
    case 'disable':
    case 'install':
    case 'uninstall':
      return ID.test(id || '') && scoped ? ['plugin', action, id, ...scoped, '--json'] : undefined;
    case 'marketplace-add': {
      const clean = cleanSource(source);
      return clean ? ['plugin', 'marketplace', 'add', clean, '--scope', 'user', '--json'] : undefined;
    }
    case 'marketplace-remove':
      // Without --scope the CLI removes the declaration from every scope (plugins/cli-reference.md): always one scope.
      return ID.test(id || '') && scoped ? ['plugin', 'marketplace', 'remove', id, ...scoped, '--json'] : undefined;
    default:
      return undefined;
  }
}

/** The command line of `args` as the confirmation shows it. */
const commandLine = (args) => ['claude', ...args.filter((a) => a !== '--json')].join(' ');

/**
 * The scopes whose settings file declares marketplace `name` (`extraKnownMarketplaces`, settings-reference.md), as `[{ scope, file }]` in reading
 * order. `files` are the settings files (command-data.js `settingsFiles`). O(files).
 */
function declaringFiles(files, name) {
  return files.filter(({ json }) => json && isObject(json.extraKnownMarketplaces) && Object.prototype.hasOwnProperty.call(json.extraKnownMarketplaces, name))
    .map(({ scope, file }) => ({ scope, file }));
}

module.exports = { plainText, asciiHost, shownSource, declaringFiles, ID, SCOPES, listOf, marketplacesOf, search, cleanSource, argsOf, commandLine, sourceText };
