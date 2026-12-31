'use strict';
// Pure helpers of Familiar: no `vscode` import, so `node --test` covers them.
const path = require('path');
const ids = require('./ids');
const text = require('./text');

const MS_PER_MINUTE = 60000;
const MS_PER_DAY = 86400000;
// File times and the clock of this process can differ by a couple of seconds.
const MARK_SLACK_MS = 2000;
const MINUTES_PER_HOUR = 60;
const HOURS_SHOWN_AS_HOURS = 48;
const HOURS_PER_DAY = 24;
const UNGROUPED = 'Ungrouped';

// Session states (the shared conformance corpus tests these keys). A row's bullet is not the state itself but its status and
// place, see `statusOf`, `locationOf` and `isForked` below.
const STATES = {
  panel: { label: 'In Claude Code panel' },
  waiting: { label: 'Needs input' },
  working: { label: 'Working' },
  done: { label: 'Completed' },
  stopped: { label: 'Stopped or failed' },
  saved: { label: 'Saved conversation' },
  interrupted: { label: 'Interrupted by you' },
  rewound: { label: 'Rewound or forked' },
};
// The bullet (owner's sheet, 2026-12-22): colour = status, shape = where the session's folder lies and whether it was forked.
// Running is one spinning arc for every shape. The colours and the drawings are in tools/status-icons/generate.js.
const STATUSES = {
  idle: { label: 'Idle' },
  running: { label: 'Running' },
  input: { label: 'Needs input' },
  done: { label: 'Done' },
  killed: { label: 'Killed' },
  archived: { label: 'Archived' },
};
const LOCATIONS = {
  root: { label: 'This window\'s folder' },
  inside: { label: 'Below this window\'s folder' },
  outside: { label: 'Outside this window\'s folders' },
};
// Statuses as the status sort and a folder's tooltip order them: what waits for you, what is at work, then what ended (failures first), then what rests.
const STATUS_ORDER = ['input', 'running', 'killed', 'done', 'idle', 'archived'];
const STATUS_OF_STATE = { waiting: 'input', done: 'done', stopped: 'killed' };
const TOOLTIP_VALUE_CHARS = 120;
const ELLIPSIS = '…';

const END_STATE = { done: 'done', failed: 'stopped', waiting: 'waiting', interrupted: 'interrupted' };
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);
// The text of the record Claude Code writes when the user stops a turn (Esc), with or without a tool call in flight.
const INTERRUPT_TEXTS = new Set(['[Request interrupted by user]', '[Request interrupted by user for tool use]']);
const SHORT_ID_CHARS = 8;

/** State key of a saved conversation's end state; only END_STATE's own keys count, so `constructor` and the like give `saved`. O(1). */
function endStateKey(endState) {
  return typeof endState === 'string' && Object.hasOwn(END_STATE, endState) ? END_STATE[endState] : 'saved';
}

// Shared corpus rule (FORMAT.md "Wrong types"): a field of the wrong type counts as absent; JavaScript truthiness does not apply.
/** True for a non-empty string (`waitingFor`, `rewoundTo`). */
const isNonEmptyString = (value) => typeof value === 'string' && value !== '';
/** True for JSON `true` only (`inPanel`, `inOtherWindow`, `continued`): the number 1 and a string are not set. */
const isFlag = (value) => value === true;
/** True when the row is open in a chat panel of this or another window. */
const inAPanel = (s) => isFlag(s.inPanel) || isFlag(s.inOtherWindow);
/**
 * True when the row has a process: `pid` is a positive safe integer, the rule of every process check (`host.js`,
 * `sources.js`). The corpus (FORMAT.md) says "non-zero integer"; it has no negative or huge pid, so the stricter rule agrees with every case.
 */
const hasPid = (s) => Number.isSafeInteger(s.pid) && s.pid > 0;

/** State key of a session: open in a chat panel, a background state, or how a saved conversation ended. */
function stateOf(s) {
  if (!s) return 'saved';
  if (inAPanel(s)) return 'panel';
  // Continued in a newer session after a compaction: the old row is superseded, its stopped job record too (continuation.js).
  const superseded = isFlag(s.continued) && isNonEmptyString(s.rewoundTo) && !hasPid(s);
  if (s.kind !== 'background') return isNonEmptyString(s.rewoundTo) ? 'rewound' : endStateKey(s.endState);
  const state = backgroundStateOf(s);
  return superseded && state !== 'working' && state !== 'waiting' ? 'rewound' : state;
}

/**
 * True when the CLI says the process is idle and no background task of the session is known to run (`pendingTasks`, set by the
 * listing, sources.js). Such a row is not working, whatever its job `state` says: a job only renamed and never prompted stays
 * listed `working` (seen 2026-12-25). Running sub-agents read `status: busy` (CLI 2.1.348, input-channel.js).
 */
const isIdleProcess = (s) => s.status === 'idle' && !(Number.isSafeInteger(s.pendingTasks) && s.pendingTasks > 0);
/** True while the session does something now: its process is busy, or its job says `working` and the process is not idle. */
const runsNow = (s) => s.status === 'busy' || (s.state === 'working' && !isIdleProcess(s));

