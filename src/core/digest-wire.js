'use strict';
// The row the page draws (no `vscode` import): an index row (digest-index.js) plus what only the host knows, the state of a send that is on its
// way and whether a click can send now. The page receives this and draws it; nothing in it is trusted as text to send: `sends` and `undoText`
// are for display ("Sends: O-4: yes"), and the page still names only a key and an index when it clicks (digest-protocol.js).
const text = require('./digest-text');

/** A row's `state` for the page: the transcript's state, except that an open question whose send is on its way shows that (`local.state`). */
function stateOf(row, local) {
  if (row.state !== 'open' || row.kind !== 'question' || !local) return row.state;
  return local.state === 'failed' ? 'failed' : local.state === 'queued' ? 'queued' : 'sending';
}

/**
 * `{ key, kind, id | n, text, options?, choice?, evidence?, undoable, tag?, section, state, answer?, at, msg, rev, sends?, undoText?, canSend, why? }` (`msg` is the id of the reply, `rev` names the revision: reply and item fingerprint).
 * `stale` (from the index) that a queued send of an older revision landed and the row stays open; `local` is the host's record of a send for this key (`{ state: 'sending' | 'queued' | 'sent' | 'failed' }`); `ctx` is `{ ok, why, asked? }`: whether the session takes a
 * message now and, when not, `waiting` or `ended`, and whether an explanation of this item is awaited. O(options).
 */
function wireRow(row, local, ctx) {
  const state = stateOf(row, local);
  const out = { key: row.key, kind: row.kind, text: row.text, section: row.section, state, at: row.at, msg: row.msg, rev: row.rev, undoable: row.kind === 'decision' ? row.undoable : false };
  if (row.kind === 'question') {
    out.id = row.id;
    out.options = row.options.map((o) => ({ label: o.label, rec: o.recommended, safe: o.safe }));
    out.sends = row.options.map((_, i) => text.answerText(row, i) || '');
  } else {
    out.n = row.n;
    if (row.choice !== undefined) out.choice = row.choice;
    if (row.evidence !== undefined) out.evidence = row.evidence;
    out.undoText = text.undoText(row) || '';
    out.undoable = Boolean(out.undoText);
  }
  if (row.source) out.tag = row.source;
  // A send made for an older revision of this item landed after it changed: the page says "This changed. Review it again." on the open row.
  if (row.stale) out.stale = true;
  if (row.answer) out.answer = row.answer.text;
  // An explanation was asked for and its reply is not there yet.
  if (ctx.asked) out.asked = true;
  out.canSend = row.kind === 'question' && row.state === 'open' && state === 'open' && ctx.ok;
  if (row.kind === 'question' && row.state === 'open' && !ctx.ok) out.why = ctx.why;
  return out;
}

module.exports = { wireRow, stateOf };
