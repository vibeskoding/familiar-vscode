'use strict';
// "Seen" of the decision digest in the saved page state (no `vscode` import). Seen is local: it sends nothing to the session and is not shared
// with the phone (owner decision Q-D4, 2026-12-22). It lives in the panel's state (`digestSeen`, next to the scroll position and the draft, decision
// D-1: what the user would lose by switching tabs belongs in the saved state), keyed by the item key AND the revision of the message that carried
// it, so a newer version of a decision is unseen again. The list belongs to one session's tab, so it goes away with the tab; it has no cap of its own
// (the wire ceiling of the protocol only stops a corrupt state). Pure functions on plain arrays; a Set built from the list answers `has` in O(1).

/** Longest token accepted from a restored state: the item key's bound (1024) plus `@` plus a revision id. */
const MAX_TOKEN_CHARS = 1100;
/** Transport bound for the restored list (a corrupt state only), the same ceiling as the protocol's other lists. */
const MAX_SEEN = 100000;

/** The token for `key` at `rev`. */
const tokenOf = (key, rev) => `${key}@${rev}`;

/** A restored `raw` as a clean list: strings of a sane length, first occurrence kept, at most MAX_SEEN. Never throws. O(length). */
function parseSeen(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const value of raw) {
    if (out.length >= MAX_SEEN) break;
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_TOKEN_CHARS || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** `list` with the token of (`key`, `rev`) added; the same array when it is already there. O(length). */
function addSeen(list, key, rev) {
  const token = tokenOf(key, rev);
  return list.includes(token) ? list : [...list, token];
}

/** The set to ask `isSeen` with. */
const seenSet = (list) => new Set(list);

/** True when (`key`, `rev`) was marked Seen. O(1) with a set from `seenSet`. */
const isSeen = (set, key, rev) => set.has(tokenOf(key, rev));

module.exports = { MAX_TOKEN_CHARS, MAX_SEEN, tokenOf, parseSeen, addSeen, seenSet, isSeen };