/** State of a background job record from what `claude agents` says about it. O(1). */
function backgroundStateOf(s) {
  if (s.status === 'waiting' || isNonEmptyString(s.waitingFor) || s.state === 'blocked') return 'waiting';
  if (runsNow(s)) return 'working';
  if (s.state === 'failed' || s.state === 'stopped') return 'stopped';
  if (s.state === 'done' || isIdleProcess(s)) return 'done';
  return hasPid(s) ? 'working' : 'stopped';
}

/**
 * True for a job that is `done` only because its process is idle: the CLI never reported it finished (it lists it `working`, or
 * with no state), such as a `/loop` between two iterations. Stopping its process would end what it drives on its own, so the
 * stop guard keeps it (tasks.js) and it stays live without a pid (`isLiveJob`). O(1).
 */
const isIdleWorking = (s) => Boolean(s) && s.kind === 'background' && !inAPanel(s) && s.state !== 'done' && backgroundStateOf(s) === 'done';

/**
 * A background job listed as `blocked` with no process, status `waiting` or `waitingFor`: its turn ended and the CLI reaped the
 * process. `stateOf` keeps the corpus value `waiting` (the process checks rely on it); what the user is told does not. O(1).
 */
const isExitedBlocked = (s) => Boolean(s) && s.kind === 'background' && s.state === 'blocked' && !hasPid(s) && s.status !== 'waiting' && !isNonEmptyString(s.waitingFor);

/** True when the row waits for the user now: the one rule of the list's status, its word, its notice and the tab badge. O(1). */
const needsUser = (s) => stateOf(s) === 'waiting' && !isExitedBlocked(s);

/**
 * The status a bullet shows. `archived` is the caller's knowledge (the archive is a store mark, not a field of the row); a
 * superseded original is archived too. An open chat panel is not a status: the row shows what its process does (waiting,
 * busy) or else how its last turn ended. A live process with nothing pending is idle. O(1).
 */
function statusOf(s, { archived = false } = {}) {
  if (archived) return 'archived';
  const key = stateOf(s && { ...s, inPanel: false, inOtherWindow: false });
  if (key === 'rewound') return 'archived';
  if (s && s.kind !== 'background' && hasPid(s)) {
    if (s.status === 'waiting' || isNonEmptyString(s.waitingFor)) return 'input';
    if (s.status === 'busy') return 'running';
    // Without an `idle` from the CLI, an unfinished last turn of a live process may still be in flight: not called killed.
    if (key === 'stopped' && s.status !== 'idle') return 'idle';
  }
  if (isExitedBlocked(s)) return 'idle';
  // A background row that is `done` only because its process is idle was never reported finished by the CLI: idle, not Done.
  if (key === 'done' && s.kind === 'background' && s.state !== 'done') return 'idle';
  if (key === 'working') return runsNow(s) ? 'running' : 'idle';
  return STATUS_OF_STATE[key] || 'idle';
}

/** Where a session's folder lies: `root` (an open folder itself), `inside` (below one), else `outside` (also with no folder). O(folders). */
function locationOf(s, folders, p = path) {
  const cwd = s && typeof s.cwd === 'string' ? s.cwd : '';
  if (!cwd || !folders || !folders.length) return 'outside';
  if (folders.some((f) => sameFolder(cwd, f, p))) return 'root';
  return isInside(cwd, folders, p) ? 'inside' : 'outside';
}

/**
 * The session this conversation was forked from, else undefined: the last one its transcript's `forkedFrom` records name
 * (forks.js `forkParentsIn`, which drops the session's own id), else the source of an unmarked copy (`copiedFrom`,
 * forks.js). A continuation after a compaction has neither, so it is not a fork.
 */
function forkSourceOf(s) {
  if (!s) return undefined;
  const marked = Array.isArray(s.forkedFrom) ? s.forkedFrom.filter((id) => ids.isSessionId(id)) : [];
  return marked.at(-1) || (ids.isSessionId(s.copiedFrom) ? s.copiedFrom : undefined);
}

/** True when the conversation was forked from another one (`forkSourceOf`). */
function isForked(s) {
  return Boolean(forkSourceOf(s));
}

/** Name of the bullet's image (media/status/<name>-<light|dark>.svg): `running`, or `<location>[-fork]-<status>`. */
function iconNameOf(s, { folders = [], archived = false, p = path } = {}) {
  const status = statusOf(s, { archived });
  if (status === 'running') return status;
  return `${locationOf(s, folders, p)}${isForked(s) ? '-fork' : ''}-${status}`;
}

/** Where a session's folder lies for the wording of a screen reader and the tooltip: `inside`, `overlap` (it contains an open folder) or `outside`. */
function relationOf(s, folders, p = path) {
  if (!s || !s.cwd || !folders || !folders.length || isInside(s.cwd, folders, p)) return 'inside';
  return folders.some((f) => isInside(f, [s.cwd], p)) ? 'overlap' : 'outside';
}

/** The last real turn in a transcript chunk: a user or assistant message, not meta lines or slash-command echoes. */
function lastTurn(text) {
  const lines = String(text || '').split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let o;
    try {
      o = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (!o || (o.type !== 'user' && o.type !== 'assistant') || o.isSidechain || o.isMeta) continue;
    const c = o.message && o.message.content;
    if (o.type === 'user' && typeof c === 'string' && /^<(command-|local-command)/.test(c)) continue;
    return o;
  }
  return undefined;
}

