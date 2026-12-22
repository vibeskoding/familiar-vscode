'use strict';
// The live state of background work (async agents and background shell commands), read from the transcript's own records (no `vscode`
// import). A launch result (`toolUseResult` with `backgroundTaskId`, or `isAsync` + `agentId`) names the task; later `<task-notification>`
// records, whatever their place in the file, carry its `<status>` and, when the CLI writes it, a `<usage>` tally. Shapes as in `tasks.js`.
// **[UNVERIFIED]** the layout of `<usage>` (three `name: number` lines) is read tolerantly: a figure that is not found is left out.

const MAX_TASK_ID = 128;
/** Characters of one notification read; the bound keeps the scan linear. */
const MAX_NOTE_CHARS = 4000;
const TASK_ID = `([A-Za-z0-9_-]{1,${MAX_TASK_ID}})`;
const NOTE_BLOCK = new RegExp(`<task-notification>([\\s\\S]{0,${MAX_NOTE_CHARS}}?)</task-notification>`, 'g');
const STATUS = /<status>([^<]{1,32})<\/status>/;
const ID = new RegExp(`<task-id>${TASK_ID}</task-id>`);
const FIGURES = [['tokens', /(?:subagent_tokens|total_tokens)\D{1,4}(\d{1,12})/], ['tools', /tool_uses\D{1,4}(\d{1,9})/], ['ms', /duration_ms\D{1,4}(\d{1,12})/]];
const LAUNCH_SHELL = new RegExp(`"backgroundTaskId":"${TASK_ID}"`);
const LAUNCH_AGENT = new RegExp(`"agentId":"${TASK_ID}"`);
const TASK_ID_ONLY = new RegExp(`^${TASK_ID}$`);

/** Statuses after which a task no longer runs, and the row state each gives (any other status keeps it running). */
const END_STATE = Object.freeze({ completed: 'done', failed: 'failed', killed: 'stopped', stopped: 'stopped' });

/** `{ id, status, tokens?, tools?, ms? }` for each notification in the raw JSON text of one record. O(length). */
function notificationsOf(text) {
  const out = [];
  for (const [, body] of text.matchAll(NOTE_BLOCK)) {
    const id = ID.exec(body);
    const status = STATUS.exec(body);
    if (!id || !status) continue;
    const note = { id: id[1], status: status[1] };
    for (const [name, re] of FIGURES) {
      const found = re.exec(body);
      if (found) note[name] = Number(found[1]);
    }
    out.push(note);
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

module.exports = { notificationsOf, launchOf, taskIdOf, END_STATE };
