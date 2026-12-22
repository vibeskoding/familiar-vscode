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

const NEEDS = /^approve (\S+)(?::[ \t]*(.*))?$/s;
/** The tools whose `needs` line has been observed: `approve Bash: <first line of the command>` (spikes/confirmations E1). Any other tool, and a tool that never prompts itself (Task, Agent), is never confirmed. */
const CONFIRMABLE = Object.freeze({ Bash: (input) => (typeof input.command === 'string' ? input.command.split(/\r\n|\r|\n/)[0].trim() : '') });

/**
 * The job file's `needs` line as `{ verb, tool, rest }` for the one shape observed (`approve Bash: echo hi`: `rest` is the text after the colon),
 * `{}` for any other text, or undefined when there is none. O(length).
 */
function parseNeeds(needs) {
  if (!isText(needs)) return undefined;
  const m = NEEDS.exec(needs.trim());
  return m ? { verb: 'approve', tool: m[1], rest: (m[2] || '').trim() } : {};
}

/**
 * Positive identity of the open prompt (the review finding of 2026-12-22): true only when the job file's `needs` line says `approve <tool>: <request>`
 * for a tool whose line was observed (CONFIRMABLE), the tool is the unresolved call's, and the text is the first line of that call's input. The job file
 * is the CLI's own account of the prompt that is open now, so a sub-agent's prompt (the open call is a Task), a tool that never prompts, a newer
 * prompt, a missing line or a line of another shape all give false, and nothing that grants is offered or written. O(length of the first line).
 */
function needsConfirms(needs, call) {
  const parsed = parseNeeds(needs);
  if (!parsed || parsed.verb !== 'approve' || !call || call.kind !== 'permission' || !Object.prototype.hasOwnProperty.call(CONFIRMABLE, call.name)) return false;
  const expected = CONFIRMABLE[call.name](call.input || {});
  return parsed.tool === call.name && expected !== '' && parsed.rest === expected;
}

const firstLine = (value) => (typeof value === 'string' ? value.split(/\r\n|\r|\n/).map((l) => l.trim()).find(Boolean) || '' : '');
/** What a dialog signature must quote to name the open request: the first line of the command, of the plan, or the first question (the contract of dialog-signatures.js, B5). */
const SIGNED = Object.freeze({
  ...CONFIRMABLE,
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

module.exports = { SITUATIONS, CONFIRMABLE, SIGNED, classify, agrees, parseNeeds, needsConfirms, signatureConfirms };
