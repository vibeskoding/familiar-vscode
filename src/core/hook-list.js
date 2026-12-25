'use strict';
// What the /hooks view shows and changes (no `vscode` import): each hook of each settings file with where it is, the text of what it runs through the
// report's redaction, and whether all hooks are off (hooks.md, "The /hooks menu" and "Disable or remove hooks", read 2026-12-25). The text of a hook
// is shown, never run. O(files + hooks).
const { redactReport } = require('./redact');

/** The hook events of hooks.md's lifecycle table (read 2026-12-25), in its order; a hook is added to one of these. */
const EVENTS = Object.freeze([
  'SessionStart', 'Setup', 'UserPromptSubmit', 'UserPromptExpansion', 'PreSkillShellCommand', 'PreToolUse', 'PermissionRequest', 'PermissionDenied', 'PostToolUse',
  'PostToolUseFailure', 'PostToolBatch', 'Notification', 'MessageDisplay', 'SubagentStart', 'SubagentStop', 'TaskCreated', 'TaskCompleted', 'Stop', 'StopFailure',
  'Interrupt', 'TeammateIdle', 'InstructionsLoaded', 'ConfigChange', 'CwdChanged', 'DirectoryAdded', 'FileChanged', 'WorktreeCreate', 'WorktreeRemove', 'PreCompact',
  'PostCompact', 'PreModelSwitch', 'PostModelSwitch', 'Elicitation', 'ElicitationResult', 'SessionEnd',
]);
const TYPE = /^[A-Za-z0-9_.@-]{1,64}$/;
const SHOWN_CHARS = 4000;
const MAX_COMMAND = 16384;
const MAX_MATCHER = 2000;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const clean = (value) => redactReport(String(value)).slice(0, SHOWN_CHARS);

/** What a handler runs, as text: its command (with its args), URL, prompt or tool. */
function runsOf(handler) {
  if (typeof handler.command === 'string') return [handler.command, ...(Array.isArray(handler.args) ? handler.args.filter((a) => typeof a === 'string') : [])].join(' ');
  for (const key of ['url', 'prompt', 'tool']) if (typeof handler[key] === 'string') return handler[key];
  return '';
}

/**
 * Every hook as `{ scope, file, event, key, matcher, group, index, type, runs }`: `group` and `index` are its place in the file, `runs` its text redacted.
 * A handler that is not an object is left out.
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
          // `key` is the event as the file writes it, kept only when it is exactly what is shown (a dropped invisible character could name another).
          out.push({
            scope, file, event: clean(event), ...(clean(event) === event ? { key: event } : {}), matcher: typeof group.matcher === 'string' ? clean(group.matcher) : '', group: g, index,
            type: typeof handler.type === 'string' && TYPE.test(handler.type) ? handler.type : 'other', runs: clean(runsOf(handler)),
          });
        });
      });
    }
  }
  return out;
}

/** Whether `handler` is still the hook `hook` that was shown (same type and same redacted text). */
const still = (hook) => (handler) => isObject(handler) && (handler.type === hook.type || hook.type === 'other') && clean(runsOf(handler)) === hook.runs;

/** `{ off, scope }`: whether all hooks are off by the last file that says (later over earlier), and which. Off is false by default. */
function allOff(files) {
  let found = { off: false };
  for (const { scope, json } of files) if (json && typeof json.disableAllHooks === 'boolean') found = { off: json.disableAllHooks, scope };
  return found;
}

/** A typed matcher (may be empty) or command, trimmed, or undefined when it is too long or holds a control character other than a tab. */
const cleanMatcher = (text) => {
  const value = String(text || '').trim();
  return value.length <= MAX_MATCHER && !/[\u0000-\u0008\u000a-\u001f\u007f]/.test(value) ? value : undefined;
};
const cleanCommand = (text) => {
  const value = String(text || '').trim();
  return value && value.length <= MAX_COMMAND && !/[\u0000-\u0008\u000a-\u001f\u007f]/.test(value) ? value : undefined;
};

module.exports = { EVENTS, hooksOf, still, allOff, cleanMatcher, cleanCommand };
