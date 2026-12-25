'use strict';
// Which request a waiting session is asking about (no `vscode` import). One open call and a row that agrees: that call. Anything else is not
// an identity: the card then shows what is open and why it has no button. O(calls x size of their inputs).
const hint = require('./waiting-hint');

/** A command with its line breaks as spaces, as the CLI's `needs` line shows it. Used only to choose what to SHOW, never to offer a key. */
const flat = (text) => String(text).replace(/[\r\n]+/g, ' ').trim();

function shownInNeeds(call, needs) {
  const parsed = hint.parseNeeds(needs);
  const entry = hint.CONFIRMABLE[call.name];
  if (!parsed || !entry || parsed.label !== entry.label) return false;
  const input = call.input || {};
  return flat(input.command || input.file_path || input.url || '') === flat(parsed.rest);
}

/**
 * `{ call }` when exactly one call is open, every file was read and the row's situation fits its kind: the only case that may get keys.
 * Else `{ call?, calls, why }`: `call` is the one the CLI's own line names (shown without a button), `calls` what is open, and `why` is
 * `several`, `unreadable` or `dialog` (a sandbox, trust or other prompt a card cannot answer). With `narrowed` (the hook's evidence points
 * at the first of several calls) that call is shown with the reason `several`, so no key is offered.
 */
function pick({ situation, calls, complete, needs, narrowed = false }) {
  const dialog = situation !== 'permission' && situation !== 'question';
  const named = calls.filter((call) => shownInNeeds(call, needs));
  // `narrowed`: several calls are open and the hook's evidence points at the first (hook-asked.js). The CLI's own line wins when it names one;
  // either is shown, never answered from here (the screen decides that, answer-gateway.js).
  if (!dialog && narrowed && calls.length > 1) {
    const call = named.length === 1 ? named[0] : calls[0];
    if (hint.agrees(situation, call.kind)) return { call, calls, why: 'several' };
  }
  if (!dialog && complete && calls.length === 1 && hint.agrees(situation, calls[0].kind)) return { call: calls[0], calls };
  let why = 'unreadable';
  if (dialog) why = 'dialog';
  else if (calls.length > 1) why = 'several';
  return { call: named.length === 1 ? named[0] : undefined, calls, why };
}

module.exports = { pick, shownInNeeds };
