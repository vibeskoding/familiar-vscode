'use strict';
// The changes the command views make to a settings object (no `vscode` import, no file access): pure functions over a parsed settings file
// that return the changed copy, `undefined` when nothing would change, or `{ reason }` when the file's shape does not allow the change (a key
// that should hold a list holds something else). The input is never changed. Complexity: O(size of the object) for the copy, O(list) per edit.

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const SHAPE = Object.freeze({ reason: 'shape' });

/** The value at `keys` of `json`, or undefined. */
function getIn(json, keys) {
  let at = json;
  for (const key of keys) {
    if (!isObject(at) || !Object.prototype.hasOwnProperty.call(at, key)) return undefined;
    at = at[key];
  }
  return at;
}

/**
 * A copy of `json` where `edit(parent)` changed the object at `keys` (made when missing). `edit` returns false to leave everything alone.
 * Each object on the way is copied; what is beside it is shared, never changed.
 */
function editAt(json, keys, edit) {
  const out = { ...json };
  let at = out;
  for (const key of keys) {
    const next = at[key];
    if (next !== undefined && !isObject(next)) return SHAPE;
    at[key] = { ...(next || {}) };
    at = at[key];
  }
  const result = edit(at);
  return result === false ? undefined : result && result.reason ? result : out;
}

/** `json` with `value` set at `keys` (the last key names the value), or undefined when it already holds it. */
function setIn(json, keys, value) {
  if (getIn(json, keys) === value) return undefined;
  return editAt(json, keys.slice(0, -1), (parent) => { parent[keys[keys.length - 1]] = value; });
}

/** `json` without the value at `keys`, or undefined when there is none. An object left empty on the way stays (the CLI does not mind). */
function unsetIn(json, keys) {
  if (getIn(json, keys) === undefined) return undefined;
  return editAt(json, keys.slice(0, -1), (parent) => { delete parent[keys[keys.length - 1]]; });
}

/** `json` with `value` added to the list at `keys` (made when missing), or undefined when the list already has it. */
function addToList(json, keys, value) {
  const list = getIn(json, keys);
  if (list !== undefined && !Array.isArray(list)) return SHAPE;
  if (list && list.includes(value)) return undefined;
  return editAt(json, keys.slice(0, -1), (parent) => { parent[keys[keys.length - 1]] = [...(list || []), value]; });
}

/** `json` with every `value` taken out of the list at `keys`, or undefined when the list does not have it. */
function removeFromList(json, keys, value) {
  const list = getIn(json, keys);
  if (!Array.isArray(list) || !list.includes(value)) return undefined;
  return editAt(json, keys.slice(0, -1), (parent) => { parent[keys[keys.length - 1]] = list.filter((v) => v !== value); });
}

/**
 * `json` without the entry at `index` of the list at `keys`, when `still(entry)` says it is the one that was shown (a file changed meanwhile is not
 * edited at the wrong place); undefined otherwise.
 */
function removeAt(json, keys, index, still) {
  const list = getIn(json, keys);
  if (!Array.isArray(list) || index < 0 || index >= list.length || !still(list[index])) return undefined;
  return editAt(json, keys.slice(0, -1), (parent) => { parent[keys[keys.length - 1]] = list.filter((_, i) => i !== index); });
}

/** `json` with a command hook for `event` and `matcher` added as a group of its own (hooks.md, "Configuration"). */
function addHook(json, event, matcher, command) {
  const groups = getIn(json, ['hooks', event]);
  if (groups !== undefined && !Array.isArray(groups)) return SHAPE;
  const group = { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command }] };
  return editAt(json, ['hooks'], (hooks) => { hooks[event] = [...(groups || []), group]; });
}

/**
 * `json` without hook `hook` of group `group` of `event`, when `still(handler)` says it is the one that was shown (a file changed meanwhile is not
 * edited at the wrong place); a group left with no hook goes, and an event left with no group goes. Undefined when it is not there any more.
 */
function removeHook(json, event, group, hook, still) {
  const groups = getIn(json, ['hooks', event]);
  const handlers = Array.isArray(groups) && isObject(groups[group]) && Array.isArray(groups[group].hooks) ? groups[group].hooks : undefined;
  if (!handlers || hook < 0 || hook >= handlers.length || !still(handlers[hook], groups[group])) return undefined;
  const left = handlers.filter((_, i) => i !== hook);
  const nextGroups = left.length ? groups.map((g, i) => (i === group ? { ...g, hooks: left } : g)) : groups.filter((_, i) => i !== group);
  return editAt(json, ['hooks'], (hooks) => {
    if (nextGroups.length) hooks[event] = nextGroups;
    else delete hooks[event];
  });
}

module.exports = { getIn, setIn, unsetIn, addToList, removeFromList, removeAt, addHook, removeHook, isObject };
