'use strict';
// What a session's agents row and job file say about a prompt that waits (no `vscode` import; plan E5b route K, B2). The row gives the
// kind only (`waitingFor`), never the request; the job file `needs` line is undocumented and is one optional signal, never required.
// Observed on CLI 2.1.348 (spikes/confirmations.md E1 to E5, E12). Everything is read defensively: an unknown shape is `none` or `unknown`,
// and a card is drawn only for the situations that map to a card kind.
const { KINDS } = require('./answer-keys');

/** The `waitingFor` values of the documented listing, as the situation they name. */
const SITUATIONS = Object.freeze({
  'permission prompt': 'permission',
  'input needed': 'question',
  'sandbox request': 'sandbox',
  'worker request': 'worker',
  'dialog open': 'dialog',
});

const isText = (value) => typeof value === 'string' && value.length > 0;

/**
 * The situation of a session from its raw listing row `{ state, status, waitingFor, pid }`:
 * `permission` (a tool or plan prompt), `question`, `sandbox`, `worker`, `dialog` (a TUI dialog), `blocked` (the MCP project approval: state
 * `blocked` with no status, no `waitingFor` and no pid, E5), `unknown` (a `waitingFor` this build does not know), or `none` (working, idle,
 * done: nothing waits for an answer, including a call the CLI approved on its own). O(1).
 */
function classify(row) {
  if (!row || typeof row !== 'object') return 'none';
  if (isText(row.waitingFor)) return Object.prototype.hasOwnProperty.call(SITUATIONS, row.waitingFor) ? SITUATIONS[row.waitingFor] : 'unknown';
  if (row.status === 'waiting') return 'unknown';
  if (row.state === 'blocked' && !isText(row.status) && !row.pid) return 'blocked';
  return 'none';
}

/** True when the situation can be answered by the card kind `kind` (`permission`, `plan` or `question`): the kind and the row must agree. */
function agrees(situation, kind) {
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) return false;
  return (situation === 'permission' && (kind === 'permission' || kind === 'plan')) || (situation === 'question' && kind === 'question');
}

const str = (value) => (typeof value === 'string' ? value : '');
/**
 * A command is confirmable only when it is ONE line. The CLI shows a multi-line command on one line with each line break turned into a space (observed
 * 2026-12-22, CLI 2.1.348: `echo one > a.txt` + `echo two > b.txt` gave `echo one > a.txt echo two > b.txt`), which is another command when it is run, so a
 * line that cannot be told from it is not an identity (security review F-2). A multi-line command gives '' (never confirmed; the card is Deny only).
 */
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const oneLine = (value) => {
  const text = str(value).trim();
  return CONTROLS.test(text) ? '' : text;
};
/** A path or URL as the line shows it: any control or line-separator character makes it unconfirmable, in case the CLI collapses those too. */
const plain = (value) => oneLine(value);

/**
 * The `needs` lines that have been OBSERVED, one closed pattern per tool (job file `state.json`, CLI 2.1.348, own haiku sessions,
 * docs/chat-panel/spikes/needs-shapes.md): `approve <label>: <request>`. The label is the CLI's own word (`Update` for Edit, `Fetch` for WebFetch), the
 * request is the tool input the user would read: the command on one line, an absolute path, a URL. A tool that is not in this table is never confirmed:
 * the line of WebSearch (`approve Web Search`), of an MCP tool (`approve <server> - <tool> (MCP)`) and of a plan (`approve plan`) carries no request, a
 * question's (`answer: <question> (A · B)`) is answered by digit and needs a verified layout, and a Task or Agent call never prompts itself (its sub-agent's prompt does).
 */
const CONFIRMABLE = Object.freeze({
  Bash: { label: 'Bash', request: (input) => oneLine(input.command) },
  Read: { label: 'Read', request: (input) => plain(input.file_path) },
  WebFetch: { label: 'Fetch', request: (input) => plain(input.url) },
});
const NEEDS = new RegExp(`^approve (${Object.values(CONFIRMABLE).map((c) => c.label).join('|')}): (.+)$`, 's');

/** The `needs` line of a plan approval: it names no request, so it says only THAT a plan waits. */
const PLAN_LINE = 'approve plan';

/** The CLI versions whose lines were observed: from 2.1.348 up to, not including, 2.2.0. Any other version, or none known, confirms nothing. */
const OBSERVED_FROM = Object.freeze([2, 1, 348]);
const OBSERVED_BELOW = Object.freeze([2, 2, 0]);
const compare = (a, b) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);

/** True when `version` (`2.1.348`, as `claude --version` prints it) lies in the observed range. O(1). */
function shapesObserved(version) {
  const found = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(str(version));
  if (!found) return false;
  const numbers = found.slice(1, 4).map(Number);
  return compare(numbers, OBSERVED_FROM) >= 0 && compare(numbers, OBSERVED_BELOW) < 0;
}

/**
 * The job file's `needs` line as `{ label, rest }` when it has an observed shape, `{}` for any other text, or undefined when there is none. O(length).
 */
function parseNeeds(needs) {
  if (!isText(needs) || !needs.trim()) return undefined;
  const m = NEEDS.exec(needs.trim());
  return m ? { label: m[1], rest: m[2].trim() } : {};
}

/**
 * Positive identity of the open prompt (security review of 2026-12-22): true only when the CLI version is one whose lines were observed, the job file's
 * `needs` line is `approve <label>: <request>` for a tool of CONFIRMABLE with that tool's label, the tool is the unresolved call's and the request is the
 * call's own input (an exact string, never a prefix). The job file is the CLI's own account of the prompt that is open now, so a sub-agent's prompt, a
 * newer prompt, a missing line, a line of another shape or another CLI version all give false, and nothing that grants is offered or written. O(length).
 */
function needsConfirms(needs, call, version) {
  const parsed = parseNeeds(needs);
  if (!shapesObserved(version) || !parsed || !call || call.kind !== 'permission' || !Object.prototype.hasOwnProperty.call(CONFIRMABLE, call.name)) return false;
  const entry = CONFIRMABLE[call.name];
  const expected = entry.request(call.input || {});
  return parsed.label === entry.label && expected !== '' && parsed.rest === expected;
}

const firstLine = (value) => (typeof value === 'string' ? value.split(/\r\n|\r|\n/).map((l) => l.trim()).find(Boolean) || '' : '');
/** What a dialog signature must quote to name the open request: the first line of the command, of the plan, or the first question (the contract of dialog-signatures.js, B5). */
const SIGNED = Object.freeze({
  Bash: (input) => oneLine(input.command),
  ExitPlanMode: (input) => firstLine(input.plan),
  AskUserQuestion: (input) => (Array.isArray(input.questions) && input.questions[0] ? firstLine(input.questions[0].question) : ''),
});

/**
 * The other positive identity: a matched dialog signature (read from the screen at this moment) that names the same tool and quotes the same request
 * as the unresolved call: `{ tool, request, options }`. No signature exists until route D is built, so this is false today. O(length of the first line).
 */
function signatureConfirms(signature, call) {
  if (!signature || typeof signature !== 'object' || !call || !Object.prototype.hasOwnProperty.call(SIGNED, call.name)) return false;
  const expected = SIGNED[call.name](call.input || {});
  return signature.tool === call.name && expected !== '' && signature.request === expected;
}

module.exports = { PLAN_LINE, OBSERVED_FROM, OBSERVED_BELOW, SITUATIONS, CONFIRMABLE, SIGNED, oneLine, classify, agrees, parseNeeds, needsConfirms, shapesObserved, signatureConfirms };
