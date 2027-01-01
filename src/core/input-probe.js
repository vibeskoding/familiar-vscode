'use strict';
// What the composer needs to know from the tail of a session's transcript (no `vscode` import): whether a message arrived, whether a
// restored draft may still sit in the prompt (finding S2, Ctrl+U before a paste), and the session's mode, model, effort and context use.
// The transcript is the CLI's own, undocumented format: every field is read defensively and a record that does not fit is skipped.
const cacheClock = require('./cache-clock');
const { PASTE_TAG } = require('./message-images');
const { isMidTurnMessage, contentOf } = require('./queued-command');

const COMMAND_PREFIXES = ['<command-name>', '<local-command-stdout>', '<local-command-stderr>', '<local-command-caveat>', '<bash-stdout>', '<bash-stderr>'];
/** A shell command (typed with a leading !) is recorded as a user record `<bash-input> cmd</bash-input>`, then `<bash-stdout>…</bash-stdout><bash-stderr>…</bash-stderr>` (observed 2026-12-22). */
const SHELL_INPUT = '<bash-input>';
const INTERRUPT_PREFIX = '[Request interrupted by user';

/** The records of a transcript tail, in file order. The first line may be cut by the read and any line may be garbage: both are skipped. O(length). */
function parseTail(text) {
  const records = [];
  for (const line of String(text).split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const record = JSON.parse(line);
      if (record && typeof record === 'object') records.push(record);
    } catch {
      // A cut or damaged line.
    }
  }
  return records;
}

/** The text of a user record's content (a string, or the text blocks of an array); '' when it holds a tool result or anything else. */
function userText(record) {
  const content = contentOf(record);
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || content.some((b) => b && b.type === 'tool_result')) return '';
  return content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
}

/** True for a user record whose content is a picture and nothing typed (an image-only message); a tool result that carries a picture is not one. */
function pictureOnly(record) {
  const content = record.message && record.message.content;
  return Array.isArray(content) && !content.some((b) => b && b.type === 'tool_result') && content.some((b) => b && b.type === 'image');
}

/**
 * What kind of input a record is: `prompt` (typed by someone), `command` (a slash command's own record: a user record, or the `local_command`
 * system record the CLI writes for a command that runs locally, such as /context, observed 2026-12-22), `interrupt` (a stop), or undefined.
 */
function inputKind(record) {
  if (record && record.type === 'system' && record.subtype === 'local_command') return String(record.content || '').startsWith('<command-name>') ? 'command' : undefined;
  if (isMidTurnMessage(record)) return record.isSidechain ? undefined : 'prompt';
  if (!record || record.type !== 'user' || record.isSidechain || record.isMeta) return undefined;
  const text = userText(record);
  if (!text) return pictureOnly(record) && record.rowSource !== 'harness' && !isMachineInput(record) ? 'prompt' : undefined;
  if (text.startsWith(INTERRUPT_PREFIX)) return 'interrupt';
  if (text.startsWith(SHELL_INPUT)) return 'command';
  if (COMMAND_PREFIXES.some((p) => text.startsWith(p))) return text.startsWith('<command-name>') ? 'command' : undefined;
  return record.rowSource === 'harness' || isMachineInput(record) ? undefined : 'prompt';
}

/** An image mention line the panel adds under a message that has pictures (`@/path/paste-….png`, quoted when the path has a space). */
const IMAGE_LINE = /^\s*@(?:"[^"]+"|\S+)\.(?:png|jpe?g|gif|webp)"?\s*$/i;

/**
 * What a message says, for matching a record with the bubble that was drawn for it: the picture tokens, the image mention lines and the lines the CLI
 * wraps a long paste in taken out, white space folded, so a message the CLI trimmed or re-flowed still matches. '' when nothing typed is left (a picture-only message). O(length).
 */
