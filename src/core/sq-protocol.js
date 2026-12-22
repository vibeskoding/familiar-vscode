'use strict';
// The messages of the side question popup (no `vscode` import), merged by `panel-protocol.js` into the one INBOUND and OUTBOUND tables.
// The page sends a question or a button press; the host owns the exchanges, the session and the process that answers. The page never
// names a session. One host message, `sq.state`, carries everything the popup draws, so a rebuilt page is current after one message.
const { MAX_EXCHANGES } = require('./side-question');

/** An id is a counter of one session's exchanges. */
const ID = { int: [0, 1000000000] };
/** A question as the page sends it: a sanity bound against a corrupt message; the 2,000 character rule is the host's (FC-SQ-04). */
const MAX_QUESTION_INPUT = 8192;
/** The text of an answer, a sanity bound against a corrupt message (the same as a transcript clip: 64 Mi characters). */
const MAX_ANSWER_CHARS = 67108864;
/** The cause shown in an error row. */
const MAX_REASON_CHARS = 300;
const REASONS = Object.freeze(['readonly', 'offline']);
const ANNOUNCE = Object.freeze(['ok', 'fail']);

const EXCHANGE = { id: ID, q: { string: MAX_QUESTION_INPUT }, a: { nullable: { string: MAX_ANSWER_CHARS } }, err: { nullable: { string: MAX_REASON_CHARS } } };

const INBOUND = Object.freeze({
  'sq.open': {},
  'sq.ask': { text: { string: MAX_QUESTION_INPUT } },
  'sq.retry': { id: ID },
  'sq.copy': { id: ID },
  'sq.clear': {},
  'sq.close': {},
  'sq.undo': {},
});

const OUTBOUND = Object.freeze({
  'sq.state': {
    open: 'boolean',
    items: { array: { shape: EXCHANGE }, max: MAX_EXCHANGES },
    pending: { nullable: { shape: { id: ID, q: { string: MAX_QUESTION_INPUT } } } },
    reason: { nullable: { enum: REASONS } },
    undo: 'boolean',
    announce: { optional: { enum: ANNOUNCE } },
  },
});

module.exports = { INBOUND, OUTBOUND, REASONS, ANNOUNCE, MAX_QUESTION_INPUT, MAX_REASON_CHARS };
