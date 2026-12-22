'use strict';
// The messages of the side question popup (no `vscode` import), merged by `panel-protocol.js` into the one INBOUND and OUTBOUND tables.
// The page sends a question or a button press; the host owns the exchanges, the session and the process that answers. The page never
// names a session. One host message, `sq.state`, carries everything the popup draws, so a rebuilt page is current after one message.

/** An id is a counter of one session's exchanges. */
const ID = { int: [0, 1000000000] };
/** The text of a question, an answer or a failure cause: a wire bound against a corrupt message, far above any context window (the same as a transcript clip: 64 Mi characters). Nothing is refused for its length (FC-CGP-06). */
const MAX_TEXT_CHARS = 67108864;
/** The exchanges of one `sq.state`: a wire bound against a corrupt message, the same as the transcript's list bound. */
const MAX_ITEMS = 10000000;
const REASONS = Object.freeze(['readonly', 'offline']);
const ANNOUNCE = Object.freeze(['ok', 'fail']);

const EXCHANGE = { id: ID, q: { string: MAX_TEXT_CHARS }, a: { nullable: { string: MAX_TEXT_CHARS } }, err: { nullable: { string: MAX_TEXT_CHARS } } };

const INBOUND = Object.freeze({
  'sq.open': {},
  'sq.ask': { text: { string: MAX_TEXT_CHARS } },
  'sq.retry': { id: ID },
  'sq.copy': { id: ID },
  'sq.clear': {},
  'sq.close': {},
  'sq.undo': {},
});

const OUTBOUND = Object.freeze({
  'sq.state': {
    open: 'boolean',
    items: { array: { shape: EXCHANGE }, max: MAX_ITEMS },
    pending: { nullable: { shape: { id: ID, q: { string: MAX_TEXT_CHARS } } } },
    reason: { nullable: { enum: REASONS } },
    undo: 'boolean',
    announce: { optional: { enum: ANNOUNCE } },
  },
});

module.exports = { INBOUND, OUTBOUND, REASONS, ANNOUNCE, MAX_TEXT_CHARS };