/** True for the user record of an interrupt: its whole text is one of the two interrupt markers. O(blocks). */
function isInterrupt(record) {
  const c = record.message && record.message.content;
  const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b && b.type === 'text').map((b) => b.text) : [];
  return parts.length === 1 && typeof parts[0] === 'string' && INTERRUPT_TEXTS.has(parts[0].trim());
}

/**
 * How a saved conversation ended, from the tail of its transcript: `done` (Claude finished its turn), `waiting` (it
 * asked a question that was never answered), `interrupted` (the user stopped the turn) or `failed` (the turn never
 * finished: an API error, a tool call without its result, a prompt or tool result without a reply). Undefined when no
 * turn is found.
 */
function endStateOf(text) {
  const o = lastTurn(text);
  if (!o) return undefined;
  if (o.type === 'user') return isInterrupt(o) ? 'interrupted' : 'failed';
  if (o.isApiErrorMessage) return 'failed';
  const content = o.message && Array.isArray(o.message.content) ? o.message.content : [];
  const tools = content.filter((b) => b && b.type === 'tool_use');
  if (!tools.length) return 'done';
  return tools.some((t) => QUESTION_TOOLS.has(t.name)) ? 'waiting' : 'failed';
}

/**
 * True for a chat open in a chat panel of this or another window that is a conversation: it has a transcript. The chat
 * panel also runs processes that no tab shows and that hold no conversation yet (for example one started when the window
 * opens); they are listed by `claude agents` but are not chats, so Familiar shows them nowhere. O(1).
 */
function isOpenChat(s) {
  return Boolean(s && inAPanel(s) && s.sessionId && !s.empty);
}

/** Stable key of a conversation across renames, moves and restarts. */
function keyOf(s) {
  return String(s.sessionId || s.id || `pid:${s.pid}`);
}

/** Label: the session name, else its title, else its id, else its folder. */
function labelOf(s) {
  // `cwd` comes from Claude Code's data: a value that is not a string (a changed shape) must not break the tree.
  const candidates = [s.name, s.title, s.id, typeof s.cwd === 'string' ? path.basename(s.cwd) : ''];
  return candidates.map((c) => text.cleanDisplay(c)).find(Boolean) || 'session';
}

/** First non-empty line of `text`, without markdown emphasis, whitespace collapsed. */
function firstLine(text) {
  if (typeof text !== 'string') return '';
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) || '';
  return line.replace(/\*\*|__|`/g, '').replace(/^[#>*-]+\s*/, '').replace(/\s+/g, ' ').trim();
}

/**
 * One-line summary from a background job's state file: the open question, the result once done, else the detail. The open
 * question (`needs`) comes first when the file says `blocked` or when the listing says the session waits (`options.waiting`):
 * real files hold `state: working` next to a `needs` string while the listing says `blocked`.
 */
function summaryOf(job, { waiting = false } = {}) {
  if (!job || typeof job !== 'object') return '';
  const result = firstLine(job.output && job.output.result);
  if ((waiting || job.state === 'blocked') && job.needs) return text.cleanDisplay(firstLine(job.needs));
  if (job.state === 'done' && result) return text.cleanDisplay(result);
  return text.cleanDisplay(firstLine(job.detail) || result || firstLine(job.needs));
}

/** Last-activity time in epoch ms: the transcript's last write, else the job's last update, else the start. */
function recency(s) {
  for (const v of [s.lastActivity, s.updatedAt, s.startedAt]) if (Number.isFinite(v)) return v;
  return 0;
}

/** Last activity shown to the user: now while Claude is working, else `recency`. */
function lastActive(s, now = Date.now()) {
  return runsNow(s) ? now : recency(s);
}

const AGE_NOW = 'now';
/** An age in a sentence: `now`, else `5m ago`. */
const agoPhrase = (elapsed) => (elapsed === AGE_NOW ? elapsed : `${elapsed} ago`);

/** Short age such as `now` (under a minute, or a time in the future), `5m`, `13h` or `3d`: the steps of the session picker (panel-history.js `relativeTime`). */
function age(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const minutes = Math.floor((now - ms) / MS_PER_MINUTE);
  if (minutes < 1) return AGE_NOW;
  if (minutes < MINUTES_PER_HOUR) return `${minutes}m`;
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_SHOWN_AS_HOURS) return `${hours}h`;
  return `${Math.floor(hours / HOURS_PER_DAY)}d`;
}

/** Local time with its UTC offset, e.g. `2026-12-19 02:10 +07:00`. */
function localStamp(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  const offset = -d.getTimezoneOffset();
  const abs = Math.abs(offset);
  const sign = offset >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} `
    + `${sign}${pad(Math.floor(abs / MINUTES_PER_HOUR))}:${pad(abs % MINUTES_PER_HOUR)}`;
}

/** Row description, shown after the title: `· <how long ago it was last active>` (`· 1m`, `· 12h`, `· 7d`). */
function describe(s, now = Date.now()) {
  const ago = age(lastActive(s, now), now);
  return ago ? `· ${ago}` : '';
}

/** `value` as one clean line of at most `max` characters; a longer one ends in an ellipsis. */
function clip(value, max) {
  const line = text.cleanDisplay(value, Infinity);
  return line.length <= max ? line : `${text.cleanDisplay(line.slice(0, max - 1))}${ELLIPSIS}`;
}

