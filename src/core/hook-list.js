'use strict';
// What the /hooks view shows and changes (no `vscode` import): each hook of each settings file with where it is, what it runs as text, and whether
// all hooks are off (hooks.md, "The /hooks menu", "Hook handler types" and "Disable or remove hooks", read 2026-12-25). What is shown is chosen by
// the hook's `type`, so a hook never shows one field while another runs; a field the type does not explain is listed by name too. Every text goes
// through the report's redaction, an invisible or bidi character is shown as a visible mark (`<U+200B>`), and a cut text says so. The text of a hook
// is shown, never run. A hook is identified for a change by a hash of its raw matcher and handler, kept on the host. O(files + hooks).
const crypto = require('crypto');
const { redactReport } = require('./redact');
const { hasInvisible } = require('./text');

/** The hook events of hooks.md's lifecycle table (read 2026-12-25), in its order; a hook is added to one of these. */
const EVENTS = Object.freeze([
  'SessionStart', 'Setup', 'UserPromptSubmit', 'UserPromptExpansion', 'PreSkillShellCommand', 'PreToolUse', 'PermissionRequest', 'PermissionDenied', 'PostToolUse',
  'PostToolUseFailure', 'PostToolBatch', 'Notification', 'MessageDisplay', 'SubagentStart', 'SubagentStop', 'TaskCreated', 'TaskCompleted', 'Stop', 'StopFailure',
  'Interrupt', 'TeammateIdle', 'InstructionsLoaded', 'ConfigChange', 'CwdChanged', 'DirectoryAdded', 'FileChanged', 'WorktreeCreate', 'WorktreeRemove', 'PreCompact',
  'PostCompact', 'PreModelSwitch', 'PostModelSwitch', 'Elicitation', 'ElicitationResult', 'SessionEnd',
]);
/** The fields that say what each documented type runs, in the order shown; `mcp_tool` and any other type show every field. */
const RUNS = Object.freeze({ command: ['command', 'args'], http: ['url'], prompt: ['prompt'], agent: ['prompt'] });
/** Fields of every handler that do not say what runs. */
const NEUTRAL = new Set(['type', 'timeout', 'statusMessage', 'async', 'once', 'shell']);
const SHOWN_CHARS = 4000;
const CUT_MARK = ' [cut]';
const MAX_COMMAND = 16384;
const MAX_MATCHER = 2000;
/** Characters that are not seen or that move text around: the invisible class of text.js plus the C1 controls and line separators. */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** `text` with every hidden character shown as `<U+XXXX>`. */
const visible = (text) => String(text).replace(HIDDEN, (c) => `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`);
/** `text` as the view shows it: hidden characters made visible, secrets masked, cut at SHOWN_CHARS with a mark. */
function shown(text) {
  const out = redactReport(visible(text));
  return out.length > SHOWN_CHARS ? out.slice(0, SHOWN_CHARS - CUT_MARK.length) + CUT_MARK : out;
}

/** A field's value as text: a string, the strings of a list, the names of an object (header values are secrets), or a number or switch. */
function valueText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string').join(' ');
  if (isObject(value)) return Object.keys(value).join(', ');
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

/** `[{ name, value }]` of what `handler` runs: the fields of its type, or every field when the type is not documented or more fields are there. */
function fieldsOf(handler) {
  const names = RUNS[handler.type];
  const extra = Object.keys(handler).filter((key) => !NEUTRAL.has(key) && !(names || []).includes(key));
  const keys = names && !extra.length ? names.filter((key) => handler[key] !== undefined) : names ? [...names.filter((key) => handler[key] !== undefined), ...extra] : Object.keys(handler);
  return keys.map((name) => ({ name: shown(name), value: shown(valueText(handler[name])) }));
}

/** What `handler` runs, in one line: the fields of its type joined, or every field labelled. */
function runsOf(handler) {
  const names = RUNS[handler.type];
  if (names) return shown(names.map((key) => valueText(handler[key])).filter(Boolean).join(' '));
  return shown(Object.keys(handler).filter((key) => key !== 'type').map((key) => `${key}: ${valueText(handler[key])}`).join('; '));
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
  return value.length <= max && !hasInvisible(value) && !/[\u2028\u2029]/.test(value) ? value : undefined;
};
/** A matcher (may be empty) and a command (may not). */
const cleanMatcher = (text) => typed(text, MAX_MATCHER);
const cleanCommand = (text) => typed(text, MAX_COMMAND) || undefined;

module.exports = { EVENTS, hooksOf, still, allOff, cleanMatcher, cleanCommand, visible };
