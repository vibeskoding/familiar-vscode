'use strict';
// The closed table of the keys Familiar may write to a session that waits for an answer (no `vscode` import; decision D-9a, plan E5b).
// A caller never builds bytes: `planAnswer` turns the user's choice on a card into one entry of ANSWER_KEYS plus the precondition the
// answer gateway must verify against the live session right before the write. Nothing here reads text of the page or of the session except
// as an exact string to compare with a label of a verified dialog signature. Complexity: O(options of the signature), no allocation per key.
const ESC = '\u001b';

/** Digits 1 to 9 only: the CLI selects an option by its number, and there is no safe two-digit key. */
const DIGITS = Object.freeze(Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [n, String(n)])));

/**
 * Every byte sequence an answer may write. `allowOnce` is option 1 of a tool-permission dialog ("Yes": 3 of 3 observed, spikes/confirmations
 * E1, E4, E9); `deny` is Esc, which never grants (it denies and interrupts the turn, E1). There is no Enter in the table: the dialogs
 * observed default to different options (the MCP and trust dialogs default to the safe one, a custom-key dialog to "No"), so no default is trusted.
 */
const ANSWER_KEYS = Object.freeze({ allowOnce: DIGITS[1], deny: ESC, digits: DIGITS });

/** What dialog a card kind is, and what `claude agents --json` says a session shows while it waits for it (spikes/confirmations E1 to E3). */
const KINDS = Object.freeze({
  permission: 'permission prompt',
  plan: 'permission prompt',
  question: 'input needed',
});

/** The only labels of a tool-permission dialog that option 1 may carry when a signature exists. */
const ALLOW_LABEL = 'Yes';

const ALL_FRAMES = new Set([ANSWER_KEYS.allowOnce, ANSWER_KEYS.deny, ...Object.values(DIGITS)]);

/** True when `bytes` is exactly one entry of the closed table. The gateway checks this again at the moment of the write. O(1). */
const isAnswerFrame = (bytes) => typeof bytes === 'string' && ALL_FRAMES.has(bytes);

/**
 * The one option of `signature` whose label equals `label` exactly (no trimming, no case folding), as its number; undefined when none or when two
 * have it. A line the signature marks `free` (the CLI's own "Type something else" text box) is never an answer a click can pick. O(options).
 */
function digitFor(signature, label) {
  if (!signature || !Array.isArray(signature.options) || typeof label !== 'string' || !label) return undefined;
  const found = signature.options.filter((o) => o && o.free !== true && o.label === label);
  if (found.length !== 1) return undefined;
  const { n } = found[0];
  return Number.isInteger(n) && DIGITS[n] ? n : undefined;
}

/** True when the signature shows option `n` and its label is `label`. */
const labelAt = (signature, n, label) => digitFor(signature, label) === n;

/**
 * Plan the answer to a card. `card` is `{ kind, callId, fingerprint }` taken from the host's own stored card; `choice` is `{ choice, label? }`
 * with `choice` one of the card choices and `label` (host built, never page text) the label of the option the user picked for a question or of
 * the plan option the card promised; `signature` is the matched dialog signature `{ options: [{ n, label }] }` read at this moment, or undefined.
 * Returns `{ frame, precondition }` or undefined when no key may be written (AR-9: unknown means no key, and Esc and allowOnce are the only keys without a signature).
 * `precondition` is plain data: `{ kind, waitingFor, callId, fingerprint, identified, digit?, label?, signed }`; `identified` means the gateway must have confirmed from the live session
 * which request is open (waiting-hint.js `needsConfirms`) before the key goes out: every key that grants anything needs it, Esc never does; `signed` means the gateway must have a
 * signature that shows `label` at `digit`.
 */
function planAnswer(card, choice, signature) {
  if (!card || !choice || !Object.prototype.hasOwnProperty.call(KINDS, card.kind)) return undefined;
  if (typeof card.callId !== 'string' || !card.callId || typeof card.fingerprint !== 'string' || !card.fingerprint) return undefined;
  const base = { kind: card.kind, waitingFor: KINDS[card.kind], callId: card.callId, fingerprint: card.fingerprint, identified: false, signed: false };
  const done = (frame, extra = {}) => ({ frame, precondition: { ...base, ...extra } });
  const pick = choice.choice;

  if (card.kind === 'permission') {
    if (pick === 'no') return done(ANSWER_KEYS.deny);
    if (pick !== 'once') return undefined;
    // With a signature the first option must really be "Yes": a dialog whose option 1 grants more must not be answered with 1.
    if (signature && !labelAt(signature, 1, ALLOW_LABEL)) return undefined;
    return done(ANSWER_KEYS.allowOnce, { identified: true, ...(signature ? { digit: 1, label: ALLOW_LABEL, signed: true } : {}) });
  }

  if (card.kind === 'plan') {
    if (pick === 'revise') return done(ANSWER_KEYS.deny);
    if (pick !== 'approve') return undefined;
    const digit = digitFor(signature, choice.label);
    return digit === undefined ? undefined : done(ANSWER_KEYS.digits[digit], { identified: true, digit, label: choice.label, signed: true });
  }

  if (pick === 'skip') return done(ANSWER_KEYS.deny);
  if (pick !== 'answer') return undefined;
  const digit = digitFor(signature, choice.label);
  return digit === undefined ? undefined : done(ANSWER_KEYS.digits[digit], { identified: true, digit, label: choice.label, signed: true });
}

module.exports = { ANSWER_KEYS, KINDS, ALLOW_LABEL, isAnswerFrame, digitFor, planAnswer };
