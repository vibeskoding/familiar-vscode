'use strict';
// What the /hooks view shows and changes (no `vscode` import): each hook of each settings file with where it is, what it runs as text, and whether
// all hooks are off (hooks.md, "The /hooks menu", "Hook handler types" and "Disable or remove hooks", read 2026-12-25). What is shown is chosen by
// the hook's `type`, so a hook never shows one field while another runs; a field the type does not explain is listed by name too. Every text goes
// through the report's redaction, an invisible or bidi character is shown as a visible mark (`<U+200B>`), and a cut text says so. The text of a hook
// is shown, never run. A hook is identified for a change by a hash of its raw matcher and handler, kept on the host. O(files + hooks).
const crypto = require('crypto');
const { redactReport } = require('./redact');
const { showHidden, hasHidden } = require('./text');

/** The hook events of hooks.md's lifecycle table (read 2026-12-25), in its order; a hook is added to one of these. */
const EVENTS = Object.freeze([
  'SessionStart', 'Setup', 'UserPromptSubmit', 'UserPromptExpansion', 'PreSkillShellCommand', 'PreToolUse', 'PermissionRequest', 'PermissionDenied', 'PostToolUse',
  'PostToolUseFailure', 'PostToolBatch', 'Notification', 'MessageDisplay', 'SubagentStart', 'SubagentStop', 'TaskCreated', 'TaskCompleted', 'Stop', 'StopFailure',
  'Interrupt', 'TeammateIdle', 'InstructionsLoaded', 'ConfigChange', 'CwdChanged', 'DirectoryAdded', 'FileChanged', 'WorktreeCreate', 'WorktreeRemove', 'PreCompact',
  'PostCompact', 'PreModelSwitch', 'PostModelSwitch', 'Elicitation', 'ElicitationResult', 'SessionEnd',
]);
/** The fields that say what each documented type runs, in the order shown; `mcp_tool` and any other type show every field. A Map: a type named like an
 * object property (`constructor`, `__proto__`) is just an undocumented type. */
const RUNS = new Map([['command', ['command', 'args']], ['http', ['url']], ['prompt', ['prompt']], ['agent', ['prompt']]]);
/** Fields of every handler that do not change what runs. `shell` and `async` do, so they are shown. */
const NEUTRAL = new Set(['type', 'timeout', 'statusMessage', 'once']);
/** Fields whose values are secrets: shown by their names, the values marked hidden. */
const NAMES_ONLY = new Set(['env', 'headers']);
const SHOWN_CHARS = 4000;
const CUT_MARK = ' [cut]';
const HIDDEN_MARK = ' [hidden]';
const MAX_COMMAND = 16384;
const MAX_MATCHER = 2000;
/** The line breaks a shell or a reader may honour; each real line is masked on its own so a masked line never swallows the next. */
const LINES = /(\r\n|\r|\n|\u2028|\u2029)/;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const visible = showHidden;
/** `text` as the view shows it: each line masked on its own, hidden characters and line breaks shown as marks, cut at SHOWN_CHARS with a mark. */
function shown(text) {
  const out = String(text).split(LINES).map((part, i) => (i % 2 ? visible(part) : redactReport(visible(part)))).join('');
  return out.length > SHOWN_CHARS ? out.slice(0, SHOWN_CHARS - CUT_MARK.length) + CUT_MARK : out;
}

/** A field's value as text: a string as it is; env and headers by their names, values marked hidden; anything else as JSON. */
function valueText(name, value) {
  if (typeof value === 'string') return value;
  if (NAMES_ONLY.has(name) && isObject(value)) return Object.keys(value).join(', ') + HIDDEN_MARK;
  try {
    return JSON.stringify(value) || '';
  } catch {
    return '';
  }
}

const own = (handler, key) => Object.prototype.hasOwnProperty.call(handler, key);
/** The fields of `handler`'s documented type, or undefined for any other type. */
const runsFields = (handler) => (typeof handler.type === 'string' && RUNS.has(handler.type) ? RUNS.get(handler.type) : undefined);

/** `[{ name, value }]` of what `handler` runs: the fields of its type, then every other field that changes what runs; every field for another type. */
function fieldsOf(handler) {
  const names = runsFields(handler);
  const keys = names ? [...names.filter((key) => own(handler, key)), ...Object.keys(handler).filter((key) => !NEUTRAL.has(key) && !names.includes(key))] : Object.keys(handler);
  return keys.map((name) => ({ name: shown(name), value: shown(valueText(name, handler[name])) }));
}

/** What `handler` runs, in one line: the fields of its type, or every field labelled. */
function runsOf(handler) {
  const names = runsFields(handler);
  if (names) return shown(names.filter((key) => own(handler, key)).map((key) => valueText(key, handler[key])).filter(Boolean).join(' '));
  return shown(Object.keys(handler).filter((key) => key !== 'type').map((key) => `${key}: ${valueText(key, handler[key])}`).join('; '));
}

/** The hash that names one hook: its raw matcher and its raw handler. */
const fingerprintOf = (matcher, handler) => crypto.createHash('sha256').update(JSON.stringify([matcher === undefined ? null : matcher, handler])).digest('hex');

/**
 * Every hook as `{ scope, file, event, key, matcher, group, index, type, runs, fields, fingerprint }`: `group` and `index` are its place in the file,
 * `key` the event as the file writes it when that is exactly what is shown, `fingerprint` the hash a change checks. A handler that is not an object
 * is left out.
 */
function hooksOf(files) {
  const out = [];
  for (const { scope, file, json } of files) {
    const table = json && isObject(json.hooks) ? json.hooks : {};
    for (const [event, groups] of Object.entries(table)) {
      (Array.isArray(groups) ? groups : []).forEach((group, g) => {
        if (!isObject(group)) return;
        (Array.isArray(group.hooks) ? group.hooks : []).forEach((handler, index) => {
          if (!isObject(handler)) return;
          out.push({
            scope, file, event: shown(event), ...(shown(event) === event ? { key: event } : {}), matcher: typeof group.matcher === 'string' ? shown(group.matcher) : '',
            group: g, index, type: typeof handler.type === 'string' ? shown(handler.type) : 'other', runs: runsOf(handler), fields: fieldsOf(handler),
            fingerprint: fingerprintOf(group.matcher, handler),
          });
        });
      });
    }
  }
  return out;
}

/** `(handler, group) => boolean`: whether the entry at the hook's place is still exactly the hook that was shown. */
const still = (hook) => (handler, group) => isObject(handler) && fingerprintOf(group && group.matcher, handler) === hook.fingerprint;

/** `{ off, scope }`: whether all hooks are off by the last file that says (later over earlier), and which. Off is false by default. */
function allOff(files) {
  let found = { off: false };
  for (const { scope, json } of files) if (json && typeof json.disableAllHooks === 'boolean') found = { off: json.disableAllHooks, scope };
  return found;
}

/** A typed value, trimmed, or undefined when it is over `max` or holds a control, invisible, bidi or line-separator character. */
const typed = (text, max) => {
  const value = String(text || '').trim();
  return value.length <= max && !hasHidden(value) ? value : undefined;
};
/** A matcher (may be empty) and a command (may not). */
const cleanMatcher = (text) => typed(text, MAX_MATCHER);
const cleanCommand = (text) => typed(text, MAX_COMMAND) || undefined;

module.exports = { EVENTS, hooksOf, still, allOff, cleanMatcher, cleanCommand, visible };
