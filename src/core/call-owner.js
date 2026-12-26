'use strict';
// Which of several identical calls a request is about (no `vscode` import). A request names no call, so equal requests of one thread are told
// apart by order: the CLI asks in the order the calls were made. A call that cannot be given to one request with certainty is given to none, and
// the card stays. Pure functions. Time O(requests x calls) over the equal requests of one thread, both a handful.

/** Another hook of the same prompt decides at most this long before ours has started. */
const EARLY_MS = 1000;
/** A request that was settled may have been noticed this much later than its call began. */
const NOTICED_MS = 500;

/** When the call was decided, as far as its records say: when it began (or a hook decided), else when it ended; undefined while nothing does. */
const decidedAt = (call) => (call.began === undefined ? call.ended : call.began);

/** The older open requests that cannot be about a call decided before `edge`: a settled one, and one per decided call that no request claimed, are left out. */
function olderOpen(older, over, edge) {
  const spare = [...over];
  return older.filter((prompt) => {
    if (prompt.settledAt < edge - NOTICED_MS) return false;
    const its = spare.findIndex((call) => decidedAt(call) >= prompt.since - EARLY_MS);
    if (its >= 0) spare.splice(its, 1);
    return its < 0;
  });
}

/**
 * The decided call that the request asked at `since` is about, or undefined. `prompts` are the equal requests of its thread, oldest first, the hooks of one
 * prompt as one (`HookAsked.promptsOf`: `{ since, hooks, callId?, settledAt? }`); `own` is the request's; `calls` are the calls with its tool and
 * input in the order of the file: `{ id, usedAt?, began?, ended? }`.
 */
function ownCall({ since, own, prompts, calls }) {
  const others = prompts.filter((prompt) => prompt !== own);
  const claimed = new Set(others.map((prompt) => prompt.callId));
  const edge = since - EARLY_MS;
  const free = calls.filter((call) => !claimed.has(call.id));
  // Decided long before the request, or over before it: another request's, or never asked.
  const before = (call) => decidedAt(call) < edge || (call.began === undefined && call.ended < since);
  const live = free.filter((call) => !before(call)).sort((a, b) => (a.usedAt === undefined || b.usedAt === undefined ? 0 : a.usedAt - b.usedAt));
  const open = others.filter((prompt) => prompt.callId === undefined);
  const older = olderOpen(open.filter((prompt) => prompt.since < own.since), free.filter(before), edge).length;
  const younger = open.filter((prompt) => prompt.since > own.since);

  // Two hooks that started together are one prompt, unless there is a call for each.
  if (own.hooks > 1 && live.length > 1 + older + younger.length && live.some((call) => decidedAt(call) === undefined)) return undefined;
  if (own.callId !== undefined) return live.find((call) => call.id === own.callId);

  const call = live[older];
  if (!call || decidedAt(call) === undefined) return undefined;
  // A request asked after the call was decided cannot be about it.
  const rivals = older + younger.filter((prompt) => prompt.since <= decidedAt(call)).length;
  const ordered = live.length > rivals && live.every((c) => c.usedAt !== undefined);
  return rivals === 0 || ordered ? call : undefined;
}

module.exports = { ownCall, decidedAt, EARLY_MS };
