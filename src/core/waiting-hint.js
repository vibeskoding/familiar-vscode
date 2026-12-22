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

const NEEDS = /^approve (\S+)(?::|$)/;

/**
 * The job file's `needs` line as `{ verb, tool }` for the one shape observed (`approve Bash: echo hi`), `{}` for any other text, or undefined
 * when there is none. The text after the colon is the first line of the command and is never read. O(length of the first token).
 */
function parseNeeds(needs) {
  if (!isText(needs)) return undefined;
  const m = NEEDS.exec(needs.trimStart());
  return m ? { verb: 'approve', tool: m[1] } : {};
}

/**
 * The job-file check of the pre-flight (step 4): true when there is no `needs`, or when the call is a tool permission and the line says
 * `approve <the call's tool>`. A line of another shape fails a permission check (fail closed; the card then reads "not confirmed"). For a
 * question or a plan the line's shape was not observed, so it is not used. O(1).
 */
function needsAgrees(needs, call) {
  const parsed = parseNeeds(needs);
  if (!parsed || !call || call.kind !== 'permission') return true;
  return parsed.verb === 'approve' && parsed.tool === call.name;
}

module.exports = { SITUATIONS, classify, agrees, parseNeeds, needsAgrees };