/** What the status alone does not say: how an idle or killed conversation ended, or which newer chat superseded an archived one. */
function stateDetailOf(s) {
  const state = stateOf({ ...s, inPanel: false, inOtherWindow: false });
  if (state === 'rewound') {
    const how = isFlag(s.continued) ? 'continued in a newer chat after compaction' : 'rewound or forked into a newer chat';
    return `${how} (${String(s.rewoundTo).slice(0, SHORT_ID_CHARS)})`;
  }
  if (state === 'saved') return 'saved conversation';
  if (state === 'interrupted') return 'interrupted by you';
  if (state === 'stopped') return s.state === 'failed' || s.endState === 'failed' ? 'failed' : 'stopped';
  return '';
}

/** The State line of a row's tooltip: the status, then its detail. */
function stateTextOf(s, archived) {
  const status = statusOf(s, { archived });
  const detail = status === 'running' || status === 'input' || status === 'done' ? '' : stateDetailOf(s);
  return detail ? `${STATUSES[status].label}: ${detail}` : STATUSES[status].label;
}

/** The tooltip facts that the bullet's shape and the panel flags stand for, as `[key, value]` pairs (empty values are dropped later). */
function factRows(s, folders) {
  const source = forkSourceOf(s);
  return [
    ['Location', folders && folders.length ? LOCATIONS[locationOf(s, folders)].label : ''],
    ['Forked', source ? `from session ${source.slice(0, SHORT_ID_CHARS)}` : ''],
    ['Claude Code panel', inAPanel(s) ? 'open' : ''],
  ];
}

/**
 * What a row's tooltip shows, as data: `{ title, rows }` with `rows` = `[key, value]` pairs of clean single lines (at most
 * 120 characters each), in the order State, Location, Forked, Claude Code panel, Folder, Session id, Job id, Process, Last active, Started, Prompt, Summary;
 * a field without a value is left out. Never raw JSON or transcript text beyond the first prompt line. O(1).
 */
function tooltipRows(s, now = Date.now(), { folders = [], archived = false } = {}) {
  const last = lastActive(s, now);
  const started = Number.isFinite(s.startedAt) ? localStamp(s.startedAt) : '';
  const process = hasPid(s) ? `pid ${s.pid}${isFlag(s.inOtherWindow) ? ' (another VS Code window)' : ''}` : 'not running';
  const rows = [
    ['State', stateTextOf(s, archived)], ...factRows(s, folders), ['Folder', s.cwd], ['Session id', s.sessionId], ['Job id', s.kind === 'background' ? s.id : ''],
    ['Process', process], ['Last active', last ? `${localStamp(last)} (${agoPhrase(age(last, now))})` : ''], ['Started', started],
    ['Prompt', firstLine(s.firstPrompt)], ['Summary', s.summary],
  ];
  return {
    title: labelOf(s),
    rows: rows.map(([k, v]) => [k, clip(v, TOOLTIP_VALUE_CHARS)]).filter(([, v]) => v !== ''),
  };
}

const STATE_WORDS = { waiting: 'needs input', interrupted: 'interrupted', rewound: 'rewound' };

/** The state word shown in a row's description for the states that colour alone must not carry (needs input, failed, interrupted, rewound), else ''. */
function stateWord(s) {
  const state = stateOf(s);
  if (state === 'waiting' && !needsUser(s)) return '';
  if (state === 'rewound' && isFlag(s.continued)) return 'continued';
  if (STATE_WORDS[state]) return STATE_WORDS[state];
  return state === 'stopped' && (s.state === 'failed' || s.endState === 'failed') ? 'failed' : '';
}

