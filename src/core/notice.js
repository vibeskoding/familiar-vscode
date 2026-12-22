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
// Tool output is different: a read result ends with a system reminder the CLI appended, and only that last block is cut. A hidden-tag
// block anywhere else in a result came from a file or a page the agent read (untrusted), so it is kept and shown as a system note, never
// deleted. Errors are wrapped in `tool_use_error` and large outputs in `persisted-output`: `splitResult` unwraps them.
// Complexity: O(length of the text).

/** Outer tags whose record is never drawn. */
const HIDDEN_TAGS = Object.freeze(['system-reminder', 'local-command-caveat', 'ide_opened_file', 'ide_selection']);
/** Outer tag to the notice variant it is drawn as. */
const VARIANT_OF_TAG = Object.freeze({
  'task-notification': 'task', 'local-command-stdout': 'output', 'local-command-stderr': 'output', 'command-name': 'command', 'command-message': 'command',
});

const MAX_SUMMARY = 200;
const MAX_DETAIL = 4000;
const INNER_OPENER_RE = /<([a-z][a-z_-]{0,40})>/g;
const OUTER_RE = /^\s*<([a-z][a-z_-]{0,40})>/;
/** Inner tags of a task notification that carry nothing the user reads. */
const QUIET_TAGS = new Set(['tool-use-id', 'summary', 'status']);

const HIDDEN_OPENER_RE = new RegExp(`<(${HIDDEN_TAGS.join('|')})>`, 'g');
/** Tags a tool result wraps its own text in; the text inside is what the user reads. */
const RESULT_WRAP_RE = /<\/?(?:tool_use_error|persisted-output)>/g;

/**
 * Calls `visit(tag, inner, start, end)` for each complete `<tag>...</tag>` block whose opener matches `openerRe` (group 1 is the tag), in
 * order; the blocks inside a block are not visited. An opener with no closer after it is not a block, and the search for a closer of that tag
 * is made once. O(length): one pass finds the openers, a closer is looked for only after its opener, and the next opener is looked for
 * after the closer. (A lazy pattern with a back-reference would scan to the end for every unclosed opener: O(openers x length), and text
 * that quotes a tag thousands of times is common in tool output.)
 */
function eachBlock(text, openerRe, visit) {
  const unclosed = new Set();
  const re = new RegExp(openerRe.source, 'g');
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const tag = m[1];
    if (unclosed.has(tag)) continue;
    const close = `</${tag}>`;
    const end = text.indexOf(close, re.lastIndex);
    if (end < 0) {
      unclosed.add(tag);
      continue;
    }
    visit(tag, text.slice(re.lastIndex, end), m.index, end + close.length);
    re.lastIndex = end + close.length;
  }
}

/** `text` without its complete hidden blocks (a system reminder, a caveat, an editor context block) and the blank run each leaves. O(length). */
function stripHidden(text) {
  if (!text.includes('<')) return text;
  let out = '';
  let copied = 0;
  eachBlock(text, HIDDEN_OPENER_RE, (tag, inner, start, end) => {
    out += text.slice(copied, start);
    copied = end;
  });
  if (!copied) return text;
  return `${out}${text.slice(copied)}`.replace(/\n{3,}/g, '\n\n').trim();
}

const REMINDER_OPEN = '<system-reminder>';
const REMINDER_CLOSE = '</system-reminder>';

/**
 * `text` without the one reminder block the CLI appends at the very end of a tool result: only a block that closes at the end of the text,
 * and only the last. A block anywhere else is text the model received from a file or a page, so it is never cut here (see `splitResult`).
 * O(length).
 */
function cutTrailingReminder(text) {
  const end = text.trimEnd();
  if (!end.endsWith(REMINDER_CLOSE)) return text;
  const start = end.lastIndexOf(REMINDER_OPEN);
  if (start < 0 || end.indexOf(REMINDER_CLOSE, start) !== end.length - REMINDER_CLOSE.length) return text;
  return end.slice(0, start).trimEnd();
}

/**
 * A tool result as drawn: `{ text, notes }`. The trailing reminder of the CLI is cut; every other hidden-tag block (a reminder in the middle,
 * a caveat, an editor block) moves out of the text into `notes` (`{ tag, text }`, in order), which the page shows as a collapsed system note,
 * so nothing a file or a page put in front of the model is hidden from the user. The wrapper tags of an error and of a saved output are
 * taken off and the text inside stays. O(length).
 */
function splitResult(text) {
  const body = cutTrailingReminder(text);
  if (!body.includes('<')) return { text: body, notes: [] };
  const notes = [];
  let out = '';
  let copied = 0;
  eachBlock(body, HIDDEN_OPENER_RE, (tag, inner, start, end) => {
    out += body.slice(copied, start);
    copied = end;
    notes.push({ tag, text: inner.trim() });
  });
  const kept = copied ? `${out}${body.slice(copied)}`.replace(/\n{3,}/g, '\n\n') : body;
  const bare = kept.replace(RESULT_WRAP_RE, '');
  return { text: copied || bare !== kept ? bare.trim() : body, notes };
}

/** The text of a tool result as drawn (see `splitResult`). */
const resultText = (text) => splitResult(text).text;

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
  eachBlock(text, INNER_OPENER_RE, (name, value) => {
    if (name === 'task-id') ids.push(value.trim());
    else if (!Object.prototype.hasOwnProperty.call(out, name)) out[name] = value.trim();
  });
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

module.exports = { outerTag, isHidden, variantOf, parseNotice, stripHidden, splitResult, resultText, hasVisibleContent, HIDDEN_TAGS, MAX_SUMMARY, MAX_DETAIL };