function matchKey(text) {
  return String(text).replace(/\[Image #\d+\]/g, '').split('\n').filter((l) => !IMAGE_LINE.test(l) && !PASTE_TAG.test(l.trimEnd())).join('\n').replace(/\s+/g, ' ').trim();
}

/** A user record the CLI wrote itself, such as a task notification (observed 2026-12-23): nobody typed it. A typed record may carry neither field. */
const isMachineInput = (record) => Boolean(record.origin && record.origin.kind && record.origin.kind !== 'human') || record.promptSource === 'system';

/** What a slash or shell command says, as it is typed (`/name args`, `!cmd`), from the CLI's record of it; '' when the record names none. O(length). */
function commandSays(record) {
  const text = record.type === 'system' ? String(record.content || '') : userText(record);
  const shell = /<bash-input>([\s\S]*?)<\/bash-input>/.exec(text);
  if (shell) return `!${matchKey(shell[1])}`;
  const name = /<command-name>\/?([^<]*)<\/command-name>/.exec(text);
  if (!name) return '';
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text);
  return matchKey(`/${name[1]} ${args ? args[1] : ''}`);
}

/** True for the record a message typed while the agent works leaves: the CLI's own queue entry (undocumented; the user record follows later). */
const isQueueEntry = (record) => record.type === 'queue-operation' && record.operation === 'enqueue';

/**
 * What a queue entry of the CLI holds, as matchKey folds it, or undefined for any other record. The CLI writes one for a typed input it holds
 * behind a turn, a slash command included (`content` is the text as typed: seen for /compact and skill commands, CLI 2.1.357, 2026-12-25).
 */
const queuedText = (record) => (record && isQueueEntry(record) && typeof record.content === 'string' ? matchKey(record.content) : undefined);

/**
 * Number of prompt, command and queue records with a timestamp at or after `sinceMs`: a message sent then has arrived when this is above
 * 0. With `{ queued: false }` the queue entries do not count (a message sent while idle must show as a real user record). O(n).
 */
function inputsSince(records, sinceMs, { queued = true } = {}) {
  let count = 0;
  for (const record of records) {
    const kind = inputKind(record);
    const counts = kind === 'prompt' || kind === 'command' || (queued && isQueueEntry(record));
    if (counts && Date.parse(record.timestamp) >= sinceMs) count += 1;
  }
  return count;
}

/** True when a stop (Esc) has been written to the transcript at or after `sinceMs`. */
function interruptedSince(records, sinceMs) {
  return records.some((r) => inputKind(r) === 'interrupt' && Date.parse(r.timestamp) >= sinceMs);
}

/** True for the reply that ends a turn: one that stopped for another reason than to call a tool. */
const endsTurn = (record) => cacheClock.isReply(record) && Boolean(record.message) && typeof record.message.stop_reason === 'string' && record.message.stop_reason !== 'tool_use';

/** True when the end of a turn, by its last reply or a stop, has been written at or after `sinceMs`. O(n). */
const turnEndedSince = (records, sinceMs) => records.some((r) => (endsTurn(r) || inputKind(r) === 'interrupt') && Date.parse(r.timestamp) >= sinceMs);

/**
 * True when the last prompt has no reply and no interrupt marker after it: a stop before the first token restores the prompt text into
 * the box, so the next paste would be glued to it (finding S2). Then the panel sends Ctrl+U first. O(n), one backward scan.
 */
function draftMayRemain(records, { nowMs, minAgeMs = 0 } = {}) {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    // A message taken mid-turn went into the running turn: it is no draft in the box.
    if (record.type === 'attachment') continue;
    if (record.type === 'assistant' && cacheClock.isReply(record)) return false;
    const kind = inputKind(record);
    if (kind === 'interrupt' || kind === 'command') return false;
    if (kind === 'prompt') return nowMs === undefined || nowMs - Date.parse(record.timestamp) >= minAgeMs;
  }
  return false;
}

/** The text of the newest typed prompt, or undefined: what a stop before the first token puts back into the box. O(n), one backward scan. */
function lastPrompt(records) {
  const record = records.findLast((r) => inputKind(r) === 'prompt');
  return record && userText(record);
}

/** The last value of `pick(record)` over the records that give one, scanning from the end. */
function lastOf(records, pick) {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const value = pick(records[i]);
    if (value !== undefined) return value;
  }
  return undefined;
}

/** Tokens the last request read or wrote: what the context holds now (input, cache reads and cache writes of the newest main-thread reply). */
function contextTokens(record) {
  if (!cacheClock.isReply(record)) return undefined;
  const usage = (record.message && record.message.usage) || {};
  const { read, write5m, write1h } = cacheClock.usageOf(record);
  const total = (Number.isInteger(usage.input_tokens) ? usage.input_tokens : 0) + read + write5m + write1h;
  return total > 0 ? total : undefined;
}

/** The mode of the newest prompt written at or after `sinceMs`, or undefined: the only record that proves a mode change, because the mode is written with a prompt. */
function modeSince(records, sinceMs) {
  return lastOf(records, (r) => (r.type === 'user' && typeof r.permissionMode === 'string' && Date.parse(r.timestamp) >= sinceMs ? r.permissionMode : undefined));
}

