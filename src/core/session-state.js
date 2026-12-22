'use strict';
// Decisions of the session-level states of the chat panel (no `vscode` import, no DOM): which status line a loading or starting session
// shows at a given time, who holds a session that is read-only here, and which state the lower slot is in. The page draws what these say.
// Contract: FC "Empty (new session)", "Loading (resumed session)", FC-SES-06, FC-SES-07, FC-SES-08, FC-MNU-10 (feature-contracts.md 0.4).

/** A resumed session's area stays blank this long before the status line appears (P2-109: about a second). */
const BLANK_MS = 1000;
/** After this long the line says it is slower than usual (copy st.loading.slow: after 10 seconds). */
const SLOW_MS = 10000;
/** The live-switch line (FC-SES-07) stays this long, then the composer returns. */
const LIVE_LINE_MS = 4000;
/** While a session is read-only the host looks again this often, so a holder that lets go is seen within about 5 seconds (FC-SES-07). */
const HOLDER_POLL_MS = 5000;

/** The holder named when only a terminal is known and when nothing is (copy `st.readonly` words `{client}`). */
const HOLDERS = Object.freeze({ editor: 'Claude Code', terminal: 'a terminal' });

/**
 * The status line for a loading or starting session `elapsedMs` after it began: `{ key }` (a copy key) or `{ key: null }` while the area
 * stays blank. A starting session (a New session tab waiting for its job) has no blank period: the tab would look dead. O(1).
 */
function statusLine(kind, elapsedMs) {
  if (kind !== 'loading' && kind !== 'starting') return { key: null };
  if (elapsedMs >= SLOW_MS) return { key: 'st.loading.slow' };
  if (kind === 'starting') return { key: 'st.loading.starting' };
  return { key: elapsedMs >= BLANK_MS ? 'st.loading' : null };
}

/** Milliseconds until `statusLine(kind, elapsedMs)` next changes, or undefined when it never does. O(1). */
function nextChangeMs(kind, elapsedMs) {
  if (kind !== 'loading' && kind !== 'starting') return undefined;
  if (elapsedMs >= SLOW_MS) return undefined;
  if (kind === 'loading' && elapsedMs < BLANK_MS) return BLANK_MS - elapsedMs;
  return SLOW_MS - elapsedMs;
}

/**
 * Who holds session `sessionId` outside Familiar, from the rows of `claude agents --json`: `null` when nobody does, else the name for the
 * read-only line. A background row is Familiar's own job and never a holder (FC-SES-06: never another Familiar client); an interactive
 * row with a process is a holder, the editor's chat when it sits in a panel and a terminal otherwise. O(rows).
 */
function holderOf(rows, sessionId) {
  let found = null;
  for (const row of rows || []) {
    if (!row || row.sessionId !== sessionId || row.kind !== 'interactive' || !row.pid) continue;
    if (row.inPanel || row.inOtherWindow) return HOLDERS.editor;
    found = HOLDERS.terminal;
  }
  return found;
}

/**
 * What the slot above the composer holds: `deleted` (the session no longer exists, FC-SES-08), `live` (the holder let go, FC-SES-07),
 * `held` (the Claude Code panel holds it: a banner above a composer that stays usable), `readonly` (held elsewhere, FC-SES-06) or `composer`. `deleted` wins, then `live`, then `readonly`. O(1).
 */
function slotState({ deleted, readOnly, liveSwitch, claudePanel }) {
  if (deleted) return 'deleted';
  if (claudePanel) return 'held';
  if (liveSwitch) return 'live';
  return readOnly ? 'readonly' : 'composer';
}

module.exports = { BLANK_MS, SLOW_MS, LIVE_LINE_MS, HOLDER_POLL_MS, HOLDERS, statusLine, nextChangeMs, holderOf, slotState };
