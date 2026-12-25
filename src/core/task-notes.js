'use strict';
// The live state of background work (async agents and background shell commands), read from the transcript's own records (no `vscode`
// import). A launch result (`toolUseResult` with `backgroundTaskId`, or `isAsync` + `agentId`) names the task; later `<task-notification>`
// records, whatever their place in the file, carry its `<status>` and, when the CLI writes it, a `<usage>` tally. Shapes as in `tasks.js`.
// **[UNVERIFIED]** the layout of `<usage>` (three `name: number` lines) is read tolerantly: a figure that is not found is left out.

const MAX_TASK_ID = 128;
const TASK_ID = `([A-Za-z0-9_-]{1,${MAX_TASK_ID}})`;
/** Characters from the start of a block that hold its identity (ids, call, file, status, summary), and from its end that hold the usage figures; the report between them is never scanned. */
const NOTE_HEAD_CHARS = 3000;
const NOTE_TAIL_CHARS = 800;
const OPEN = '<task-notification>';
const CLOSE = '</task-notification>';
const IDS = new RegExp(`<task-id>${TASK_ID}</task-id>`, 'g');
const STATUS = /<status>([^<]{1,32})<\/status>/;
const TOOL_USE = new RegExp(`<tool-use-id>${TASK_ID}</tool-use-id>`);
const OUTPUT_FILE = /<output-file>([^<]{1,2000})<\/output-file>/;
const SUMMARY = /<summary>([^<]{1,2000})<\/summary>/;
const FIGURES = [['tokens', /(?:subagent_tokens|total_tokens)\D{1,4}(\d{1,12})/], ['tools', /tool_uses\D{1,4}(\d{1,9})/], ['ms', /duration_ms\D{1,4}(\d{1,12})/]];
const LAUNCH_SHELL = new RegExp(`"backgroundTaskId":"${TASK_ID}"`);
const LAUNCH_AGENT = new RegExp(`"agentId":"${TASK_ID}"`);
const TASK_ID_ONLY = new RegExp(`^${TASK_ID}$`);

/** Statuses after which a task no longer runs, and the row state each gives (any other status keeps it running). */
const END_STATE = Object.freeze({ completed: 'done', failed: 'failed', killed: 'stopped', stopped: 'stopped' });

/**
 * `{ id, status, tokens?, tools?, ms? }` for each task named by each `<task-notification>` block in the raw JSON text of one record (with
 * `detail`: also `toolUseId`, `outputFile`, `summary`; with `unclosed`: also a block whose closing tag is missing, for a line that was cut at the read limit). THE ONE PARSER of notifications (the transcript index, the pending-work guard and the
 * Agents popup all use it). A block is read from its opening tag to its closing tag whatever its length: the agent's whole report sits between
 * them, and a size-bounded pattern missed every long report and left a finished agent "running" for ever. A block can name several tasks that
 * share one status ("3 background agents didn't finish before the previous session ended"): each gets a note, and only a block with one task
 * carries a call, a file and figures. Only the first NOTE_HEAD_CHARS and the last NOTE_TAIL_CHARS of a block are examined. O(length), one pass.
 */
function notificationsOf(text, { detail = false, unclosed = false } = {}) {
  const out = [];
  for (let from = 0; ;) {
    const open = text.indexOf(OPEN, from);
    if (open < 0) break;
    const close = text.indexOf(CLOSE, open);
    // A block that never closes is a record cut off (a half-written last line): left out, unless the caller reads lines that may be truncated.
    if (close < 0 && !unclosed) break;
    const end = close < 0 ? Math.min(text.length, open + NOTE_HEAD_CHARS + NOTE_TAIL_CHARS) : close;
    from = end + 1;
    // The identity tags come before the report: the head stops at `<result>`, so tags the agent wrote into its report are never read.
    let head = text.slice(open, Math.min(end, open + NOTE_HEAD_CHARS));
    const report = head.indexOf('<result>');
    if (report >= 0) head = head.slice(0, report);
    const status = STATUS.exec(head);
    const ids = [...head.matchAll(IDS)].map((m) => m[1]);
    if (!ids.length || !status) continue;
    const single = ids.length === 1;
    const tail = single ? text.slice(Math.max(open, end - NOTE_TAIL_CHARS), end) : '';
    const use = single && detail ? TOOL_USE.exec(head) : null;
    const file = single && detail ? OUTPUT_FILE.exec(head) : null;
    const summary = detail ? SUMMARY.exec(head) : null;
    for (const id of ids) {
      const note = { id, status: status[1].trim() };
      if (use) note.toolUseId = use[1];
      if (file) note.outputFile = file[1];
      if (summary) note.summary = summary[1];
      if (single) {
        for (const [name, re] of FIGURES) {
          const found = re.exec(tail);
          if (found) note[name] = Number(found[1]);
        }
      }
      out.push(note);
    }
  }
  return out;
}

/** A Monitor's own expiry notice as the whole `<event>` (CLI 2.1.3xx, seen 2026-12-25): `[Monitor expired after 25m with 8 events delivered. …]`. */
const MONITOR_EXPIRED = /<event>\[Monitor expired after (?:\d{1,6}[dhms] ?){1,4}with (?:no|\d{1,9}) events? delivered\.[^\]<]{0,300}\]<\/event>/;

/**
 * The task ids of the Monitor expiry notices in the raw text of one record: a closed block that names one task, has no `<status>` and
 * whose event is the expiry notice. Such a notice is no end on its own (a watched command can print the same line): `expiryOf` in
 * `agents-ledger.js` accepts it only at or after the Monitor's deadline. O(length), one pass.
 */
function monitorExpiriesOf(text) {
  const out = [];
  for (let from = 0; ;) {
    const open = text.indexOf(OPEN, from);
    if (open < 0) break;
    const close = text.indexOf(CLOSE, open);
    if (close < 0) break;
    from = close + 1;
    const head = text.slice(open, Math.min(close, open + NOTE_HEAD_CHARS));
    const ids = [...head.matchAll(IDS)];
    if (ids.length === 1 && !STATUS.test(head) && MONITOR_EXPIRED.test(head)) out.push(ids[0][1]);
  }
  return out;
}

/** The task id a launch result record names (raw JSON text), or undefined. */
function launchOf(text) {
  const shell = LAUNCH_SHELL.exec(text);
  if (shell) return shell[1];
  const agent = text.includes('"isAsync":true') || text.includes('"async_launched"') ? LAUNCH_AGENT.exec(text) : null;
  return agent ? agent[1] : undefined;
}

/** The task id of a parsed `toolUseResult` object (the launch of a background command or async agent), or undefined. */
function taskIdOf(result) {
  if (!result || typeof result !== 'object') return undefined;
  const id = typeof result.backgroundTaskId === 'string' ? result.backgroundTaskId : result.isAsync === true ? result.agentId : undefined;
  return typeof id === 'string' && TASK_ID_ONLY.test(id) ? id : undefined;
}

module.exports = { notificationsOf, monitorExpiriesOf, launchOf, taskIdOf, END_STATE };
