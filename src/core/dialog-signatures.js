'use strict';
// The dialogs a key may be written to (no `vscode` import; decision D-9a, condition B5). `matchDialog` reads the rows of the screen of the
// session (screen-reply.js `readScreen`, which leaves out what a side pane shows) and answers only when they show, at the bottom, exactly the
// dialog of one unresolved call: the kind, the command or target, and the option numbers. The layout is private to the CLI, so every version
// that was driven by the real-CLI contract test (tools/release/dialog-contract.js) is listed, and any other version, layout or text gives
// undefined: no key. The match is anchored at the last row, so text of the conversation above (a reply that quotes a dialog) is never read as one. Time O(rows x columns).
const path = require('path');
const { oneLine } = require('./waiting-hint');

/** The CLI versions whose dialogs the contract test has passed on. A new release is added only after it passes there. */
const SIGNED_VERSIONS = Object.freeze(['2.1.348', '2.1.357']);

// With background agents running, the footer also offers to stop them.
const AMEND_FOOTER = /^tab to amend(?: · ctrl\+x ctrl\+k twice to stop background agents)? · esc to cancel$/;
/** A dialog of a sub-agent's call names its agent after the title: ` · from the <agent> agent`. */
const fromAgent = (label) => ` · from the ${label} agent`;
/** The names a sub-agent's dialog may give it (its name, what it was asked for, its type; open-calls.js), or none when they are not known. */
const agentLabels = (call) => (Array.isArray(call.agentLabels) ? call.agentLabels : [call.agent]).filter((l) => typeof l === 'string' && l.length > 0);
/** The bar the CLI puts before a long row. */
const unbarred = (row) => String(row).replace(/^│ /, '');
const PROCEED = 'Do you want to proceed?';

