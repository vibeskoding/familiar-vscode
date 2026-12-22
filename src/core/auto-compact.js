'use strict';
// Auto-compact on "Prompt is too long" (no `vscode` import; spike docs/chat-panel/spikes/compaction.md, 2026-12-22). A pure state machine the host
// drives on every transcript read: `step(state, view)` returns the next state and the effects to run. The rules:
//  - one error, one compaction: an error is handled once, whatever happens next (no loop);
//  - the CLI compacts and retries by itself when its auto-compact is on (docs, errors#prompt-is-too-long): Familiar waits `delayMs` for the
//    boundary the CLI writes, and adds nothing if it comes; an error that says `automatic compaction failed` or `single exchange` means the CLI
//    already tried or cannot: no second try, only the failure is reported;
//  - otherwise `/compact` is sent once and the failed message is queued again (text only, as a visible queued item the user can edit or cancel);
//  - while compacting, a boundary record that was not there before the send ends it; the session going idle with no boundary for `delayMs` is a failure.
// O(records) per step (one backward scan), O(1) extra space.

const DEFAULT_DELAY_MS = 2000;
const TOO_LONG = /^Prompt is too long/;
const CLI_TRIED = /automatic compaction failed/i;
const NOT_COMPACTABLE = /single exchange|not enough messages/i;
const COMMAND_TEXT = /^\s*<(command-name|command-message|local-command|bash-input|bash-stdout|task-notification|system-reminder)/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The text of a record's message when it is a string or only text blocks; undefined otherwise (an image, a tool result: not safe to send again). */
function plainText(record) {
  const content = isObject(record.message) ? record.message.content : undefined;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || !content.length) return undefined;
  const parts = [];
  for (const block of content) {
    if (!isObject(block) || block.type !== 'text' || typeof block.text !== 'string') return undefined;
    parts.push(block.text);
  }
  return parts.join('\n');
}

const isTooLong = (record) => isObject(record) && record.type === 'assistant' && record.isApiErrorMessage === true && TOO_LONG.test(plainText(record) || '');
const isBoundary = (record) => isObject(record) && record.type === 'system' && record.subtype === 'compact_boundary';

/** The key of the newest compact boundary (its uuid, else its timestamp, else its index), or '' when there is none. */
function lastBoundaryKey(records) {
  for (let i = records.length - 1; i >= 0; i -= 1) if (isBoundary(records[i])) return String(records[i].uuid || records[i].timestamp || `#${i}`);
  return '';
}

/**
 * The newest "Prompt is too long" error of the main thread: `{ key, text, cliTried, notCompactable, prompt }` or undefined. `prompt` is the text of the
 * user message that failed (the last real user record before the error) when it is plain text, else undefined. An error followed by a boundary
 * (the CLI compacted, or the user did) is not "the newest unhandled": it carries `boundaryAfter`.
 */
function findTooLong(records) {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (!isTooLong(record) || record.isSidechain === true) continue;
    const text = plainText(record);
    let prompt;
    for (let j = i - 1; j >= 0; j -= 1) {
      const before = records[j];
      if (!isObject(before) || before.type !== 'user' || before.isMeta === true || before.isSidechain === true || before.isCompactSummary === true) continue;
      const body = plainText(before);
      prompt = body !== undefined && body.trim() && !COMMAND_TEXT.test(body) ? body : undefined;
      break;
    }
    return {
      key: String(record.uuid || `${record.timestamp || ''}#${i}`), text, prompt,
      cliTried: CLI_TRIED.test(text), notCompactable: NOT_COMPACTABLE.test(text),
      boundaryAfter: records.slice(i + 1).some(isBoundary),
    };
  }
  return undefined;
}

const initial = () => Object.freeze({ phase: 'idle', handled: '', seen: '', seenAt: 0, sentAt: 0, baseline: '', idleSince: 0 });

/** The state after the host itself sent a compaction (the ring, the menu, a typed `/compact`): the machine then watches for its boundary. */
function compactionSent(state, records, now) {
  const error = findTooLong(records);
  return { ...state, phase: 'compacting', sentAt: now, baseline: lastBoundaryKey(records), idleSince: 0, handled: error ? error.key : state.handled };
}

/**
 * One step. `view`: `{ records, working, enabled, now, delayMs }`. Returns `{ state, effects }`; an effect is one of
 * `{ type: 'wait', ms }` (look again in `ms`), `{ type: 'compact', prompt }` (send `/compact` once, then queue `prompt` when it is a string),
 * `{ type: 'done' }` (the compaction ended), `{ type: 'failed', reason }` (`cli` the CLI's own try failed, `single` nothing to compact, `again` the error
 * came back, `none` the session went idle with no boundary). `compacting` is true while the machine waits for a boundary.
 */
function step(state, { records, working, enabled, now, delayMs = DEFAULT_DELAY_MS }) {
  const effects = [];
  if (state.phase === 'compacting') {
    if (lastBoundaryKey(records) !== state.baseline) return { state: { ...state, phase: 'idle', idleSince: 0 }, effects: [{ type: 'done' }] };
    const error = findTooLong(records);
    if (error && error.key !== state.handled && !error.boundaryAfter) return { state: { ...state, phase: 'idle', handled: error.key, idleSince: 0 }, effects: [{ type: 'failed', reason: 'again' }] };
    if (working) return { state: { ...state, idleSince: 0 }, effects };
    const since = state.idleSince || now;
    if (now - since >= delayMs) return { state: { ...state, phase: 'idle', idleSince: 0 }, effects: [{ type: 'failed', reason: 'none' }] };
    return { state: { ...state, idleSince: since }, effects: [{ type: 'wait', ms: delayMs - (now - since) }] };
  }
  const error = findTooLong(records);
  if (!error || error.key === state.handled) return { state, effects };
  const handled = { ...state, handled: error.key };
  if (error.boundaryAfter) return { state: handled, effects };
  if (error.cliTried) return { state: handled, effects: [{ type: 'failed', reason: 'cli' }] };
  if (error.notCompactable) return { state: handled, effects: [{ type: 'failed', reason: 'single' }] };
  if (!enabled) return { state: handled, effects };
  if (state.seen !== error.key) return { state: { ...state, seen: error.key, seenAt: now }, effects: [{ type: 'wait', ms: delayMs }] };
  if (now - state.seenAt < delayMs) return { state, effects: [{ type: 'wait', ms: delayMs - (now - state.seenAt) }] };
  return {
    state: { ...handled, phase: 'compacting', sentAt: now, baseline: lastBoundaryKey(records), idleSince: 0 },
    effects: [{ type: 'compact', prompt: error.prompt }],
  };
}

module.exports = { DEFAULT_DELAY_MS, initial, step, compactionSent, findTooLong, lastBoundaryKey, plainText };
