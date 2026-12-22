'use strict';
// System-injected user records (no `vscode` import): the CLI writes some notices as user records whose text is a tagged block. They are
// not what the user typed, so the panel draws each as one compact line and never shows the tags. Pure functions of the text.
//
// Shapes seen in the CLI's own transcripts of our sessions (2026-12-22): a background agent or command that ends writes a block with
// `task-notification` as its outer tag (inner tags: task-id, tool-use-id, output-file, status, summary, result); a slash command writes
// `command-name`, `command-message` and `command-args`; a local command's output sits in `local-command-stdout` (or `-stderr`); its
// caveat (`local-command-caveat`) and every `system-reminder` block are instructions for the model and are never drawn.
// Complexity: O(length of the text).

/** Outer tags whose record is never drawn. */
const HIDDEN_TAGS = Object.freeze(['system-reminder', 'local-command-caveat']);
/** Outer tag to the notice variant it is drawn as. */
const VARIANT_OF_TAG = Object.freeze({
  'task-notification': 'task', 'local-command-stdout': 'output', 'local-command-stderr': 'output', 'command-name': 'command', 'command-message': 'command',
});

const MAX_SUMMARY = 200;
const MAX_DETAIL = 4000;
const INNER_RE = /<([a-z][a-z-]{0,40})>([\s\S]*?)<\/\1>/g;
const OUTER_RE = /^\s*<([a-z][a-z-]{0,40})>/;
/** Inner tags of a task notification that carry nothing the user reads. */
const QUIET_TAGS = new Set(['tool-use-id', 'summary', 'status']);

/** The outer tag name of a text that starts with a tag, or ''. */
function outerTag(text) {
  const m = OUTER_RE.exec(text);
  return m ? m[1] : '';
}

/** Whether a user record whose text starts with `tag` is hidden. */
const isHidden = (tag) => HIDDEN_TAGS.includes(tag);

/** The notice variant a user record starting with `tag` is drawn as, or undefined for an ordinary prompt. */
const variantOf = (tag) => (Object.prototype.hasOwnProperty.call(VARIANT_OF_TAG, tag) ? VARIANT_OF_TAG[tag] : undefined);

/** `text` without its outer tag pair, when it is one block (`<a>..</a>`); a text of several blocks (a slash command) is returned whole. */
function unwrap(text) {
  const m = /^\s*<(task-notification)>([\s\S]*)<\/\1>\s*$/.exec(text);
  return m ? m[2] : text;
}

/** `{ name: text }` of the inner tags of a block; the first occurrence of a tag wins, except `task-id`, which is a list. */
function innerTags(text) {
  const out = {};
  const ids = [];
  for (const m of text.matchAll(INNER_RE)) {
    const name = m[1];
    if (name === 'task-id') ids.push(m[2].trim());
    else if (!Object.prototype.hasOwnProperty.call(out, name)) out[name] = m[2].trim();
  }
  if (ids.length) out['task-id'] = ids.join(', ');
  return out;
}

const oneLine = (text, max) => text.replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * `{ variant, status, summary, detail, name }` of the text of a notice record. `status` is the raw status word (task variant);
 * `summary` is the one line shown; `detail` is the collapsible text ('' when there is none); `name` is the slash command (command variant).
 */
function parseNotice(text, variant) {
  const tags = innerTags(unwrap(text));
  if (variant === 'task') {
    const detail = Object.entries(tags).filter(([name]) => !QUIET_TAGS.has(name)).map(([name, value]) => `${name}: ${value}`).join('\n');
    return { variant, status: oneLine(tags.status || '', 40), summary: oneLine(tags.summary || '', MAX_SUMMARY), detail: detail.slice(0, MAX_DETAIL), name: '' };
  }
  if (variant === 'command') {
    const name = oneLine(tags['command-name'] || tags['command-message'] || '', 80);
    return { variant, status: '', summary: '', detail: (tags['command-args'] || '').slice(0, MAX_DETAIL), name };
  }
  const body = (tags['local-command-stdout'] !== undefined ? tags['local-command-stdout'] : tags['local-command-stderr'] || '').replace(/\u001b\[[0-9;]*m/g, '');
  return { variant: 'output', status: '', summary: oneLine(body, MAX_SUMMARY), detail: body.length > MAX_SUMMARY || body.includes('\n') ? body.slice(0, MAX_DETAIL) : '', name: '' };
}

module.exports = { outerTag, isHidden, variantOf, parseNotice, HIDDEN_TAGS, MAX_SUMMARY, MAX_DETAIL };
