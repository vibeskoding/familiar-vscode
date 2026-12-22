'use strict';
// Tooltips of the tree rows as Markdown, in one place so they look alike: plain text in the hover's own font and size (no code
// block, which would take the editor's monospace font and size). Every one is a MarkdownString that is not trusted (no command
// links) and does not render HTML; text that comes from the user, a folder name or a transcript goes through appendText
// (which escapes Markdown).
const vscode = require('vscode');
const { model, text } = require('../core');

// A Markdown hard line break: the fields stay on their own lines without the gap of a new paragraph.
const LINE_BREAK = '  \n';
// Familiar wraps every tooltip line itself: appendText turns spaces into non-breaking ones, so the hover would never wrap
// a long value and would grow as wide as it. Width in characters per line, and the most lines a title or a field takes.
const WIDTH = 60;
const TITLE_LINES = 2;
const FIELD_LINES = 3;
const TEXT_LINES = 4;

/** An empty MarkdownString that is neither trusted nor allowed to render HTML. */
function markdown() {
  const md = new vscode.MarkdownString();
  md.isTrusted = false;
  md.supportHtml = false;
  return md;
}

// A line that starts with one of these could still be read as Markdown after a break, since appendText leaves them as
// they are: `=` (a heading underline that turns the lines above into a title), `<` (an HTML block, which hides the rest of
// the paragraph) and `|` (a table row). A backslash before it keeps it a plain character.
const LINE_START_MARKUP = /^[=<|]/;

/** Append `lines` to `md` as escaped text joined by hard breaks; no line can start a Markdown structure. */
function appendLines(md, lines) {
  lines.forEach((line, i) => {
    if (i) md.appendMarkdown(LINE_BREAK);
    if (LINE_START_MARKUP.test(line)) md.appendMarkdown('\\');
    md.appendText(line);
  });
  return md;
}

/** A bold title of at most two wrapped lines holding `title` as plain text. */
function withTitle(title) {
  const md = markdown().appendMarkdown('**');
  return appendLines(md, text.wrapLines(title, { width: WIDTH, maxLines: TITLE_LINES })).appendMarkdown('**');
}

/**
 * The tooltip of a session row: its title in bold, then each field as `**Key:** value` (State, Location, Forked, Claude Code panel, Folder, Session id, Job id,
 * Process, Last active, Started, Prompt, Summary; empty fields are left out), wrapped at WIDTH characters (a path breaks
 * after a separator, any other long run anywhere) on at most three lines. `extra` rows come after, e.g. `['Window', ...]`.
 * The keys are Familiar's own words; every value is escaped text. O(total length of the fields).
 */
function session(s, { extra = [], now = Date.now(), folders, archived } = {}) {
  const { title, rows } = model.tooltipRows(s, now, { folders, archived });
  const all = [...rows, ...extra.map(([k, v]) => [k, text.cleanDisplay(v, 120)])];
  const md = withTitle(title).appendMarkdown('\n\n');
  all.forEach(([k, v], i) => {
    const lines = text.wrapLines(String(v), { width: WIDTH, firstWidth: Math.max(1, WIDTH - k.length - 2), maxLines: FIELD_LINES });
    md.appendMarkdown(`${i ? LINE_BREAK : ''}**${k}:** `);
    appendLines(md, lines);
  });
  return md;
}

/**
 * The tooltip of a folder node: its alias or name in bold, the absolute path on its own line (the real one, whatever the
 * alias), then how many sessions are in each state (`2 working · 1 needs input`). `folder`: `{ label, path, states }`.
 */
function folder({ label, path, states }) {
  const md = withTitle(label).appendMarkdown('\n\n');
  appendLines(md, text.wrapLines(path || 'Sessions without a folder', { width: WIDTH, maxLines: FIELD_LINES }));
  if (states.length) appendLines(md.appendMarkdown('\n\n'), text.wrapLines(states.map(([noun, n]) => `${n} ${noun}`).join(' · '), { width: WIDTH, maxLines: FIELD_LINES }));
  return md;
}

/** A tooltip of one plain sentence, wrapped like the others (at most four lines, or `maxLines`). */
function sentence(value, { maxLines = TEXT_LINES } = {}) {
  return appendLines(markdown(), text.wrapLines(value, { width: WIDTH, maxLines }));
}

module.exports = { session, folder, sentence, WIDTH };
