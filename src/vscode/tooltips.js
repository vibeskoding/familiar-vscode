'use strict';
// Tooltips of the tree rows as Markdown, in one place so they look alike. Every one is a MarkdownString that is not trusted
// (no command links) and does not render HTML; text that comes from the user, a folder name or a transcript goes through
// appendText (which escapes Markdown) or, inside a code block, with its backticks replaced so it cannot end the block.
const vscode = require('vscode');
const { model, text } = require('../core');

const KEY_GAP = 2;

/** An empty MarkdownString that is neither trusted nor allowed to render HTML. */
function markdown() {
  const md = new vscode.MarkdownString();
  md.isTrusted = false;
  md.supportHtml = false;
  return md;
}

/** `value` as text of a code block or code span: no backtick can close it. */
const codeSafe = (value) => String(value).replace(/`/g, "'");

/** A bold first line holding `title` as plain text. */
function withTitle(title) {
  return markdown().appendMarkdown('**').appendText(text.cleanDisplay(title)).appendMarkdown('**');
}

/**
 * The tooltip of a session row: its title in bold, then an aligned key/value block (State, Folder, Session id, Job id,
 * Process, Last active, Started, Prompt, Summary; empty fields are left out). `extra` rows come after, e.g. `['Window', ...]`.
 */
function session(s, { extra = [], now = Date.now() } = {}) {
  const { title, rows } = model.tooltipRows(s, now);
  const all = [...rows, ...extra.map(([k, v]) => [k, text.cleanDisplay(v, 120)])];
  const width = Math.max(...all.map(([k]) => k.length)) + KEY_GAP;
  return withTitle(title).appendMarkdown('\n\n').appendCodeblock(all.map(([k, v]) => `${k.padEnd(width)}${codeSafe(v)}`).join('\n'));
}

/**
 * The tooltip of a folder node: its alias or name in bold, the absolute path on its own line as code (the real one, whatever
 * the alias), then how many sessions are in each state (`2 working · 1 needs input`). `folder`: `{ label, path, states }`.
 */
function folder({ label, path, states }) {
  const md = withTitle(label).appendMarkdown('\n\n');
  if (path) md.appendMarkdown(`\`${codeSafe(text.cleanDisplay(path))}\``);
  else md.appendText('Sessions without a folder');
  if (states.length) md.appendMarkdown('\n\n').appendText(states.map(([noun, n]) => `${n} ${noun}`).join(' · '));
  return md;
}

/** A tooltip of one plain sentence. */
function sentence(value) {
  return markdown().appendText(value);
}

module.exports = { session, folder, sentence };
