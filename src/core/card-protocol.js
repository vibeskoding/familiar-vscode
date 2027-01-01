'use strict';
// The cards' part of the panel protocol (no `vscode` import): the payload schemas of the `card.*` messages, merged into the tables of
// panel-protocol.js. Every inbound payload is flat (scalars only), so no nested key from the page reaches the host (decision record
// O-1): the answers of a question card travel as two strings, `picks` ("2,0": one bit mask of chosen options per question) and
// `others` (a JSON array with one free text per question), which the host parses and checks against the questions it stored itself.
// The page never sends a decision, a path or a session id: the host builds every decision from the request it keeps.
const hook = require('./hook-protocol');
const approvals = require('./approvals');

const CARD_ID_CHARS = 40;
const PLAN_REV_CHARS = 16;
/** What the card region says when no card is open: nothing, "no approvals needed" (the mode asks for none) or "approvals are unavailable" (no signing key). */
const NOTICES = Object.freeze(['none', 'bypass', 'nokey']);
const CHOICES = Object.freeze(['once', 'session', 'always', 'no', 'tell', 'approve', 'auto', 'revise', 'feedback', 'skip', 'answer']);
const MAX_PICKS_CHARS = 40;
const MAX_OTHERS_CHARS = 4 * (hook.LIMITS.NOTE_CHARS + 8);

/** Webview to host. `card.answer` carries a choice and, where the card has them, a note or the picks of a question. */
const INBOUND = Object.freeze({
  'card.answer': {
    id: { string: CARD_ID_CHARS }, choice: { enum: CHOICES }, note: { optional: { string: hook.LIMITS.NOTE_CHARS } },
    picks: { optional: { string: MAX_PICKS_CHARS } }, others: { optional: { string: MAX_OTHERS_CHARS } },
    // The mark of the plan text that was on screen when an approval was pressed.
    rev: { optional: { string: PLAN_REV_CHARS } },
  },
  'card.retry': { id: { string: CARD_ID_CHARS } },
  'card.terminal': { id: { string: CARD_ID_CHARS } },
  'card.open': { id: { string: CARD_ID_CHARS } },
  // "Edit plan": the host opens the file the request itself named; the page names the card only.
  'card.plan.edit': { id: { string: CARD_ID_CHARS } },
  // Plan review: reopen the latest plan in its tab (`/plan`), and keep the general note typed on a plan card.
  'plan.review': {},
  'plan.note': { id: { string: CARD_ID_CHARS }, note: { string: hook.LIMITS.DECISION_BYTES } },
  // The buttons of the approvals popover: none carries anything, the host decides what they do (turn on only opens a question; watch all is the consent and installs).
  'approvals.turnOn': {},
  'approvals.settings': {},
  'approvals.watchAll': {},
  'approvals.stopAll': {},
  'approvals.openTerminal': {},
});

/** Host to webview. `card` is built by the host from its own model (card-model.js `present`). */
const OUTBOUND = Object.freeze({
  'card.init': { notice: { enum: NOTICES } },
  'card.upsert': { card: 'object' },
  // A card that closed and leaves no row (card-model.js `CardStore.close`).
  'card.remove': { id: { string: CARD_ID_CHARS } },
  'card.notice': { notice: { enum: NOTICES } },
  // The state of the approvals button of the header (src/core/approvals.js): what the session is, why, and whether the key route is on.
  'card.approvals': { state: { enum: approvals.STATES }, route: { enum: approvals.ROUTES }, keys: 'boolean', attachable: 'boolean', all: { enum: approvals.ALL_STATES }, terminals: { enum: approvals.TERMINALS } },
});

/** Typed events the host raises for later epics (no webview involved). */
const EVENTS = Object.freeze({ cardPending: 'card.pending', openTerminal: 'card.openTerminal' });

module.exports = { NOTICES, CHOICES, INBOUND, OUTBOUND, EVENTS };