/** `now`, `5 minutes`, `1 hour`, `3 days`: how long ago `ms` was, in words for a screen reader, in the steps of `age`; '' when unknown. */
function agoWords(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const minutes = Math.floor((now - ms) / MS_PER_MINUTE);
  if (minutes < 1) return AGE_NOW;
  const [n, unit] = minutes < MINUTES_PER_HOUR ? [minutes, 'minute'] : minutes < MINUTES_PER_HOUR * HOURS_PER_DAY ? [Math.floor(minutes / MINUTES_PER_HOUR), 'hour'] : [Math.floor(minutes / (MINUTES_PER_HOUR * HOURS_PER_DAY)), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

/**
 * What a screen reader says for a session row: `<title>, <status>, <process>[, forked][, in Claude Code panel][, open in Familiar panel][, folder not open in this window | parent folder of
 * this window's folder][, in <subpath>], last active now | <n> <unit> ago`. It starts with the visible label.
 */
function accessibleLabel(s, { folders = [], subpath = '', familiar = false, archived = false, now = Date.now() } = {}) {
  const relation = relationOf(s, folders);
  const where = relation === 'outside' ? ['folder not open in this window'] : relation === 'overlap' ? ['parent folder of this window\'s folder'] : [];
  const last = lastActive(s, now);
  const ago = agoWords(last, now);
  const status = STATUSES[statusOf(s, { archived })].label.toLowerCase();
  // The state word the row shows (rewound, interrupted, failed) is said too when the status name does not already say it (WCAG 1.3.1).
  const word = stateWord(s);
  return [labelOf(s), status, ...(word && word !== status ? [word] : []), hasPid(s) ? 'process running' : 'no process', ...(isForked(s) ? ['forked'] : []), ...(inAPanel(s) ? ['in Claude Code panel'] : []), ...(familiar ? ['open in Familiar panel'] : []), ...where,
    ...(subpath ? [`in ${subpath}`] : []), ...(ago ? [`last active ${agoPhrase(ago)}`] : [])].join(', ');
}

/** `[status noun, count]` per status present in `sessions`, most urgent first. O(n). */
function stateCounts(sessions) {
  const counts = new Map();
  for (const s of sessions) counts.set(statusOf(s), (counts.get(statusOf(s)) || 0) + 1);
  return STATUS_ORDER.filter((k) => counts.has(k)).map((k) => [STATUSES[k].label.toLowerCase(), counts.get(k)]);
}

/** True when `cwd` lies inside one of `folders` (absolute paths, in path module `p`). O(folders). */
function isInside(cwd, folders, p = path) {
  return folders.some((f) => ids.isInside(cwd, f, p));
}

/** True when the official chat panel can resume `s` here: only sessions of a folder open in this window. */
function canOpenInPanel(s, folders, p = path) {
  if (!s || !s.sessionId || !s.cwd) return false;
  return folders.some((f) => ids.isInside(s.cwd, f, p) && ids.isInside(f, s.cwd, p));
}

/** True when folders `a` and `b` are the same folder (a trailing separator and, for Windows paths, letter case do not matter). */
function sameFolder(a, b, p = path) {
  return ids.isInside(a, b, p) && ids.isInside(b, a, p);
}

/** True when `s` has a folder and an id but its folder is not exactly one of the open `folders`: Move to This Window's Folder applies. */
function isElsewhere(s, folders, p = path) {
  return Boolean(s && s.sessionId && s.cwd && folders && folders.length && !canOpenInPanel(s, folders, p));
}

/** True for a background row that works or waits for input (`state`, `status` or `waitingFor`), or is `isIdleWorking`, with or without a pid. */
function isLiveJob(s) {
  if (!s || s.kind !== 'background') return false;
  const state = stateOf({ ...s, pid: undefined });
  return state === 'working' || state === 'waiting' || isIdleWorking(s);
}

/** True when a listed row of the same session shows it running somewhere other than the process `pid` that just ended. */
function runsElsewhere(row, pid) {
  return hasPid(row) ? row.pid !== pid : isLiveJob(row);
}

/** The row of a chat open in a chat panel (this or another window) under title `label` that is not session `sessionId`, if any. */
function panelChatWithLabel(rows, label, sessionId) {
  return rows.find((x) => inAPanel(x) && x.sessionId !== sessionId && x.name === label);
}

/**
 * True when `rows` (one listing) could not be marked for chat panels: the process query failed (`panelUnknown`, see
 * `AgentsSource.snapshotOf`), so no row says `inPanel` or `inOtherWindow` and "open in no panel" cannot be told from "unknown".
 * A check that stops, closes or removes something because no panel row was found must do nothing then. O(rows).
 */
function panelStateUnknown(rows) {
  return Boolean(rows) && rows.some((r) => r.panelUnknown === true);
}

/** True for a background row whose job is running: it has a process id, or its state says working or blocked. */
function isRunningJob(s) {
  return Boolean(s) && s.kind === 'background' && (hasPid(s) || isLiveJob(s));
}

/** True while the live state (`claude agents --json`, the shared `stateOf`) says this row is working; panel flags do not hide it. O(1). */
function isWorkingJob(s) {
  return isRunningJob(s) && stateOf({ ...s, inPanel: false, inOtherWindow: false }) === 'working';
}

/** Session ids of the background rows of `sessions`. O(n). */
function backgroundIds(sessions) {
  return new Set(sessions.filter((s) => s.kind === 'background' && s.sessionId).map((s) => s.sessionId));
}

/** Rows of `sessions` now open in a chat panel (this or another window) whose session id was a background row in `before`. O(n). */
function movedToPanel(before, sessions) {
  return sessions.filter((s) => inAPanel(s) && s.sessionId && before.has(s.sessionId));
}

/**
 * Documented URL that opens the chat panel, on session `sessionId` when it is a valid session UUID, with `prompt` pre-filled
 * (not sent) in its prompt box when it is a non-blank string. A prompt is one line: every run of whitespace, newlines
 * included, becomes one space, and a lone surrogate is replaced so encoding cannot throw. O(length of prompt) time and space.
 */
function panelUri(scheme, sessionId, prompt) {
  const base = `${scheme}://anthropic.claude-code/open`;
  const params = [];
  if (ids.isSessionId(sessionId)) params.push(`session=${encodeURIComponent(sessionId)}`);
  const line = typeof prompt === 'string' ? prompt.toWellFormed().replace(/\s+/g, ' ').trim() : '';
  if (line) params.push(`prompt=${encodeURIComponent(line)}`);
  return params.length ? `${base}?${params.join('&')}` : base;
}

/** Running background session that a chat tab labelled `label` was opened for, if exactly one matches. */
function backgroundForTab(sessions, label, folders) {
  const hits = sessions.filter((s) => s.kind === 'background' && hasPid(s) && s.name === label && canOpenInPanel(s, folders));
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * One row per conversation: a running process is never hidden, and it hides the entries of the same session without one;
 * of several entries without a process only the most recently updated stays. O(n).
 */
function dedupeBySession(sessions) {
  // Running means a process id or a working or waiting job: a job without a pid is not a dead one.
  const runs = (s) => hasPid(s) || isLiveJob(s);
  const live = new Set(sessions.filter((s) => runs(s) && s.sessionId).map((s) => s.sessionId));
  const best = new Map();
  for (const s of sessions) {
    if (runs(s) || !s.sessionId || live.has(s.sessionId) || s.kind !== 'background') continue;
    const kept = best.get(s.sessionId);
    if (!kept || recency(s) > recency(kept)) best.set(s.sessionId, s);
  }
  return sessions.filter((s) => runs(s) || !s.sessionId || (!live.has(s.sessionId) && (s.kind !== 'background' || best.get(s.sessionId) === s)));
}

/** `kept` (the result of `dedupeBySession(all)`) with, on each row that hides other jobs of its conversation, their job ids in `hiddenJobs`. O(n). */
function withHiddenJobs(all, kept) {
  const shown = new Set(kept);
  const hidden = new Map();
  for (const s of all) if (!shown.has(s) && s.sessionId && s.id) hidden.set(s.sessionId, [...(hidden.get(s.sessionId) || []), s.id]);
  return kept.map((s) => (s.sessionId && hidden.has(s.sessionId) ? { ...s, hiddenJobs: hidden.get(s.sessionId) } : s));
}

/**
 * argv for a new `claude --bg`; `--` keeps a prompt that starts with `-` from being read as a flag. Without a prompt the session
 * starts idle and waits for its first message (checked on CLI 2.1.348: `backgrounded · <id> · <name> (idle — send a prompt to start)`).
 */
function newSessionArgs(prompt, name) {
  const args = ['--bg'];
  const clean = cleanName(name);
  if (clean) args.push(nameFlag(clean));
  // No prompt at all starts an idle session that waits for its first message; an empty text still keeps the separator (conformance corpus).
  if (prompt !== undefined && prompt !== null) args.push('--', String(prompt));
  return args;
}

/** argv that continues a saved conversation as a background session under the same id. */
function moveToBackgroundArgs(s, prompt) {
  const args = ['--resume', requireSessionId(s.sessionId), '--bg'];
  // A row's `name` of another type than a string is absent (corpus "Wrong types"), not the text "5".
  const clean = typeof s.name === 'string' ? cleanName(s.name) : '';
  if (clean) args.push(nameFlag(clean));
  if (prompt) args.push('--', prompt);
  return args;
}

/** argv that renames a background session in place: it wakes under the same id and runs `/rename`. */
function renameArgs(sessionId, name) {
  const id = requireSessionId(sessionId);
  const clean = cleanName(name);
  if (!clean) throw new Error('A session name cannot be empty');
  return ['--resume', id, '--bg', '--', `/rename ${clean}`];
}

/** Short id from `claude --bg` output (`claude attach <id>`), else undefined. */
function attachIdFrom(text) {
  const m = /claude attach ([0-9a-f]{6,64})\b/.exec(String(text || ''));
  return m ? m[1] : undefined;
}

/** A session or group name on one line: whitespace collapsed, control, bidi and invisible characters removed, trimmed. Never cut: the CLI keeps the first 200 characters itself. */
function cleanName(name) {
  return text.cleanDisplay(name, Infinity);
}

/** `--name=<clean name>` as ONE argv element: the CLI splits at the first `=`, so a name that starts with `-` or holds `=` cannot read as another flag. */
function nameFlag(clean) {
  return `--name=${clean}`;
}

/** `sessionId` when it is a valid session UUID; throws otherwise (it ends up in argv). */
function requireSessionId(sessionId) {
  if (!ids.isSessionId(sessionId)) throw new Error('Not a valid session id');
  return sessionId;
}

/**
 * True for a VS Code extension host command line (NUL- or space-separated) that says `--type=extensionHost`: how older
 * desktop builds and some other hosts name it. It is a fallback only. VS Code 1.151.1 desktop runs its extension hosts as
 * `--type=utility --utility-sub-type=node.mojom.NodeService`, the same line as its pty host and other helpers, so this
 * returns false there and no command-line rule can tell them apart (matching NodeService would also match the pty host
 * whose child is a terminal's `claude`). A window is then recognised only through its registry heartbeat
 * (`windows.js`); a chat in a window that is not recognised is an unknown-home row (`runsInUnknownPlace`).
 */
function isExtensionHost(cmdline) {
  return /(^|[\s\0])--type=extensionHost([\s\0]|$)/.test(String(cmdline || ''));
}

/**
 * True for an interactive row with a live process that is neither in this window's chat panel nor in a window Familiar
 * identified: a `claude` in a terminal, or a chat of a window without Familiar. Its home is unknown, so opening it again
 * would start a second process on one conversation (a fork). O(1).
 */
function runsInUnknownPlace(s) {
  return Boolean(s) && s.kind !== 'background' && Boolean(s.sessionId) && hasPid(s) && !inAPanel(s);
}

/** Claude Code's project folder name for a working directory. */
function encodeProjectDir(dir) {
  return String(dir).replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * Project folder names that can hold sessions of `root` or its subfolders (a trailing separator on `root` is ignored).
 * Names compare case-insensitively when `fold` is true (default for Windows paths: VS Code reports `c:\\...` while Claude Code
 * may have created `C--...`). O(names).
 */
function projectDirsUnder(names, root, p = path, fold = p === path.win32) {
  const key = (n) => (fold ? n.toLowerCase() : n);
  const prefix = key(encodeProjectDir(p.resolve(root)));
  return names.filter((n) => key(n) === prefix || key(n).startsWith(`${prefix}-`));
}

/** Every distinct `"cwd":"..."` value in a transcript chunk, in order of appearance. */
function extractCwds(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)) {
    try {
      const cwd = JSON.parse(`"${m[1]}"`);
      if (!out.includes(cwd)) out.push(cwd);
    } catch {
      // a cut-off or malformed value at the end of the chunk is skipped
    }
  }
  return out;
}

/** The working directory a project folder named `dirName` belongs to, among `cwds` (its encoding must match; case-insensitively when `fold`). */
function cwdForProjectDir(dirName, cwds, fold = false) {
  const key = (n) => (fold === true ? n.toLowerCase() : n);
  const want = key(dirName);
  return cwds.find((c) => key(encodeProjectDir(c)) === want);
}

// Deepest nesting of arrays and objects that `parseAgents` accepts (shared corpus, FORMAT.md): 256 is JSON, 257 is not.
const MAX_JSON_DEPTH = 256;
const CHAR_QUOTE = 0x22;
const CHAR_BACKSLASH = 0x5c;
const CHAR_OPEN_ARRAY = 0x5b;
const CHAR_OPEN_OBJECT = 0x7b;
const CHAR_CLOSE_ARRAY = 0x5d;
const CHAR_CLOSE_OBJECT = 0x7d;

/**
 * True when `json` nests more than `limit` arrays and objects at once. Counted on the text, outside strings (a string
 * ends at an unescaped quote), not on the parsed value, so a deep value that a duplicate key discards still counts.
 * One pass, no recursion: O(n) time, O(1) space. Malformed text may count wrongly; `JSON.parse` rejects it anyway.
 */
function exceedsNesting(json, limit = MAX_JSON_DEPTH) {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < json.length; i += 1) {
    const c = json.charCodeAt(i);
    if (inString) {
      if (c === CHAR_BACKSLASH) i += 1;
      else if (c === CHAR_QUOTE) inString = false;
    } else if (c === CHAR_QUOTE) {
      inString = true;
    } else if (c === CHAR_OPEN_ARRAY || c === CHAR_OPEN_OBJECT) {
      depth += 1;
      if (depth > limit) return true;
    } else if ((c === CHAR_CLOSE_ARRAY || c === CHAR_CLOSE_OBJECT) && depth > 0) {
      depth -= 1;
    }
  }
  return false;
}

/** Parse `claude agents --json` output as strict JSON (RFC 8259, nesting at most 256); text that is not JSON, or nests deeper, is `did not return valid JSON`; anything but an array is an error. O(n). */
function parseAgents(stdout) {
  const invalid = () => new Error('claude agents --json did not return valid JSON');
  const text = String(stdout);
  if (exceedsNesting(text)) throw invalid();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw invalid();
  }
  if (!Array.isArray(data)) throw new Error('claude agents --json did not return an array');
  // Only JSON objects are rows: null, scalars and nested arrays are dropped (shared corpus `parseAgents/drops-array-entries`).
  return data.filter((s) => s !== null && typeof s === 'object' && !Array.isArray(s));
}

