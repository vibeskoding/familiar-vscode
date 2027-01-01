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
/** Text that opens with a tag is markup the CLI or another agent wrote (a command, a task notification, a teammate or hook message), not typed. */
const TAG_TEXT = /^\s*<[A-Za-z]/;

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

/** A user or assistant record of the main conversation that moves it on: a later one makes an earlier error stale. */
function movesOn(record) {
  if (!isObject(record) || record.isSidechain === true) return false;
  if (record.type === 'assistant') return record.isApiErrorMessage !== true;
  return record.type === 'user' && record.isMeta !== true && record.isCompactSummary !== true;
}

/** The text of `record` when the user typed it, else undefined (injected by the CLI, a hook or another agent, or not plain text). */
function typedText(record) {
  if (record.rowSource === 'harness' || record.promptSource === 'system') return undefined;
  if (isObject(record.origin) && record.origin.kind !== 'human') return undefined;
  const body = plainText(record);
  return body !== undefined && body.trim() && !TAG_TEXT.test(body) ? body : undefined;
}

/** The text of the typed message that failed: the last real user record before index `at`, when the user typed it. */
function failedPrompt(records, at) {
  for (let j = at - 1; j >= 0; j -= 1) {
    const before = records[j];
    if (!isObject(before) || before.type !== 'user' || before.isMeta === true || before.isSidechain === true || before.isCompactSummary === true) continue;
    return typedText(before);
  }
  return undefined;
}

const keyOf = (record, i) => String(record.uuid || `${record.timestamp || ''}#${i}`);

/**
 * The "Prompt is too long" error that is still the last word of the main conversation: `{ key, text, prompt, cliTried, notCompactable, boundaryAfter }`,
 * or undefined. An error followed by a later user record or a real reply is history (an old session opened again): nothing is done about it.
 * A compaction boundary after it (the CLI's own retry) sets `boundaryAfter`.
 */
function findTooLong(records) {
  let boundaryAfter = false;
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (isTooLong(record) && record.isSidechain !== true) {
      const text = plainText(record);
      return {
        key: keyOf(record, i), text, prompt: failedPrompt(records, i),
        cliTried: CLI_TRIED.test(text), notCompactable: NOT_COMPACTABLE.test(text), boundaryAfter,
      };
    }
    if (isBoundary(record)) boundaryAfter = true;
    if (movesOn(record)) return undefined;
  }
  return undefined;
}

/** The uuid of the first compaction boundary after the error record `key`, else undefined: the compaction that answered that error. */
function boundaryAfterError(records, key) {
  let seen = false;
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    if (!seen) seen = isTooLong(record) && keyOf(record, i) === key;
    else if (isBoundary(record)) return typeof record.uuid === 'string' ? record.uuid : undefined;
  }
  return undefined;
}

const initial = () => Object.freeze({ phase: 'idle', handled: '', seen: '', seenAt: 0, sentAt: 0, baseline: '', idleSince: 0, queued: false });

/** The state after the host itself sent a compaction (the ring, the menu, a typed `/compact`): the machine then watches for its boundary. */
function compactionSent(state, records, now) {
  const error = findTooLong(records);
  return { ...state, phase: 'compacting', sentAt: now, baseline: lastBoundaryKey(records), idleSince: 0, queued: false, handled: error ? error.key : state.handled };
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
    // A command typed during a turn is taken when that turn ends: from the first idle read on, what runs is the compaction.
    state = { ...state, queued: false };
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
    effects: [{ type: 'compact', prompt: error.prompt, key: error.key }],
  };
}

module.exports = { failedPrompt, movesOn, keyOf, DEFAULT_DELAY_MS, initial, step, compactionSent, findTooLong, boundaryAfterError, lastBoundaryKey, plainText };
