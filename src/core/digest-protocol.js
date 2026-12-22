'use strict';
// The decision digest's part of the panel protocol (no `vscode` import), merged into the tables of panel-protocol.js. Every inbound payload is
// flat and carries no text: the page names an item by its key (`q:<id>` or `d:<n>`) and an option by its index, and the host rebuilds the
// text from the item it parsed itself (digest-text.js). A page that is compromised can therefore not send, quote or insert a sentence of its
// choosing through this path (spec 9.4, risk R-D1). The wire bounds below are ceilings for a runaway page, not product limits: they sit far above anything
// a person or an assistant writes (the same ceiling as the composer's message, composer-protocol.js), and nothing is cut to fit them.
/** Characters of a key on the wire (an id has no limit in the schema). */
const MAX_WIRE_CHARS = 2 ** 26;

/** Keys the page watches at once (the cards it draws); no product limit. */
const MAX_KEYS = 100000;
const MAX_OPTION = 2 ** 31 - 1;
/** Seen records a saved state may hold (a wire ceiling far above any session). */
const MAX_SEEN = 1e7;
const MAX_REV_CHARS = 128;
/** What a click asks for: send at once, or put the text in the composer (Shift). Omitted: the host reads `familiar.digest.answerMode`. */
const MODES = Object.freeze(['send', 'draft']);
const KEY = { string: MAX_WIRE_CHARS };
/** The revision a row was drawn from (`row.rev`: the id of the reply plus a fingerprint of the item). The host acts only when it is still the latest one: a click is bound to what the user read, not to the key. */
const REV = { string: MAX_REV_CHARS };
/** The delivery states of one row, besides those the transcript gives (open, answered, elsewhere, undone, seen, superseded). */
const LOCAL_STATES = Object.freeze(['sending', 'queued', 'failed']);
const STATES = Object.freeze(['open', 'sending', 'queued', 'answered', 'elsewhere', 'failed', 'undone', 'seen', 'superseded']);

/** Webview to host. */
const INBOUND = Object.freeze({
  // The keys of the inline cards the page has drawn (replaces the earlier set): the host answers with `digest.state` and keeps them current.
  'digest.watch': { keys: { array: KEY, max: MAX_KEYS } },
  // The dialog opened or closed: `digest.items` is pushed only while it is open.
  'digest.open': { open: 'boolean' },
  'digest.answer': { key: KEY, rev: REV, option: { int: [0, MAX_OPTION] }, mode: { optional: { enum: MODES } } },
  // Undo puts `undo #n` in the composer (owner decision Q-D2: two steps, the second is the user's Send).
  'digest.undo': { key: KEY, rev: REV },
  'digest.other': { key: KEY, rev: REV },
  // Explain sends the request to have the item explained (the host builds it); it marks nothing.
  'digest.explain': { key: KEY, rev: REV },
  'digest.seen': { key: KEY, rev: REV },
  'digest.retry': { key: KEY, rev: REV },
});

/**
 * Host to webview. A row is made by `digest-wire.js`; `rows` is opaque here (host to page only). A watched key the host does not know (once the transcript
 * is read) comes back as `{ key, state: 'missing' }`: the page then keeps the block as an ordinary code block and offers no button for it.
 */
const OUTBOUND = Object.freeze({
  'digest.counts': { waiting: { int: [0, 1e9] }, decided: { int: [0, 1e9] }, scanning: 'boolean', enabled: 'boolean' },
  'digest.state': { rows: { array: 'object', max: MAX_KEYS } },
  'digest.items': { rows: { array: 'object', max: 1e9 }, scanning: 'boolean' },
  // The Decisions row of the Commands menu was chosen: the page opens its dialog.
  'digest.show': {},
});

/** One Seen record of a saved state: `{ key, rev }`, or undefined. `rev` is the id of the reply that carried the revision. */
function cleanSeen(raw) {
  if (raw === null || typeof raw !== 'object' || typeof raw.key !== 'string' || raw.key.length > MAX_WIRE_CHARS || typeof raw.rev !== 'string' || raw.rev.length > 64) return undefined;
  return { key: raw.key, rev: raw.rev };
}

/** The `digest` key of a saved panel state, cleaned: `{ seen: [{ key, rev }] }` or undefined (Seen is local, per panel, decision Q-D4). O(size). */
function parseState(raw) {
  if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.seen)) return undefined;
  return { seen: raw.seen.slice(0, MAX_SEEN).map(cleanSeen).filter(Boolean) };
}

module.exports = { INBOUND, OUTBOUND, MODES, STATES, LOCAL_STATES, MAX_KEYS, MAX_OPTION, parseState };
