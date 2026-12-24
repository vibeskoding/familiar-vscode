'use strict';
// The CLI's own "don't ask again" proposal of a permission request (no `vscode` import): the `permission_suggestions` of the hook input
// (https://code.claude.com/docs/en/hooks#permission-update-entries). Familiar offers it only as it came, never a rule of its own and never
// part of one: the whole list is either returned unchanged as `updatedPermissions`, or not offered at all. The list is untrusted input, so
// every entry is checked against a closed shape (an unknown type, field or value refuses the list) and the list is bounded. Only entries
// that add an allow rule or a folder are offered, and only a list with an allow rule in it: a mode change (`setMode`) is not something to
// "remember", and replacing or removing rules, or adding deny or ask rules, is not what an "always allow" says. The words name where first,
// then what, so the text of a rule can never pose as the place. Time O(size of the list).
const ids = require('./ids');
const { copy } = require('./card-copy');

/** The most rules and folders of one proposal, and the most characters of it as JSON (well within the decision file the hook prints). */
const MAX_ITEMS = 50;
const MAX_JSON_CHARS = 16 * 1024;
const TOOL_NAME = /^[A-Za-z0-9_.:-]{1,200}$/;
const WHERE = Object.freeze({
  session: 'card.always.session',
  localSettings: 'card.always.local',
  projectSettings: 'card.always.project',
  userSettings: 'card.always.user',
});

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const onlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));
const isList = (value) => Array.isArray(value) && value.length > 0 && value.length <= MAX_ITEMS;

const isRule = (rule) => isObject(rule) && onlyKeys(rule, ['toolName', 'ruleContent'])
  && typeof rule.toolName === 'string' && TOOL_NAME.test(rule.toolName)
  && (rule.ruleContent === undefined || (typeof rule.ruleContent === 'string' && rule.ruleContent !== ''));

/** The checks of each entry type that is offered, and the items (rules or folders) it lists. */
const TYPES = Object.freeze({
  addRules: { keys: ['type', 'rules', 'behavior', 'destination'], items: (e) => e.rules, valid: (e) => e.behavior === 'allow' && isList(e.rules) && e.rules.every(isRule) },
  addDirectories: { keys: ['type', 'directories', 'destination'], items: (e) => e.directories, valid: (e) => isList(e.directories) && e.directories.every((d) => ids.isAbsolutePath(d)) },
});

const isEntry = (entry) => isObject(entry) && Object.prototype.hasOwnProperty.call(TYPES, entry.type)
  && Object.prototype.hasOwnProperty.call(WHERE, entry.destination) && onlyKeys(entry, TYPES[entry.type].keys) && TYPES[entry.type].valid(entry);

/** `suggestions` itself when every entry of it can be offered and shown in full, else undefined. */
function offerable(suggestions) {
  if (!isList(suggestions) || !suggestions.every(isEntry)) return undefined;
  // Folder access alone is no "always allow": an allow rule has to come with it.
  if (!suggestions.some((e) => e.type === 'addRules')) return undefined;
  const items = suggestions.reduce((n, e) => n + TYPES[e.type].items(e).length, 0);
  return items <= MAX_ITEMS && JSON.stringify(suggestions).length <= MAX_JSON_CHARS ? suggestions : undefined;
}

/** A line break inside one rule or folder is written as a mark, so it can never look like a second line of the list. */
const oneLine = (value) => value.replace(/\r\n|[\r\n\u2028\u2029]/g, '⏎');

function itemLines(entry) {
  if (entry.type === 'addDirectories') return entry.directories.map((d) => copy('card.always.folder', { path: oneLine(d) }));
  return entry.rules.map((r) => (r.ruleContent === undefined ? copy('card.always.every', { tool: r.toolName }) : `${r.toolName}(${oneLine(r.ruleContent)})`));
}

/** The words of an offerable proposal: per place one heading (where and for how long), then each rule and folder on its own line. */
function describe(suggestions) {
  const places = new Map();
  for (const entry of suggestions) places.set(entry.destination, [...(places.get(entry.destination) || []), ...itemLines(entry)]);
  return [...places].map(([destination, lines]) => [copy(WHERE[destination]), ...lines].join('\n')).join('\n');
}

module.exports = { offerable, describe, MAX_ITEMS, MAX_JSON_CHARS };