/** The lines of a command as the dialog rows show them (trimmed, blank ones gone), or none when a line holds a control character. */
function commandLines(command) {
  const lines = String(command || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.every((line) => oneLine(line) === line) ? lines : [];
}

/** The tool-permission dialogs, one entry per tool: the title under the top rule, the question, the footer, and the check of what it names. */
const PERMISSION = Object.freeze({
  Bash: {
    title: 'Bash command',
    footer: AMEND_FOOTER,
    question: () => PROCEED,
    request: (input) => commandLines(input.command).join('\n'),
    // One row per line, so a command the screen wraps, cuts or continues is never matched. The CLI puts a bar before a long command and
    // before each line of one with several (whose card can only deny: the identity of a grant takes one line, waiting-hint.js).
    target: ({ body, request }) => {
      const lines = request.split('\n');
      return body.length === lines.length && lines.every((line, i) => body[i] === `│ ${line}` || (lines.length === 1 && body[i] === line));
    },
  },
  Read: {
    title: 'Read file',
    footer: AMEND_FOOTER,
    question: () => PROCEED,
    request: (input) => oneLine(input.file_path),
    target: ({ body, request }) => body.length === 1 && unbarred(body[0]) === `Read(${request})`,
  },
  WebFetch: {
    title: 'Fetch',
    footer: /^enter to confirm · esc to cancel$/,
    question: () => 'Do you want to allow Claude to fetch this content?',
    request: (input) => oneLine(input.url),
    target: ({ body, request }) => body.length > 1 && shownUrls(request).includes(unbarred(body[0])) && unbarred(body[1]).startsWith('prompt: '),
  },
  Write: {
    title: 'Create file',
    footer: AMEND_FOOTER,
    question: (request) => `Do you want to create ${path.basename(request)}?`,
    request: (input) => oneLine(input.file_path),
    target: ({ head, request, cwd }) => Boolean(cwd) && head.length === 1 && head[0] === path.relative(cwd, request) && !head[0].startsWith('..'),
  },
});

/** The row of a fetch as the CLI draws it: the address as given, or in its normal form (`https://a.b` gains a slash). */
function shownUrls(url) {
  try {
    return [`url: ${url}`, `url: ${new URL(url).href}`];
  } catch {
    return [];
  }
}

const PLAN_FOOTER = /^ctrl\+g to edit in [^·]+ · [^·]+\.md · esc to cancel$/;
const PLAN_OPTIONS = Object.freeze(['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change']);
const PLAN_HINT = 'shift+tab to approve with this feedback';
const QUESTION_FOOTER = '↑/↓ to navigate · enter to select · esc to cancel';
const FREE_LABEL = 'Type something else';

const OPTION = /^(❯ )?([1-9])\. (.+)$/;
/** The column an option's label starts in; a row indented further continues the label above it. */
const LABEL_COLUMN = 6;
/** The row whose command prefix can be edited in place: with the cursor on it, a digit is typed into it instead of picking a row. */
const EDITABLE = /^Yes, and don['’]t ask again for: /;
const solid = (row, cols) => row.raw.length >= cols - 2 * row.indent && /^─{20,}$/.test(row.text);
const dashed = (row) => /^╌{20,}$/.test(row.text);

/** The drawn rows, trimmed, without the rule that carries the session's name under the dialog's footer. */
function drawn(rows) {
  const list = rows.filter((r) => r && r.text).map((r) => ({ raw: r.text.trimEnd(), indent: r.indent, text: r.text.trim() }));
  if (list.length && /^─{20,}/.test(list[list.length - 1].text)) list.pop();
  return list;
}

/** `[{ n, label, cursor }]` of option rows numbered 1 to their count, or undefined for any other row among them. */
function optionsOf(rows) {
  const options = [];
  for (const row of rows) {
    const found = OPTION.exec(row.text);
    if (!found || Number(found[2]) !== options.length + 1) return undefined;
    options.push({ n: options.length + 1, label: found[3], cursor: Boolean(found[1]) });
  }
  return options;
}

/**
 * The options of a tool-permission dialog, whose long labels the CLI wraps on a narrow screen (the dialog's own width beside a side pane).
 * Only a row between "Yes" and "No" may wrap: its digit is never written for a label seen in part, so it is marked `free`.
 */
function permissionOptions(rows) {
  const heads = [];
  const wrapped = new Set();
  for (const row of rows) {
    if (row.indent >= LABEL_COLUMN && heads.length) wrapped.add(heads.length - 1);
    else heads.push(row);
  }
  const options = optionsOf(heads);
  if (!options || wrapped.has(0) || wrapped.has(options.length - 1)) return undefined;
  for (const i of wrapped) options[i].free = true;
  return options;
}

const lastIndex = (rows, test, from = rows.length - 1) => {
  for (let i = from; i >= 0; i -= 1) if (test(rows[i])) return i;
  return -1;
};

/** The index of the top rule of the dialog above row `from`, or -1. */
const topRule = (rows, cols, from) => lastIndex(rows, (r) => solid(r, cols), from);

function permission(rows, cols, call, cwd) {
  const shape = PERMISSION[call.name];
  const request = shape.request(call.input || {});
  if (!request || !shape.footer.test(rows[rows.length - 1].text)) return undefined;
  const question = shape.question(request);
  const at = lastIndex(rows, (r) => r.text === question);
  if (at < 2 || !dashed(rows[at - 1])) return undefined;
  const options = permissionOptions(rows.slice(at + 1, -1));
  if (!options || options.length < 2 || options[0].label !== 'Yes' || !/^No\b/.test(options[options.length - 1].label)
    || !options.slice(1, -1).every((o) => o.label.startsWith('Yes, '))) return undefined;
  const top = topRule(rows, cols, at - 2);
  if (top < 0 || !titled(rows[top + 1].text, shape.title, call)) return undefined;
  const open = rows.findIndex((r, i) => i > top + 1 && i < at - 1 && dashed(r));
  if (open < 0 || !alone(rows, cols, top, at)) return undefined;
  const texts = (from, to) => rows.slice(from, to).map((r) => r.text);
  if (!shape.target({ head: texts(top + 2, open), body: texts(open + 1, at - 1), request, cwd })) return undefined;
  for (const option of options) if (option.cursor && EDITABLE.test(option.label)) option.free = true;
  return { request, options };
}

/** A row that reads like the title of a tool-permission dialog (of the session or of a sub-agent). */
const TITLES = Object.values(PERMISSION).map((shape) => shape.title);
const titleLike = (text) => TITLES.some((t) => text === t || text.startsWith(`${t} · from the `));

/**
 * True when the dialog between its top rule `top` and its question `at` is the only one there (security review KR-4): no row inside it is a
 * full rule or a title (text the tool input put there could otherwise move the anchor), and the stretch above the top rule, up to the rule
 * before it, holds no title either (the anchor would then sit inside another dialog). Fails closed. O(rows).
 */
function alone(rows, cols, top, at) {
  for (let i = top + 2; i < at; i += 1) if (solid(rows[i], cols) || titleLike(rows[i].text)) return false;
  const before = topRule(rows, cols, top - 1);
  for (let i = Math.max(0, before + 1); i < top; i += 1) if (titleLike(rows[i].text)) return false;
  return true;
}

/**
 * True when `text` is the title of the dialog: exactly the title for the session's own call; for a sub-agent's call the title naming THAT
 * agent, by one of its own labels (security review KR-2). A sub-agent call whose labels are not known matches no dialog.
 */
function titled(text, title, call) {
  if (!call.agentId) return text === title;
  return agentLabels(call).some((label) => text === `${title}${fromAgent(label)}`);
}

/** A plan's first line as the dialog renders it: no heading or bold marks, and code without its pair of backticks. */
const rendered = (line) => line.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '').replace(/`([^`]+)`/g, '$1').trim();

function plan(rows, cols, call) {
  const first = String((call.input || {}).plan || '').split(/\r\n|\r|\n/).map((l) => l.trim()).find(Boolean);
  if (!first || !PLAN_FOOTER.test(rows[rows.length - 1].text)) return undefined;
  const at = lastIndex(rows, (r) => r.text === 'Would you like to proceed?');
  if (at < 3) return undefined;
  const tail = rows.slice(at + 1, -1);
  if (tail.length && tail[tail.length - 1].text === PLAN_HINT) tail.pop();
  const options = optionsOf(tail);
  if (!options || options.length !== PLAN_OPTIONS.length || options.some((o, i) => o.label !== PLAN_OPTIONS[i])) return undefined;
  if (!solid(rows[at - 1], cols) || !dashed(rows[at - 2])) return undefined;
  const open = lastIndex(rows, dashed, at - 3);
  if (open < 1 || rows[open - 1].text !== "Here is Claude's plan:" || rows[open + 1].text !== rendered(first)) return undefined;
  return { request: first, options };
}

function question(rows, cols, call) {
  const questions = (call.input || {}).questions;
  // One single-choice question: the screens of several, or of a multiple choice, were never driven.
  if (!Array.isArray(questions) || questions.length !== 1 || !questions[0] || questions[0].multiSelect === true) return undefined;
  const asked = String(questions[0].question || '').trim();
  const labels = (Array.isArray(questions[0].options) ? questions[0].options : []).map((o) => String((o && o.label) || '').trim());
  if (!asked || !labels.length || rows[rows.length - 1].text !== QUESTION_FOOTER) return undefined;
  const at = lastIndex(rows, (r) => r.text === asked);
  const top = at < 0 ? -1 : topRule(rows, cols, at - 1);
  if (top < 0 || at - top > 2) return undefined;
  const options = optionsOf(rows.slice(at + 1, -1).filter((r) => OPTION.test(r.text)));
  if (!options || options.length !== labels.length + 1 || labels.some((label, i) => options[i].label !== label)) return undefined;
  const free = options[labels.length];
  // With the cursor on the free line, a digit is typed into it instead of picking an option.
  if (free.label !== FREE_LABEL || free.cursor) return undefined;
  free.free = true;
  return { request: asked, options };
}

/**
 * The signature `{ tool, request, options: [{ n, label, free? }] }` of the dialog that `rows` (of a screen `cols` wide) show for the unresolved
 * `call` `{ name, input }` of a session in `cwd`, or undefined when the screen shows anything else.
 */
function matchDialog(rows, cols, call, { cwd } = {}) {
  if (!Array.isArray(rows) || !Number.isInteger(cols) || !call) return undefined;
  const list = drawn(rows);
  if (list.length < 4) return undefined;
  let found;
  if (Object.prototype.hasOwnProperty.call(PERMISSION, call.name)) found = permission(list, cols, call, cwd);
  else if (call.name === 'ExitPlanMode') found = plan(list, cols, call);
  else if (call.name === 'AskUserQuestion') found = question(list, cols, call);
  if (!found) return undefined;
  return { tool: call.name, request: found.request, options: found.options.map(({ n, label, free }) => (free ? { n, label, free } : { n, label })) };
}

module.exports = { matchDialog, SIGNED_VERSIONS };