/** By name (natural order, case-insensitive), then most recent first. */
function byName(a, b) {
  return labelOf(a).localeCompare(labelOf(b), undefined, { numeric: true, sensitivity: 'base' }) || (recency(b) - recency(a));
}

/** Most recently active first, then by name. */
function byLastActive(a, b) {
  return (lastActive(b) - lastActive(a)) || byName(a, b);
}

/** By status (`STATUS_ORDER`), then by name. */
function byStatus(a, b) {
  return (STATUS_ORDER.indexOf(statusOf(a)) - STATUS_ORDER.indexOf(statusOf(b))) || byName(a, b);
}

/** The statuses `keys` in words, as the sort menu shows an order. */
const orderWords = (keys) => keys.map((key) => STATUSES[key].label.toLowerCase()).join(' → ');

// Sort modes of setting `sortBy`; `name` and `lastActive` are the values of versions before 2.0.
const SORTS = {
  nameAsc: { label: 'Name A → Z', compare: byName },
  nameDesc: { label: 'Name Z → A', compare: (a, b) => byName(b, a) },
  timeDesc: { label: 'Last active, newest first', compare: byLastActive },
  timeAsc: { label: 'Last active, oldest first', compare: (a, b) => byLastActive(b, a) },
  statusAsc: { label: `Status: ${orderWords(STATUS_ORDER)}`, compare: byStatus },
  statusDesc: { label: `Status: ${orderWords([...STATUS_ORDER].reverse())}`, compare: (a, b) => byStatus(b, a) },
};
const SORT_ALIASES = { name: 'nameAsc', lastActive: 'timeDesc' };

