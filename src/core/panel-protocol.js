'use strict';
// The typed, versioned message protocol between the extension host and the Familiar chat panel webview (no `vscode` import).
// Every message is a plain JSON object `{ v, type, ...payload }`. The payload of each type is described by a small schema (below), so
// a later epic adds a message or a field by adding a line, never by rewriting the parser. The host trusts nothing that comes from the
// webview or from the state VS Code hands back after a reload: `parseInbound` and `parseState` validate shape, size and version and
// never throw. The webview never sends a file path or a session id: the host owns both (it knows which panel a message came from).
const ids = require('./ids');
const text = require('./text');
const { BOOKMARK_INBOUND, BOOKMARK_OUTBOUND } = require('./panel-bookmarks-protocol');
const composer = require('./composer-protocol');
const agents = require('./agents-protocol');
const card = require('./card-protocol');
const sq = require('./sq-protocol');
const digest = require('./digest-protocol');
const { FEATURE_IDS } = require('./report-features');
const { WIDTHS } = require('./chat-width');

/** Version of every message. A message of another version is refused, never half understood. */
const PROTOCOL_VERSION = 1;
/** Version of the state a panel keeps across a window reload (webview state, validated again by the host). */
const STATE_VERSION = 2;
const MAX_TITLE_CHARS = 200;
const MAX_FIELD_CHARS = 4096;

/**
 * A field schema: `'boolean'`, `'string'` (at most MAX_FIELD_CHARS), `'uuid'`, `'object'` (an opaque plain object: for host to page
 * messages only, never in an INBOUND schema), `{ string: max }`, `{ int: [min, max] }`, `{ enum: [...] }`, `{ shape: { key: schema } }`
 * (a plain object with those keys: unknown keys are dropped, at every depth), `{ array: schema, max }`, `{ nullable: schema }` and
 * `{ optional: schema }` (the key may be missing).
 */
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const SCALARS = {
  boolean: (value) => typeof value === 'boolean',
  string: (value) => typeof value === 'string' && value.length <= MAX_FIELD_CHARS,
  uuid: (value) => ids.isSessionId(value),
  object: isObject,
};

/** Returned by `sanitize` when a value does not fit its spec (a value can never be this symbol). */
const MISFIT = Symbol('misfit');

/**
 * `value` cleaned to `spec`, or MISFIT. A `shape` is rebuilt from its own keys only, so a key the schema does not name never gets
 * through, however deep it sits (open item O-1 of the E2 decisions); an `array` is rebuilt element by element. An unknown spec
 * fits nothing (a mistake in a schema shows at once in its test). O(size of the value).
 */
function sanitize(spec, value) {
  if (typeof spec === 'string') return Object.prototype.hasOwnProperty.call(SCALARS, spec) && SCALARS[spec](value) ? value : MISFIT;
  if (!isObject(spec)) return MISFIT;
  if ('optional' in spec) return value === undefined ? value : sanitize(spec.optional, value);
  if ('nullable' in spec) return value === null ? value : sanitize(spec.nullable, value);
  if ('string' in spec) return typeof value === 'string' && value.length <= spec.string ? value : MISFIT;
  if ('int' in spec) return Number.isInteger(value) && value >= spec.int[0] && value <= spec.int[1] ? value : MISFIT;
  if ('enum' in spec) return spec.enum.includes(value) ? value : MISFIT;
  if ('shape' in spec) return isObject(value) ? pickShape(spec.shape, value) : MISFIT;
  if ('array' in spec) return sanitizeArray(spec, value);
  return MISFIT;
}

function sanitizeArray(spec, value) {
  if (!Array.isArray(value) || value.length > spec.max) return MISFIT;
  const out = [];
  for (const element of value) {
    const clean = sanitize(spec.array, element);
    if (clean === MISFIT) return MISFIT;
    out.push(clean);
  }
  return out;
}

