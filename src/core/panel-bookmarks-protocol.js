'use strict';
// The messages of the Bookmarks pane (epic E7, FC-BMK-03 to 16), added to the tables of panel-protocol.js with one spread each (no
// `vscode` import). The page never sends a session id or an entry id: a row carries an opaque `ref` the host maps back, and an unknown
// ref is ignored. No inbound schema here holds a nested object (open item O-1 of the E2 decisions). A reply's text goes down as one
// string of at most MAX_TEXT_CHARS; `cut` says it was longer.
const MAX_TEXT_CHARS = 300000;
/** A transport bound only (a message array needs one to validate), far above any real list: bookmarks themselves are not limited (owner rule, 2026-12-22). */
const MAX_ROWS = 10000000;
/** How long a removal can be undone, in ms (FC-BMK-14): the page shows the bar this long and the host honours the token this long. */
const UNDO_MS = 8000;
/** UTF-16 units of a first line: 120 code points of four units at most. */
const MAX_FIRST_CHARS = 480;
const REF = { string: 24 };
const REV = { int: [0, 2147483647] };
const SCOPE = { enum: ['this', 'all'] };
const STATE = { enum: ['pending', 'ok', 'gone', 'nosession'] };

/** Webview to host. */
const BOOKMARK_INBOUND = Object.freeze({
  'bookmarks.list': { scope: SCOPE },
  'bookmarks.detail': { ref: REF },
  'bookmarks.remove': { ref: REF },
  'bookmarks.undo': { token: REF },
  'bookmarks.show': { ref: REF },
});

/** Host to webview. */
const BOOKMARK_OUTBOUND = Object.freeze({
  'bookmarks.rows': {
    scope: SCOPE, rev: REV, total: { int: [0, MAX_ROWS] }, rows: { array: { shape: { ref: REF, first: { nullable: { string: MAX_FIRST_CHARS } }, state: STATE, title: { string: 200 }, time: { string: 40 } } }, max: MAX_ROWS },
  },
  'bookmarks.first': { scope: SCOPE, rev: REV, items: { array: { shape: { ref: REF, first: { nullable: { string: MAX_FIRST_CHARS } }, state: STATE } }, max: MAX_ROWS } },
  'bookmarks.text': { ref: REF, state: STATE, md: { string: MAX_TEXT_CHARS }, cut: 'boolean' },
  'bookmarks.removed': { token: REF },
});

module.exports = { BOOKMARK_INBOUND, BOOKMARK_OUTBOUND, MAX_TEXT_CHARS, MAX_ROWS, UNDO_MS };