/** Sort mode key for a setting value (unknown values fall back to `nameAsc`). */
function sortKey(sortBy) {
  const key = SORT_ALIASES[sortBy] || sortBy;
  return SORTS[key] ? key : 'nameAsc';
}

/** Session comparator for setting `sortBy`. */
function comparator(sortBy) {
  return SORTS[sortKey(sortBy)].compare;
}

/** True when session `s` was used after its archive `mark`: its transcript is newer than the mark by more than the clock slack. */
function markCleared(s, mark) {
  return Number.isFinite(s.lastActivity) && s.lastActivity > mark + MARK_SLACK_MS;
}

/** Keys of the archive marks of `store` that the use of their session has cleared (to be deleted). O(sessions). */
function clearedArchiveMarks(sessions, store) {
  const marks = store.archived || {};
  return sessions.map(keyOf).filter((k, i) => marks[k] && markCleared(sessions[i], marks[k]));
}

/**
 * True when a background session belongs in Archived: archived by hand, or idle (no process) longer than `days`
 * and not unarchived within that window. `days` 0 turns the automatic part off.
 */
function isArchived(s, store, days, now = Date.now()) {
  const key = keyOf(s);
  const mark = store.archived && store.archived[key];
  if (mark && !markCleared(s, mark)) return true;
  const limit0 = Number(days);
  if (!(limit0 > 0) || hasPid(s) || isLiveJob(s)) return false;
  const limit = now - limit0 * MS_PER_DAY;
  const unarchived = (store.unarchivedAt && store.unarchivedAt[key]) || 0;
  return recency(s) > 0 && recency(s) < limit && unarchived < limit;
}