/** The keys of `shape` taken from `raw` (own properties only: a key inherited from a prototype is not something the sender wrote), cleaned; MISFIT when one does not fit. */
function pickShape(shape, raw) {
  const out = {};
  for (const [key, spec] of Object.entries(shape)) {
    const value = sanitize(spec, Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : undefined);
    if (value === MISFIT) return MISFIT;
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** True when `value` fits `spec`. O(size of the value). */
const check = (spec, value) => sanitize(spec, value) !== MISFIT;

/** The payload keys of `schema` taken from `raw`, cleaned, or undefined when one does not fit its spec. Extra keys are dropped at every depth. */
function pick(schema, raw) {
  const out = pickShape(schema, raw);
  return out === MISFIT ? undefined : out;
}

/** States of the Add folder and New chat buttons: `soon` while the backend of the button is a stub (a later epic), `noLive` without a live chat. */
const ADD_DIR_STATES = Object.freeze(['enabled', 'noLive', 'soon']);
const NEW_CHAT_STATES = Object.freeze(['enabled', 'soon']);
const CONTROLS = Object.freeze({
  addDir: { enum: ADD_DIR_STATES }, newChat: { enum: NEW_CHAT_STATES },
  // The session menu (optional: a host that says nothing leaves an item usable).
  session: { optional: { enum: ['enabled', 'none'] } }, dismiss: { optional: { enum: ['enabled', 'notBackground'] } },
  terminal: { optional: { enum: ['enabled', 'off', 'none'] } }, move: { optional: { enum: ['enabled', 'none'] } },
  compact: { optional: { enum: ['enabled', 'none'] } }, fork: { optional: { enum: ['enabled', 'none', 'untrusted', 'outside', 'busy'] } },
});
/** The items of the session menu that the host carries out (Add and Manage Directory have messages of their own). */
const MENU_ITEMS = Object.freeze(['terminal', 'shell', 'rename', 'fork', 'dismiss', 'changeDir', 'copyTitle', 'copyId', 'copyDir', 'delete', 'compact']);
// `short` is the path as it is shown (`~/...` under the home folder); `path` stays the whole one.
const DIR_ROW = Object.freeze({ path: { string: 32767 }, short: { optional: { string: 32767 } }, source: { enum: ['session', 'settings'] } });

/**
 * The popover of History lists the messages of this chat. States: `loading` (the first answer is on its way), `searching` (a partial list while the host
 * reads on), `ready`, `error`. `mode` is `recent` (the user's own messages, newest first) or `search`. A row is `{ n, i, role, label, marks, lead, trail,
 * pics, time, tip }`: `i` the entry it jumps to, `label` the first line or the snippet, `marks` the `[start, end)` ranges of the matched words in `label`,
 * `lead` and `trail` whether the snippet leaves text out. The list is drawn in pages of HISTORY_PAGE_ROWS, the newest first; the page asks for more when
 * its end is scrolled into view and nothing is left out (FC-CGP-06).
 */
const HISTORY_STATES = Object.freeze(['loading', 'searching', 'ready', 'error']);
const HISTORY_MODES = Object.freeze(['recent', 'search']);
const HISTORY_PAGE_ROWS = 100;
const HISTORY_MAX_N = 1000000;
const MAX_MARKS = 200;
const HISTORY_ROW = Object.freeze({
  n: { int: [0, HISTORY_MAX_N] }, i: { int: [0, 10000000] }, role: { enum: ['you', 'ai'] }, label: { string: 1000 },
  marks: { array: { array: { int: [0, 1000] }, max: 2 }, max: MAX_MARKS }, lead: 'boolean', trail: 'boolean', pics: { int: [0, 100000] }, time: { string: 16 }, tip: { string: 40 },
});
/** Up-arrow recall: a page of the user's earlier messages (text only, newest first) the host sends on request, and the changed tail it sends live. */
const RECALL_MAX = 10000000;
const RECALL_FILE = Object.freeze({ kind: { enum: ['image', 'file'] }, name: { string: 4096 }, token: { optional: { int: [1, 1e9] } }, gone: { optional: 'boolean' } });
const RECALL_ITEM = Object.freeze({ i: { int: [0, RECALL_MAX] }, text: { string: 67108864 }, files: { optional: { array: { shape: RECALL_FILE }, max: 1000 } } });
const RECALL_PAGE_MAX = 500;

// ---- E3 ----
/** The ids of the waiting bubbles the items of a transcript message replace. */
const SETTLED = { array: { string: 64 }, max: 1000 };
/** Limits of the transcript messages: indexes and counts of the list, the text of one request, and one window of items. */
const MAX_INDEX = 10000000;
/** A byte position in a session file: a record paged in the list is larger than the parse bound, far over MAX_INDEX. */
const MAX_BYTE = Number.MAX_SAFE_INTEGER;
/** Text the page may send or be sent in one message: a sanity bound against a corrupt message, not a limit on what a user can see (64 Mi characters). */
const MAX_CLIP_CHARS = 67108864;
/** What a rewind can restore, and how it can end (panel-rewind.js). */
const REWIND_CHOICES = Object.freeze(['both', 'conversation', 'code']);
const REWIND_RESULTS = Object.freeze(['done', 'busy', 'waiting', 'noLive', 'unsupported', 'noDialog', 'notFound', 'noOption', 'unconfirmed', 'changed', 'failed']);
/** A picture to the page: base64 characters (the ceiling of one message, not a product limit; composer-protocol holds the same bound for a pasted image). */
const MAX_PICTURE_CHARS = 2 ** 28;
const MAX_URL_CHARS = 2048;
/** A path written in the transcript: the longest path any supported operating system takes (Windows extended-length, 32,767 characters), a wire bound against a corrupt message. */
const MAX_PATH_CHARS = 32767;
const PATH = { string: MAX_PATH_CHARS };
/** Paths asked about in one message (the page sends more in further messages): a wire bound, not a limit on what is linked. */
const MAX_PATHS_PER_MESSAGE = 500;
const LINE_NO = { optional: { int: [1, 2147483647] } };
/** A search query: a wire bound against a corrupt message; nothing is refused for its length. */
const MAX_TEXT_CHARS = 67108864;
const MAX_ITEMS_PER_MESSAGE = 100;
/** The anchor of a restored scroll: the entry at the top of the view and how far its top lies above the view's top edge. */
/** The line at the top of the view, for a page drawn in another width (webview/list.js `saved`): child numbers down from the anchor item, its top against the view's and its height. */
const SCROLL_LINE = { path: { array: { int: [0, 1000000] }, max: 64 }, above: { int: [-1000000000, 1000000000] }, height: { int: [1, 1000000000] } };
const SCROLL = { anchor: { int: [0, MAX_INDEX] }, offset: { int: [-1000000, 1000000] }, stick: 'boolean', line: { optional: { shape: SCROLL_LINE } } };
/** The cut fields of a row that can be asked for whole: a tool output, a command, a message to another agent, a hook's text, a description. */
const PARTS = Object.freeze(['out', 'err', 'cmd', 'msg', 'hook', 'desc', 'plan']);
const EPOCH = { int: [0, 2147483647] };
const ITEM = { epoch: EPOCH, item: { int: [0, MAX_INDEX] } };
/** The states of the transcript area: a list, nothing yet, loading, a new session starting, the session gone, or unreadable. */
const TRANSCRIPT_STATUS = Object.freeze(['ready', 'empty', 'loading', 'starting', 'startFailed', 'missing', 'error']);
/** One task of the pinned task list (todo-list.js): the text is cut at 4,000 characters there. */
/** The key of the words of a plugin panel (plugin-panel.js `signOf`). */
const PANEL_SIGN_CHARS = 16;
/** The name of a button a plugin drew: no longer than a row of a screen. */
const MAX_BUTTON_CHARS = 1000;
/** The blocks of a plugin panel: at most one for each row of a screen. */
const MAX_PANEL_BLOCKS = 2000;
const TODO = { id: { string: 80 }, text: { string: 4000 }, active: { string: 4000 }, state: { enum: ['pending', 'active', 'done'] } };
const WORKING = { since: { int: [0, 8640000000000000] }, tokens: { optional: { int: [0, 1e9] } }, shown: { optional: { string: 12 } }, phase: { enum: ['think', 'run', 'read', 'edit', 'wait', 'compact', 'none'] } };

/** The fields of the Report Issue dialog. */
const REPORT_FORM = Object.freeze({
  problem: { string: 200 }, feature: { enum: FEATURE_IDS }, notes: { string: MAX_CLIP_CHARS }, include: 'boolean', diagnostics: { string: MAX_CLIP_CHARS },
});
const REPORT_PROBLEM = Object.freeze({
  id: { string: 200 }, feature: { enum: FEATURE_IDS }, cause: { string: 1000 }, effect: { string: 2000 }, time: { string: 40 }, count: { int: [1, MAX_INDEX] },
});

/** Webview to host: the payload schema of each type. No schema here may use the opaque `object`: the page is not trusted (E2 open item O-1). */
const INBOUND = Object.freeze({
  ...composer.INBOUND,
  // What the page holds from the client's own copy (chat-wire.js): the hashes of its items and facts and the mark of its height estimates.
  ready: { have: { optional: { array: { string: 24 }, max: 2000 } }, est: { optional: { shape: { n: { int: [1, MAX_INDEX] }, h: { string: 24 } } } },
    // The messages an earlier page left, which this one shows as on their way: the first list says which of them it holds.
    sent: { optional: { array: { shape: { clientId: { string: composer.MAX_CLIENT_ID_CHARS }, text: { string: composer.MAX_SEND_CHARS } } }, max: composer.MAX_LIST } } },
  // The names of the copies the client keeps, asked about now and then: the host answers with those whose session is gone.
  'copies.check': { keys: { array: { string: 24 }, max: 100000 } },
  'diff.open': {},
  'plugin.fold': { folded: 'boolean' },
  'plugin.press': { label: { string: MAX_BUTTON_CHARS }, n: { int: [0, MAX_PANEL_BLOCKS] }, sign: { string: PANEL_SIGN_CHARS } },
  'bookmarks.toggle': { open: 'boolean' },
  // Wide Chat and Full Width of the session menu: the width this session keeps; the host answers with `panel.width`.
  'panel.setWidth': { width: { enum: WIDTHS } },
  'history.open': {},
  'history.query': { query: { string: MAX_TEXT_CHARS }, rows: { optional: { int: [1, HISTORY_MAX_N] } } },
  'history.choose': { i: { int: [0, 10000000] } },
  'recall.want': { below: { nullable: { int: [0, RECALL_MAX] } }, count: { int: [0, RECALL_PAGE_MAX] } },
  'history.close': {},
  'addDir.pick': {},
  // The session menu: the page names an item, never an id or a path.
  'menu.open': {},
  'menu.run': { item: { enum: MENU_ITEMS } },
  'dirs.open': {},
  'dirs.close': {},
  'chat.new': {},
  // ---- E3 ----
  // `whole`: the page no longer holds something the host counts on.
  'transcript.want': { epoch: EPOCH, from: { int: [0, MAX_INDEX] }, to: { int: [0, MAX_INDEX] }, whole: { optional: 'boolean' } },
  'transcript.full': { ...ITEM, row: { int: [0, MAX_INDEX] }, part: { optional: { enum: PARTS } } },
  'transcript.rows': { ...ITEM, from: { int: [0, MAX_INDEX] }, to: { int: [0, MAX_INDEX] } },
  'transcript.file': { ...ITEM, row: { int: [0, MAX_INDEX] } },
  // A picture of a prompt, numbered from 1 (see message-images.js; the host answers a 0 with no bytes): read from the session file on demand, never part of an item.
  'transcript.image': { ...ITEM, n: { int: [0, MAX_INDEX] } },
  'transcript.plan': { ...ITEM, row: { int: [0, MAX_INDEX] } },
  // Open picture N of a prompt in the separate image viewer (the host reads the bytes; the page sends two numbers).
  'transcript.view': { ...ITEM, n: { int: [0, MAX_INDEX] } },
  'transcript.copy': ITEM,
  'transcript.open': ITEM,
  'transcript.large': { ...ITEM, rec: { int: [0, MAX_INDEX] }, from: { int: [0, MAX_BYTE] } },
  // Rewind to the prompt: `rewind` asks (the host answers `rewindAsk`), `rewindRun` is the confirmed choice (answered by `rewindResult`).
  'transcript.rewind': ITEM,
  'transcript.rewindRun': { ...ITEM, choice: { enum: REWIND_CHOICES } },
  'transcript.bookmark': { epoch: EPOCH, id: { string: 64 } },
  'transcript.scroll': { scroll: { shape: SCROLL } },
  'transcript.link': { url: { string: MAX_URL_CHARS } },
  // A path as the text wrote it (never resolved by the page) and its line and column; the host resolves it against the session folder. `file.stat` asks which of the paths on the page exist, in batches.
  'file.open': { path: PATH, line: LINE_NO, col: LINE_NO },
  'file.stat': { paths: { array: PATH, max: MAX_PATHS_PER_MESSAGE } },
  'transcript.clip': { text: { string: MAX_CLIP_CHARS } },
  // Open the text of a code block as an untitled document (nothing runs, nothing is written): the text and the fence's language word.
  'code.open': { text: { string: MAX_CLIP_CHARS }, language: { optional: { string: 24 } } },
  // ---- WP8 (preview panel): a fenced block to show large, and its new source. The host detects the format again and derives the title. ----
  'preview.open': { key: { string: 200 }, lang: { string: 24 }, source: { string: MAX_CLIP_CHARS } },
  'preview.update': { key: { string: 200 }, source: { string: MAX_CLIP_CHARS } },
  // ---- E6: a tool call id (the tool_use block id of an edit or write row), never a path ----
  'transcript.openDiff': { id: { string: 80 } },
  // WP3 and WP4 (docs/rendering.md): pictures of tool results and of replies. Numbers and a key only, never a path.
  'render.toolImage': { ...ITEM, row: { int: [0, MAX_INDEX] }, n: { int: [0, MAX_INDEX] } },
  'render.toolImageView': { ...ITEM, row: { int: [0, MAX_INDEX] }, n: { int: [0, MAX_INDEX] } },
  'render.replyImage': { ...ITEM, key: { string: 16 }, open: { optional: 'boolean' } },
  // ---- Session states: the welcome's tour link, the deleted state's action, the read-only line's action ----
  'session.tour': {},
  'session.goSessions': {},
  // Retry of the one error a load or a start shows.
  'transcript.retry': {},
  // Reload panel on the page that could not load its files (panel-boot.js).
  'panel.reload': {},
  // The page gained or lost the keyboard focus: VS Code's Esc keybinding acts only for a tab whose page does not have it (the page handles its own keys).
  'panel.focus': { focused: 'boolean' },
  'session.takeover': {},
  // The button of the line that says why Send cannot continue this session; the host knows the reason and runs its action.
  'session.fix': {},
  // The second button of that line while agent view is off: Set Up shows the Background card that explains it (src/vscode/agent-view.js).
  'session.setup': {},
  'session.showTab': {},
  // ---- Report Issue ----
  'report.ready': {},
  'report.close': {},
  'report.open': { width: { int: [0, MAX_INDEX] }, code: { optional: { string: 80 } }, feature: { optional: { enum: FEATURE_IDS } } },
  'report.clear': { width: { int: [0, MAX_INDEX] } },
  'report.preview': { ...REPORT_FORM, images: { int: [0, MAX_INDEX] }, seq: { int: [0, MAX_INDEX] } },
  // The pictures the user picked, pasted or dropped, as PNG base64 the page drew (never a file name or a path).
  'report.submit': { ...REPORT_FORM, confirmed: 'boolean', images: { array: { string: MAX_PICTURE_CHARS }, max: 1000 } },
  'report.fault': { kind: { enum: ['page.error', 'page.rejection', 'load.stuck', 'diagram.failed'] }, stack: { string: MAX_PATH_CHARS }, root: { string: MAX_URL_CHARS } },
  // ---- E7b (Bookmarks pane) ----
  ...BOOKMARK_INBOUND,
  ...agents.AGENTS_INBOUND,
  ...card.INBOUND,
  ...sq.INBOUND,
  ...digest.INBOUND,
});

/** Host to webview. */
const OUTBOUND = Object.freeze({
  ...composer.OUTBOUND,
  init: { state: 'object', diff: { nullable: 'object' }, controls: { shape: CONTROLS } },
  diff: { diff: { nullable: 'object' } },
  // The session folder and the user's home, for showing a path relative to them (the page never resolves a path), sent with the transcript and when the folder changes.
  'file.paths': { cwd: { optional: PATH }, home: { optional: PATH }, multiCursor: { optional: { enum: ['alt', 'ctrlCmd'] } } },
  // The chat line height (setting `familiar.chatLineHeight`) in hundredths of the font size, sent when the setting changes; the page takes a value out of
  // 120 to 180 as the default (line-height.js `normalize`).
  'panel.lineHeight': { percent: { int: [0, 1000] } },
  // The width of the chat (the session's choice, else `familiar.chatWidth`), sent when it changes; a page drawn later has it from its first paint.
  'panel.width': { width: { enum: WIDTHS } },
  'file.stat': { results: { array: { shape: { path: PATH, state: { enum: ['exists', 'dir', 'missing'] }, real: { optional: PATH } } }, max: MAX_PATHS_PER_MESSAGE } },
  'file.notice': { kind: { enum: ['missing', 'pending', 'refused'] }, path: PATH },
  title: { title: { string: MAX_TITLE_CHARS } },
  // The state the page keeps for a reload changed on the host (a folder moved, a job id found): the page saves it, nothing else happens.
  state: { state: 'object' },
  controls: CONTROLS,
  // Whether the editor's window has the focus: the marks of a working session move only then (src/webview/beat.js).
  'window.focus': { focused: 'boolean' },
  'menu.copied': {},
  // Manage Directory: the sidebar asks the page to open it; `dirs` is its content.
  'dirs.show': {},
  dirs: { primary: { nullable: { string: 32767 } }, primaryShort: { optional: { string: 32767 } }, rows: { array: { shape: DIR_ROW }, max: 10000 } },
  // Copies of chats that go from the client's storage: those named, or `all` of them (Clear Saved Chats).
  'copies.drop': { keys: { array: { string: 24 }, max: 100000 }, all: { optional: 'boolean' } },
  // ---- E3 ----
  // Items, estimates, the preview and the facts leave the host through chat-wire.js, which puts what the page already has in place of the thing itself.
  'transcript.init': {
    epoch: EPOCH, status: { enum: TRANSCRIPT_STATUS }, n: { int: [0, MAX_INDEX] }, est: { array: { int: [1, 100000] }, max: MAX_INDEX },
    from: { int: [0, MAX_INDEX] }, items: { array: 'object', max: MAX_ITEMS_PER_MESSAGE }, copy: { optional: 'object' }, chat: { optional: { string: 24 } }, bookmarks: { array: { string: 64 }, max: MAX_INDEX },
    scroll: { nullable: { shape: SCROLL } }, working: { nullable: { shape: WORKING } }, live: { optional: 'boolean' },
    todos: { optional: { array: { shape: TODO }, max: MAX_INDEX } },
    history: { optional: { int: [0, MAX_INDEX] } },
    settled: { optional: SETTLED }, preview: { optional: { string: MAX_TEXT_CHARS } }, previewHeld: { optional: 'boolean' },
  },
  'transcript.items': { epoch: EPOCH, from: { int: [0, MAX_INDEX] }, items: { array: 'object', max: MAX_ITEMS_PER_MESSAGE }, settled: { optional: SETTLED } },
  'transcript.append': {
    epoch: EPOCH, seq: { int: [0, MAX_INDEX] }, from: { int: [0, MAX_INDEX] }, n: { int: [0, MAX_INDEX] },
    est: { array: { int: [1, 100000] }, max: MAX_INDEX }, items: { array: 'object', max: MAX_ITEMS_PER_MESSAGE }, settled: { optional: SETTLED },
    preview: { optional: { string: MAX_TEXT_CHARS } }, previewHeld: { optional: 'boolean' },
  },
  // The reply being written, read from the session's screen (empty: none). `transcript.init` and `transcript.append` carry it too, so record and preview swap in one step.
  // `held` (`previewHeld` there): the text stops before a table that is still being written.
  'transcript.preview': { text: { string: MAX_TEXT_CHARS }, held: { optional: 'boolean' } },
  // What plugins of the CLI draw above its input box, as blocks (plugin-panel.js); none: no tray. `folded`: the user hid it, for every chat; `shut`: the CLI hides it;
  // `opening`: it is being shown there; `sign`: goes back with a press of one of its buttons, which counts only while the panel says the same.
  'transcript.pluginPanel': { blocks: { array: 'object', max: MAX_PANEL_BLOCKS }, folded: 'boolean', brief: { optional: 'object' }, shut: { optional: 'boolean' }, opening: { optional: 'boolean' }, sign: { optional: { string: PANEL_SIGN_CHARS } } },
  'transcript.full': { ...ITEM, row: { int: [0, MAX_INDEX] }, part: { optional: { enum: PARTS } }, text: { string: MAX_CLIP_CHARS } },
  'transcript.imageData': { ...ITEM, n: { int: [0, MAX_INDEX] }, mime: { optional: { enum: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] } }, data: { optional: { string: MAX_PICTURE_CHARS } } },
  // WP3 and WP4 (docs/rendering.md).
  'render.toolImageData': { ...ITEM, row: { int: [0, MAX_INDEX] }, n: { int: [0, MAX_INDEX] }, mime: { optional: { enum: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] } }, data: { optional: { string: MAX_PICTURE_CHARS } } },
  'render.replyImageData': { ...ITEM, key: { string: 16 }, state: { enum: ['shown', 'ask', 'none'] }, name: { optional: { string: MAX_PATH_CHARS } }, mime: { optional: { enum: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'] } }, data: { optional: { string: MAX_PICTURE_CHARS } } },
  'transcript.largePage': { ...ITEM, rec: { int: [0, MAX_INDEX] }, from: { int: [0, MAX_BYTE] }, text: { string: MAX_CLIP_CHARS }, total: { int: [0, MAX_BYTE] }, next: { optional: { int: [0, MAX_BYTE] } } },
  'transcript.rowsPage': { ...ITEM, from: { int: [0, MAX_INDEX] }, rows: { array: 'object', max: 1000 }, next: { optional: { int: [0, MAX_INDEX] } } },
  'transcript.status': { epoch: EPOCH, status: { enum: TRANSCRIPT_STATUS }, note: { optional: { string: 500 } } },
  'transcript.working': { working: { nullable: { shape: WORKING } }, live: { optional: 'boolean' } },
  'transcript.todos': { todos: { array: { shape: TODO }, max: MAX_INDEX } },
  'transcript.bookmarks': { ids: { array: { string: 64 }, max: MAX_INDEX } },
  'transcript.reveal': { ...ITEM, terms: { optional: { array: { string: 400 }, max: 50 } } },
  'transcript.copied': { ...ITEM, ok: 'boolean' },
  'transcript.rewindAsk': { ...ITEM, text: { string: MAX_CLIP_CHARS }, later: { int: [0, MAX_INDEX] }, edits: 'boolean', ready: 'boolean', reason: { optional: { enum: REWIND_RESULTS } } },
  'transcript.rewindResult': { ...ITEM, result: { enum: REWIND_RESULTS } },
  // The answer to each request to write the host's clipboard, in the order asked (`transcript.clip`, `sq.copy`): the Copy button says how it went.
  'transcript.clipped': { ok: 'boolean' },
  // A prompt with pictures or files copied: the page puts it on the clipboard (only a page can write a picture or HTML there).
  'transcript.clipboard': { ...ITEM, text: { string: MAX_CLIP_CHARS }, pictures: { array: { shape: { n: { int: [1, MAX_INDEX] }, mime: { string: 40 }, data: { string: MAX_PICTURE_CHARS } } }, max: MAX_INDEX } },
  history: {
    query: { string: MAX_TEXT_CHARS }, state: { enum: HISTORY_STATES }, mode: { enum: HISTORY_MODES }, more: 'boolean',
    rows: { array: { shape: HISTORY_ROW }, max: HISTORY_MAX_N },
  },
  // Up-arrow recall: the page asked for `count` messages below entry `below` (null: the newest); `end` when no older one exists.
  'recall.page': { below: { nullable: { int: [0, RECALL_MAX] } }, items: { array: { shape: RECALL_ITEM }, max: RECALL_PAGE_MAX }, end: 'boolean' },
  // The messages from entry `from` on changed (new, or read again): the page replaces what it holds from there.
  'recall.tail': { from: { int: [0, RECALL_MAX] }, items: { array: { shape: RECALL_ITEM }, max: RECALL_MAX } },
  // The keybinding of the History command: the page opens the popover, or closes it when it is open.
  'history.toggle': {},
  // ---- Report Issue ----
  'report.enabled': { on: 'boolean' },
  'report.show': { code: { optional: { string: 80 } }, feature: { optional: { enum: FEATURE_IDS } } },
  'report.data': {
    problems: { array: { shape: REPORT_PROBLEM }, max: 1000 }, selected: { string: 200 }, feature: { enum: FEATURE_IDS }, diagnostics: { string: MAX_CLIP_CHARS },
  },
  'report.preview': { text: { string: MAX_CLIP_CHARS }, seq: { int: [0, MAX_INDEX] } },
  'report.done': { state: { enum: ['opened', 'clipboard', 'failed', 'review'] }, files: { array: { string: 80 }, max: 1001 }, folder: { string: MAX_PATH_CHARS } },
  // ---- E7b (Bookmarks pane) ----
  ...BOOKMARK_OUTBOUND,
  ...agents.AGENTS_OUTBOUND,
  ...card.OUTBOUND,
  ...sq.OUTBOUND,
  ...digest.OUTBOUND,
});

/** A typed event the host raises for later epics to act on (no webview involved). */
const EVENTS = Object.freeze({
  addDirPicked: 'addDir.picked', newChatRequested: 'chat.newRequested', newChatStarted: 'chat.started', sessionFollowed: 'session.followed', sessionMoved: 'session.moved', ...composer.EVENTS, ...card.EVENTS,
});

const refused = (reason) => ({ ok: false, reason });
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** `{ v, type, ...payload }`: the one way a host message is made. A payload that does not fit its schema is a programming error. */
function message(type, payload = {}) {
  if (typeof type !== 'string' || !has(OUTBOUND, type)) throw new Error(`unknown host message type ${type}`);
  const body = pick(OUTBOUND[type], payload);
  if (!body) throw new Error(`the payload of host message ${type} does not fit its schema`);
  return { ...body, v: PROTOCOL_VERSION, type };
}

/**
 * Check a message that came from the webview. Returns `{ ok: true, msg }` with only the known keys of its type, or
 * `{ ok: false, reason }` (`shape`, `version`, `type`, `payload`). Extra keys are dropped, not passed on. O(keys).
 */
function parseInbound(raw) {
  if (!isObject(raw)) return refused('shape');
  if (raw.v !== PROTOCOL_VERSION) return refused('version');
  if (typeof raw.type !== 'string' || !has(INBOUND, raw.type)) return refused('type');
  const body = pick(INBOUND[raw.type], raw);
  return body ? { ok: true, msg: { ...body, v: PROTOCOL_VERSION, type: raw.type } } : refused('payload');
}

/** A title the panel may show: a clean one-liner of at most MAX_TITLE_CHARS, never empty. */
function cleanTitle(value, fallback) {
  const cleaned = typeof value === 'string' ? text.cleanDisplay(value) : '';
  return (cleaned || fallback).slice(0, MAX_TITLE_CHARS);
}

/**
 * Steps from one state version to the next: `MIGRATIONS[n](state)` returns the state of version n + 1. None yet. A change of the state
 * shape bumps STATE_VERSION and adds one step, so a tab saved by the previous version is migrated on restore instead of closed.
 */
const MIGRATIONS = Object.freeze({
  // Version 2 (D-1): the scroll position of the transcript, so that switching tabs away and back loses nothing (E3).
  1: (state) => ({ ...state, v: 2, scroll: null }),
});

/** `raw` brought to STATE_VERSION through `migrations`, or undefined when a step is missing or does not move up by one. O(versions). */
function migrate(raw, migrations = MIGRATIONS) {
  let state = raw;
  for (let steps = 0; isObject(state) && Number.isInteger(state.v) && state.v < STATE_VERSION; steps += 1) {
    const step = migrations[state.v];
    const next = steps <= STATE_VERSION && typeof step === 'function' ? step(state) : undefined;
    if (!isObject(next) || next.v !== state.v + 1) return undefined;
    state = next;
  }
  return state;
}

/**
 * The state a panel keeps across a reload: `{ v, sessionId?, draftId?, jobId?, title, cwd?, bookmarksOpen, scroll }`. A panel is either a session
 * (`sessionId`) or an empty new chat (`draftId`). `jobId` (optional, so the version stays 1) is the background job behind the session:
 * a `/clear` gives the job a new session id and the tab follows the job. An older version is migrated first. Returns the cleaned state, or undefined when it
 * cannot be trusted (a newer version, a missing step, no identity, a bad id or path); the caller then closes the restored tab. O(fields).
 */
function parseState(raw, { migrations } = {}) {
  const current = migrate(raw, migrations);
  if (!isObject(current) || current.v !== STATE_VERSION) return undefined;
  const hasSession = current.sessionId !== undefined;
  const hasDraft = current.draftId !== undefined;
  if (hasSession === hasDraft) return undefined;
  if (hasSession && !ids.isSessionId(current.sessionId)) return undefined;
  if (hasDraft && !(typeof current.draftId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(current.draftId))) return undefined;
  if (current.cwd !== undefined && !ids.isAbsolutePath(current.cwd)) return undefined;
  if (current.jobId !== undefined && !(hasSession && ids.isJobId(current.jobId))) return undefined;
  if (typeof current.title !== 'string' || current.title.length > MAX_FIELD_CHARS) return undefined;
  const state = { v: STATE_VERSION, title: cleanTitle(current.title, hasDraft ? 'New session' : 'session'), bookmarksOpen: current.bookmarksOpen === true };
  if (hasSession) state.sessionId = current.sessionId;
  else state.draftId = current.draftId;
  if (current.cwd !== undefined) state.cwd = current.cwd;
  state.scroll = cleanScroll(current.scroll);
  const draft = composer.parseDraft(current.composer);
  if (draft) state.composer = draft;
  const seen = digest.parseState(current.digest);
  if (seen) state.digest = seen;
  if (current.jobId !== undefined) state.jobId = current.jobId;
  return state;
}

/** The saved scroll position cleaned to its shape, or null when it is missing or does not fit (the list then starts at the end). */
function cleanScroll(raw) {
  const value = raw === undefined || raw === null ? MISFIT : sanitize({ shape: SCROLL }, raw);
  return value === MISFIT ? null : value;
}

/** The key one panel is filed under: its session id, or `draft:<id>` for an empty new chat. */
const keyOfState = (state) => state.sessionId || `draft:${state.draftId}`;

/** `{ type, ...payload }` of a host-side event (see EVENTS). */
const event = (type, payload) => ({ ...payload, type });

module.exports = {
  PROTOCOL_VERSION, MENU_ITEMS, STATE_VERSION, MAX_TITLE_CHARS, HISTORY_PAGE_ROWS, RECALL_PAGE_MAX, INBOUND, OUTBOUND, EVENTS, MIGRATIONS, ADD_DIR_STATES, NEW_CHAT_STATES,
  TRANSCRIPT_STATUS, MAX_INDEX, MAX_CLIP_CHARS, check, sanitize, MISFIT, message, parseInbound, parseState, migrate, cleanTitle, cleanScroll, keyOfState, event,
};
