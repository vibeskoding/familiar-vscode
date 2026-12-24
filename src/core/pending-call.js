'use strict';
// The one tool call of a session that has no result yet, read from the tail of its transcript (no `vscode` import; plan E5b route K, B2).
// It is one of three independent signals that a prompt is open (with the agents row and the job file) and the identity the answer gateway
// compares right before a key is written: the call id and a fingerprint of its tool name and input. The transcript is the CLI's own,
// undocumented format: every field is read defensively and a record that does not fit is skipped.
const crypto = require('crypto');
const hook = require('./hook-protocol');

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** `value` as JSON with the keys of every object sorted, so equal inputs give equal text whatever their key order. O(size). */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  const text = JSON.stringify(value);
  return text === undefined ? 'null' : text;
}

/** The sha256 (hex) of a call's tool name and input. The hook route can compute the same value from its request, so both routes name a call alike. O(size of the input). */
function fingerprint(name, input) {
  return crypto.createHash('sha256').update(canonical({ name, input })).digest('hex');
}

/** The record types that are the conversation itself; other types (request snapshots such as `api-request-blob`) repeat old messages and prove nothing. */
const CONVERSATION = new Set(['assistant', 'user']);

/** The content blocks of a conversation record's message, or an empty list. In the session's own file a sidechain record is skipped; `side` reads a sub-agent's file, where every record is one. */
function blocksOf(record, side = false) {
  if (!isObject(record) || !CONVERSATION.has(record.type) || (!side && record.isSidechain === true) || !isObject(record.message) || !Array.isArray(record.message.content)) return [];
  return record.message.content.filter(isObject);
}

/** Every `tool_use` of a transcript tail with no `tool_result` after it, in order, each with its card `kind` and `fingerprint`. `side` as in `blocksOf`. O(records + size of the open inputs). */
function openCalls(records, { side = false } = {}) {
  const open = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    for (const block of blocksOf(record, side)) {
      if (block.type === 'tool_use' && typeof block.id === 'string' && block.id && typeof block.name === 'string' && block.name) {
        open.set(block.id, { id: block.id, name: block.name, input: isObject(block.input) ? block.input : {} });
      } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        open.delete(block.tool_use_id);
      }
    }
  }
  return [...open.values()].map((call) => ({ ...call, kind: hook.kindOf(call.name), fingerprint: fingerprint(call.name, call.input) }));
}

/**
 * The unresolved call of a transcript tail: `{ id, name, input, kind, fingerprint }` when exactly one `tool_use` has no `tool_result` after it;
 * `{ ambiguous: true, count }` when several do (parallel calls: no key may be derived from a guess); undefined when none. `kind` is the
 * card kind (`permission`, `question`, `plan`). A tail read may start in the middle of a line, which is skipped by the parser, and a call
 * always precedes its result, so a call in the tail has its result in the tail too. One pass, O(records + size of the one input).
 */
function pendingCall(records) {
  const open = openCalls(records);
  if (open.length === 0) return undefined;
  return open.length > 1 ? { ambiguous: true, count: open.length } : open[0];
}

/** True when a `tool_result` for call `id` is in `records`: positive proof that the call was answered (a failed read of the tail is never proof). O(records). */
function hasResult(records, id, { side = false } = {}) {
  return (Array.isArray(records) ? records : []).some((record) => blocksOf(record, side).some((b) => b.type === 'tool_result' && b.tool_use_id === id));
}

/** True when `current` (a `pendingCall` result) is the call a card was drawn for: same id and same fingerprint, and not ambiguous. */
const sameCall = (current, card) => Boolean(current) && current.ambiguous !== true && Boolean(card)
  && current.id === card.callId && current.fingerprint === card.fingerprint;

module.exports = { blocksOf, canonical, fingerprint, openCalls, pendingCall, hasResult, sameCall };