/** Background sessions by user group, in the stored group order, `Ungrouped` last; empty groups kept. O(S log S) time for S sessions (one sort per group), O(S) space. */
function groupBackground(sessions, store, compare = byName) {
  const order = [...(store.groups || [])];
  const by = new Map(order.map((g) => [g, []]));
  const loose = [];
  for (const s of sessions) {
    const g = store.assign && store.assign[keyOf(s)];
    if (g && by.has(g)) by.get(g).push(s);
    else loose.push(s);
  }
  const out = order.map((g) => ({ name: g, sessions: by.get(g).sort(compare) }));
  if (loose.length) out.push({ name: UNGROUPED, sessions: loose.sort(compare) });
  return out;
}

/**
 * Explorer-like folder tree of sessions under `root`: a node per folder that holds sessions or leads to one; chains
 * of folders without sessions are compacted into one `a/b/c` node, as Explorer's compact folders do.
 * O(S + F * d + N log N) time, S = sessions, F = distinct folders, d = folder depth below `root`, N = nodes (a sort per node); O(N + S) space.
 */
function buildProjectTree(root, sessions, compare = byName, p = path) {
  const top = { name: p.basename(root), path: root, folders: new Map(), sessions: [] };
  // The node of a folder is looked up once per distinct `cwd` (null: outside `root`); sessions share it. O(S + F * d) for F distinct folders.
  const nodes = new Map();
  const nodeOf = (cwd) => {
    if (cwd && !ids.isInside(cwd, root, p)) return null;
    let node = top;
    for (const part of p.relative(root, cwd || root).split(p.sep).filter(Boolean)) {
      if (!node.folders.has(part)) node.folders.set(part, { name: part, path: p.join(node.path, part), folders: new Map(), sessions: [] });
      node = node.folders.get(part);
    }
    return node;
  };
  for (const s of sessions) {
    if (!nodes.has(s.cwd)) nodes.set(s.cwd, nodeOf(s.cwd));
    const node = nodes.get(s.cwd);
    if (node) node.sessions.push(s);
  }
  const finish = (node) => {
    let folders = [...node.folders.values()].map(finish);
    folders = folders.map((f) => {
      let cur = f;
      while (!cur.sessions.length && cur.folders.length === 1) {
        const only = cur.folders[0];
        cur = { ...only, name: `${cur.name}/${only.name}` };
      }
      return cur;
    });
    folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return { name: node.name, path: node.path, folders, sessions: node.sessions.sort(compare) };
  };
  return finish(top);
}

/** Total sessions inside a project tree node. */
function countSessions(node) {
  return node.sessions.length + node.folders.reduce((n, f) => n + countSessions(f), 0);
}

module.exports = {
  STATES, STATUSES, LOCATIONS, UNGROUPED, isOpenChat, stateOf, statusOf, needsUser, locationOf, isForked, iconNameOf, relationOf, lastTurn, endStateOf, keyOf, labelOf, firstLine, summaryOf, recency, lastActive, age, localStamp, describe,
  tooltipRows, stateCounts, stateWord, agoWords, accessibleLabel, isInside, canOpenInPanel, sameFolder, isElsewhere, isLiveJob, isRunningJob, isWorkingJob, isIdleWorking, panelStateUnknown, panelChatWithLabel, runsElsewhere, backgroundIds, movedToPanel, panelUri, backgroundForTab, dedupeBySession, withHiddenJobs, newSessionArgs, moveToBackgroundArgs,
  renameArgs, attachIdFrom, cleanName, isExtensionHost, runsInUnknownPlace, encodeProjectDir, projectDirsUnder, extractCwds, cwdForProjectDir, parseAgents, hasPid, isFlag, inAPanel, exceedsNesting, MAX_JSON_DEPTH,
  byName, byLastActive, STATUS_ORDER, SORTS, sortKey, comparator, isArchived, clearedArchiveMarks, groupBackground, buildProjectTree, countSessions,
};