/** The text a local command printed (`<local-command-stdout>...</local-command-stdout>`, as a user record or a `local_command` system record), or undefined. */
function commandOutput(record) {
  if (!record || record.isSidechain) return undefined;
  const text = record.type === 'system' && record.subtype === 'local_command' ? String(record.content || '') : record.type === 'user' ? userText(record) : '';
  const found = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(text);
  return found ? found[1] : undefined;
}

const SET_MODEL = /^Set model to `([^`]+)`/;
const SET_EFFORT = /^Set effort level to (low|medium|high|xhigh|max)\b/;
const ULTRACODE = /^Ultracode (on|off)\b/;

/**
 * A switch the CLI confirmed in the transcript, so the footer follows a change made in the terminal before the next reply carries it:
 * `{ model }` (the name or id the CLI printed), `{ effort }`, `{ ultracode }`, or undefined. The pattern of each line was observed on CLI 2.1.348
 * (2026-12-22, spikes in .cache/20261222_ui-model/logs-*.txt).
 */
function switchOf(record) {
  const out = commandOutput(record);
  if (out === undefined) return undefined;
  const model = SET_MODEL.exec(out);
  if (model) return { model: model[1] };
  const effort = SET_EFFORT.exec(out);
  if (effort) return { effort: effort[1] };
  const ultra = ULTRACODE.exec(out);
  return ultra ? { ultracode: ultra[1] === 'on' } : undefined;
}

/** The newest value of `key` among the replies (`fromReply`) and the confirmed switches, whichever was written last. */
function latestOf(records, key, fromReply) {
  return lastOf(records, (r) => {
    if (cacheClock.isReply(r)) return fromReply(r);
    const change = switchOf(r);
    return change && change[key] !== undefined ? change[key] : undefined;
  });
}

/** The CLI's own line for a level it set, as drawn on the screen (CLI 2.1.357): indented, with or without the result corner. */
const EFFORT_LINE = /^\s+(?:⎿\s*)?Set effort level to (low|medium|high|xhigh|max) \((?:saved as your default|this session only)/;

/** The level of the newest such line on the screen rows, or undefined. O(rows). */
function effortOnScreen(rows) {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const found = EFFORT_LINE.exec(rows[i].text);
    if (found) return found[1];
  }
  return undefined;
}

/**
 * True when the transcript tells the effort of a time after `at`: a switch of the effort or the model written since, or a reply of a turn that
 * began since. A reply of the turn that was already running at `at` is no news: its request left with the old level. O(n).
 */
function effortToldSince(records, at) {
  let turnAt;
  return records.some((record) => {
    if (inputKind(record) === 'prompt') turnAt = Date.parse(record.timestamp);
    if (cacheClock.isReply(record)) return typeof record.effort === 'string' && turnAt >= at;
    const change = switchOf(record);
    return Boolean(change && (change.effort || change.model) && Date.parse(record.timestamp) >= at);
  });
}

/**
 * The session facts the footer shows, from transcript records: `{ mode, model, effort, ultracode, contextTokens }`, each undefined when the tail has
 * none. The mode is the last `permission-mode` record; the model and effort are the newest of the last main-thread reply and the last switch the
 * CLI confirmed (`/model`, `/effort`), so a change made in the terminal shows at once; ultracode is the last confirmed switch. `set`
 * (`{ effort, at }`) is a level the panel saw the CLI take without a record: it stands until the transcript tells something newer. O(n).
 */
function sessionInfo(records, set) {
  const told = () => latestOf(records, 'effort', (r) => (typeof r.effort === 'string' ? r.effort : undefined));
  return {
    // The mode is on the `permission-mode` records and on every prompt; it appears in the transcript only when one of them is written, not when Shift+Tab is pressed.
    mode: lastOf(records, (r) => ((r.type === 'permission-mode' || r.type === 'user') && typeof r.permissionMode === 'string' ? r.permissionMode : undefined)),
    model: latestOf(records, 'model', (r) => (r.message && typeof r.message.model === 'string' ? r.message.model : undefined)),
    effort: set && !effortToldSince(records, set.at) ? set.effort : told(),
    ultracode: lastOf(records, (r) => { const change = switchOf(r); return change && change.ultracode !== undefined ? change.ultracode : undefined; }),
    contextTokens: lastOf(records, contextTokens),
  };
}

module.exports = { matchKey, commandSays, queuedText, commandOutput, switchOf, modeSince, parseTail, userText, inputKind, inputsSince, interruptedSince, turnEndedSince, draftMayRemain, lastPrompt, sessionInfo, effortOnScreen, effortToldSince };
