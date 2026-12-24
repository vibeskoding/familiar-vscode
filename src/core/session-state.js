'use strict';
// Decisions of the session-level states of the chat panel (no `vscode` import, no DOM): which status line a loading or starting session
// shows at a given time, who holds a session that is read-only here, and which state the lower slot is in. The page draws what these say.
// Contract: FC "Empty (new session)", "Loading (resumed session)", FC-SES-06, FC-SES-07, FC-SES-08, FC-MNU-10 (feature-contracts.md 0.4).

/** A load that ends within this long shows no bar and no line at all, so a fast open never flashes. */
const FLASH_MS = 150;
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
 * stays blank (the progress bar shows exactly when there is a key). O(1).
 */
function statusLine(kind, elapsedMs) {
  if (kind !== 'loading' && kind !== 'starting') return { key: null };
  if (elapsedMs < FLASH_MS) return { key: null };
  if (elapsedMs >= SLOW_MS) return { key: 'st.loading.slow' };
  return { key: kind === 'starting' ? 'st.loading.starting' : 'st.loading' };
}

/** Milliseconds until `statusLine(kind, elapsedMs)` next changes, or undefined when it never does. O(1). */
function nextChangeMs(kind, elapsedMs) {
  if (kind !== 'loading' && kind !== 'starting') return undefined;
  if (elapsedMs >= SLOW_MS) return undefined;
  if (elapsedMs < FLASH_MS) return FLASH_MS - elapsedMs;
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
 * Why Send cannot continue a session that nobody runs or holds, or null when it can: `cli` (the sessions cannot be listed, so a running one
 * would not be seen), `noConversation` (nothing is saved to continue), `noFolder` (the CLI resumes a session only in its own folder),
 * `untrusted` (Restricted Mode starts nothing). O(1).
 */
function resumeBlock({ listed, conversation, folder, trusted }) {
  if (!listed) return 'cli';
  if (!conversation) return 'noConversation';
  if (!folder) return 'noFolder';
  return trusted ? null : 'untrusted';
}

/**
 * What the slot above the composer holds: `deleted` (the session no longer exists, FC-SES-08), `live` (the holder let go, FC-SES-07),
 * `held` (the Claude Code panel holds it: a banner above a composer that stays usable), `readonly` (held elsewhere, FC-SES-06), `blocked` (Send
 * cannot continue it: a line that says why, above the composer) or `composer`. `deleted` wins, then `live`, then `readonly`. O(1).
 */
function slotState({ deleted, readOnly, liveSwitch, claudePanel, blocked }) {
  if (deleted) return 'deleted';
  if (claudePanel) return 'held';
  if (liveSwitch) return 'live';
  if (readOnly) return 'readonly';
  return blocked ? 'blocked' : 'composer';
}

module.exports = { FLASH_MS, SLOW_MS, LIVE_LINE_MS, HOLDER_POLL_MS, HOLDERS, statusLine, nextChangeMs, holderOf, resumeBlock, slotState };
