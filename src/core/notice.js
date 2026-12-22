'use strict';
// System-injected user records (no `vscode` import): the CLI writes some notices as user records whose text is a tagged block. They are
// not what the user typed, so the panel draws each as one compact line and never shows the tags. Pure functions of the text.
//
// Shapes seen in the CLI's own transcripts of our sessions (2026-12-22): a background agent or command that ends writes a block with
// `task-notification` as its outer tag (inner tags: task-id, tool-use-id, output-file, status, summary, result); a slash command writes
// `command-name`, `command-message` and `command-args`; a local command's output sits in `local-command-stdout` (or `-stderr`); its
// caveat (`local-command-caveat`) and every `system-reminder` block are instructions for the model and are never drawn.
// The editor extension adds `ide_opened_file` and `ide_selection` blocks to a prompt for the model; they are hidden the same way. A
// block that sits inside a prompt the user typed (before or after it) is cut out of the text; a prompt of only such blocks is not drawn.
// Tool output carries them too (a read result ends with a system reminder) and wraps errors in `tool_use_error` and large outputs in
// `persisted-output`: `resultText` below removes the first and unwraps the others, so no raw tag shows anywhere.
// Complexity: O(length of the text).

/** Outer tags whose record is never drawn. */
const HIDDEN_TAGS = Object.freeze(['system-reminder', 'local-command-caveat', 'ide_opened_file', 'ide_selection']);
/** Outer tag to the notice variant it is drawn as. */
const VARIANT_OF_TAG = Object.freeze({
  'task-notification': 'task', 'local-command-stdout': 'output', 'local-command-stderr': 'output', 'command-name': 'command', 'command-message': 'command',
});

const MAX_SUMMARY = 200;
const MAX_DETAIL = 4000;
const INNER_RE = /<([a-z][a-z_-]{0,40})>([\s\S]*?)<\/\1>/g;
const OUTER_RE = /^\s*<([a-z][a-z_-]{0,40})>/;
/** Inner tags of a task notification that carry nothing the user reads. */
const QUIET_TAGS = new Set(['tool-use-id', 'summary', 'status']);

const HIDDEN_BLOCK_RE = new RegExp(`<(${HIDDEN_TAGS.join('|')})>[\\s\\S]*?</\\1>`, 'g');
/** Tags a tool result wraps its own text in; the text inside is what the user reads. */
const RESULT_WRAP_RE = /<\/?(?:tool_use_error|persisted-output)>/g;

/** `text` without its complete hidden blocks (a system reminder, a caveat, an editor context block) and the blank run each leaves. O(length). */
function stripHidden(text) {
  if (!text.includes('<')) return text;
  const cut = text.replace(HIDDEN_BLOCK_RE, '');
  return cut === text ? text : cut.replace(/\n{3,}/g, '\n\n').trim();
}

/** A tool result's text as drawn: hidden blocks removed, its own wrapper tags (error, persisted output) taken off. O(length). */
function resultText(text) {
  const stripped = stripHidden(text);
  const bare = stripped.replace(RESULT_WRAP_RE, '');
  return bare === stripped ? stripped : bare.trim();
}

/** Whether message `content` (a string, or blocks) holds anything the user can read once the hidden blocks are cut: text left over, or an image. O(length). */
function hasVisibleContent(content) {
  if (typeof content === 'string') return stripHidden(content).trim() !== '';
  if (!Array.isArray(content)) return false;
  return content.some((block) => block && typeof block === 'object' && (block.type === 'image' || (block.type === 'text' && typeof block.text === 'string' && stripHidden(block.text).trim() !== '')));
}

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

module.exports = { outerTag, isHidden, variantOf, parseNotice, stripHidden, resultText, hasVisibleContent, HIDDEN_TAGS, MAX_SUMMARY, MAX_DETAIL };
