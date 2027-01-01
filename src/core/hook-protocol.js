'use strict';
// The approval hook protocol between the CLI's PermissionRequest hook program (media/hook) and the extension (no `vscode` import).
// Layout of one spool folder (mode 0700, owned by the user):
//   lease/<window>   expiry in epoch seconds, one file per listening window, rewritten while it listens. No window listening now or
//                    lately: the hook never waits; none now but one lately: it waits for one to return.
//   req/<id>.json    the raw stdin of one blocking request, present only while the hook waits
//   dec/<id>         `<signature>\n<decision JSON>`, written once (first writer wins, see hook-spool.js); the hook prints the JSON only when
//                    the signature verifies under its public key (spool-auth.js)
//   cancel/<id>      the extension asks the hook to stop waiting (answered elsewhere, no panel, too large)
//   events.jsonl     one metadata line per event (never the tool input), appended by every hook process
// Everything read from these files is untrusted input: size caps and schema checks here, before anything is shown or acted on.
const ids = require('./ids');
const permissionRules = require('./permission-rules');

const PROTOCOL = 1;
/** See LIMITS.REQUEST_BYTES. */
const REQUEST_BYTES = 64 * 1024 * 1024;
const LIMITS = Object.freeze({
  /**
   * The most one request file may hold. A tool input is text the model wrote, so it is bounded by the context window; this bound only keeps a
   * runaway file from filling the host's memory (the file is read whole to parse it). A request below it is always answerable in a card.
   */
  REQUEST_BYTES,
  /**
   * The decision text the hook would print. An approved plan and an answered question repeat the whole tool input (the CLI needs `updatedInput` for
   * both tools), so this is the request bound plus room for the answer around it. media/hook/familiar-hook.js has the same number.
   */
  DECISION_BYTES: REQUEST_BYTES + 1024 * 1024,
  /** One line of events.jsonl, and the most that one scan reads from the file. */
  EVENT_LINE_CHARS: 2048,
  EVENTS_SCAN_BYTES: 1024 * 1024,
  /** Characters of a free text typed in a card (the note of a refusal, an "other" answer). */
  NOTE_CHARS: 2000,
});
const CARD_ID = /^\d{10,20}-\d{1,10}$/;
const TOOL_NAME_CHARS = 200;
const MODE_CHARS = 40;
const AGENT_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** The id of the tool call a request is about, when the CLI sends it (it is evidence about that one call, hook-asked.js). */
const TOOL_USE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const EVENT_NAMES = Object.freeze(['PermissionRequest', 'PostToolUse', 'PostToolUseFailure', 'SessionStart', 'Stop', 'Interrupt', 'PermissionDenied']);
const EVENT_WHATS = Object.freeze(['request', 'end', 'state']);
const END_REASONS = Object.freeze(['decided', 'cancelled', 'timeout', 'term', 'lease', 'noack']);
const EDIT_TOOLS = Object.freeze(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const refused = (reason) => ({ ok: false, reason });

/** True for the id a hook gives a request: its start time in nanoseconds, a dash and its process id. */
const isCardId = (value) => typeof value === 'string' && CARD_ID.test(value);

/** The paths of a spool folder. A card id is checked first, so no id can name a file outside its folder. */
function spoolPaths(dir, path = require('path')) {
  const named = (sub) => (id) => {
    if (!isCardId(id)) throw new Error('not a card id');
    return path.join(dir, sub, id);
  };
  return {
    dir,
    leaseDir: path.join(dir, 'lease'),
    events: path.join(dir, 'events.jsonl'),
    reqDir: path.join(dir, 'req'),
    decDir: path.join(dir, 'dec'),
    cancelDir: path.join(dir, 'cancel'),
    ackDir: path.join(dir, 'ack'),
    req: (id) => `${named('req')(id)}.json`,
    dec: named('dec'),
    cancel: named('cancel'),
    ack: named('ack'),
  };
}

/** What kind of card a tool's request is. */
function kindOf(toolName) {
  if (toolName === 'AskUserQuestion') return 'question';
  if (toolName === 'ExitPlanMode') return 'plan';
  return 'permission';
}

/**
 * A request file's content as a clean request: `{ sessionId, cwd?, mode?, toolName, toolInput }`, or `{ ok: false, reason }`
 * (`size`, `json`, `shape`, `session`, `tool`, `input`). `always` is
 * the CLI's own "don't ask again" proposal, only when all of it can be offered (permission-rules.js). The tool input stays whole (the card shows it verbatim); it is data, never
 * evaluated, and its text is bounded by the request cap. O(size).
 */
function parseRequest(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > LIMITS.REQUEST_BYTES) return refused('size');
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return refused('json');
  }
  if (!isObject(payload)) return refused('shape');
  if (!ids.isSessionId(payload.session_id)) return refused('session');
  if (typeof payload.tool_name !== 'string' || !payload.tool_name || payload.tool_name.length > TOOL_NAME_CHARS) return refused('tool');
  if (!isObject(payload.tool_input)) return refused('input');
  const request = { ok: true, sessionId: payload.session_id.toLowerCase(), toolName: payload.tool_name, toolInput: payload.tool_input };
  if (ids.isAbsolutePath(payload.cwd)) request.cwd = payload.cwd;
  if (typeof payload.permission_mode === 'string' && payload.permission_mode.length <= MODE_CHARS) request.mode = payload.permission_mode;
  if (typeof payload.tool_use_id === 'string' && TOOL_USE_ID.test(payload.tool_use_id)) request.toolUseId = payload.tool_use_id;
  // Present only for a sub-agent's request.
  if (typeof payload.agent_id === 'string' && AGENT_ID.test(payload.agent_id)) {
    request.agentId = payload.agent_id;
    if (typeof payload.agent_type === 'string' && payload.agent_type.length <= TOOL_NAME_CHARS) request.agentType = payload.agent_type;
  }
  const always = permissionRules.offerable(payload.permission_suggestions);
  if (always) request.always = always;
  return request;
}

/**
 * One line of events.jsonl as `{ t, id, ev, what, reason?, session?, tool?, mode? }`, or undefined (a torn line, a wrong type, an
 * unknown event). Strings are bounded; nothing else is kept. O(length).
 */
function parseEventLine(line) {
  if (typeof line !== 'string' || line.length > LIMITS.EVENT_LINE_CHARS) return undefined;
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isObject(value) || value.v !== PROTOCOL || !EVENT_NAMES.includes(value.ev) || !EVENT_WHATS.includes(value.what)) return undefined;
  const event = { ev: value.ev, what: value.what, id: value.id === '-' || isCardId(value.id) ? value.id : undefined };
  if (event.id === undefined) return undefined;
  if (typeof value.t === 'number' && Number.isFinite(value.t)) event.t = value.t;
  else if (typeof value.t === 'string' && /^\d{1,20}$/.test(value.t)) event.t = Number(value.t);
  if (value.reason !== undefined) {
    if (!END_REASONS.includes(value.reason)) return undefined;
    event.reason = value.reason;
  }
  if (typeof value.session === 'string' && ids.isSessionId(value.session)) event.session = value.session.toLowerCase();
  if (typeof value.tool === 'string' && value.tool.length <= TOOL_NAME_CHARS) event.tool = value.tool;
  if (typeof value.agent === 'string' && AGENT_ID.test(value.agent)) event.agent = value.agent;
  if (typeof value.mode === 'string' && value.mode.length <= MODE_CHARS && /^[A-Za-z]*$/.test(value.mode)) event.mode = value.mode;
  return event;
}

/** The hook's output for a decision: what the CLI reads from stdout, as one JSON line. */
const wrap = (decision) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
/** The text every valid decision file starts with (the hook checks it before printing: a file that does not is ignored). */
const DECISION_PREFIX = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"';

/** A free text for the agent: line breaks kept, controls and tag characters removed, the ends trimmed. O(length). */
function cleanText(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu, '').trim();
}

/** A note from a card: cleaned, `fallback` when empty, at most NOTE_CHARS. */
function cleanNote(value, fallback) {
  return (cleanText(value) || fallback).slice(0, LIMITS.NOTE_CHARS);
}

const ACCEPT_EDITS = Object.freeze([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]);
/** "Ask before edits": named, because a bare allow leaves a session that already ran in a looser mode there. */
const ASK_FIRST = Object.freeze([{ type: 'setMode', mode: 'default', destination: 'session' }]);
/** What the CLI's first plan option switches to: auto mode; accept edits where auto is not available; bypass where bypass was on. */
const AUTO_CHOICE_MODES = Object.freeze(['auto', 'acceptEdits', 'bypassPermissions']);

/**
 * The decision JSON for an answer, built only from the stored request (never from the page):
 *   permission: `{ choice: 'once' | 'session' | 'always' | 'no' | 'tell', note? }` ('session' = edit freely for this session, edit tools only; 'always' = the CLI's own proposal, unchanged)
 *   question:   `{ answers: { [question text]: label(s) joined by ", " } }`, or `{ skip: true }`
 *   plan:       `{ choice: 'approve' | 'auto' | 'revise', note? }` or `{ choice: 'feedback', message }`, the CLI's own dialog choices: `approve`
 *               (manually approve edits: mode `default`), `auto` (the first option: `mode` of AUTO_CHOICE_MODES, default `auto`), `revise` and `feedback` (keep planning; the message reaches the session).
 *               An approval may carry `plan`, the edited text that was on screen: the CLI goes on with it, whatever its plan file holds then
 *               (docs/chat-panel/spikes/edited-plan.md). Without it the input is unchanged and the CLI reads its file.
 * Returns undefined for an answer that does not fit the kind.
 */
function buildDecision(kind, request, answer) {
  if (!isObject(answer)) return undefined;
  if (kind === 'permission') return permissionDecision(request, answer);
  if (kind === 'question') return questionDecision(request, answer);
  if (kind === 'plan') return planDecision(request, answer);
  return undefined;
}

function permissionDecision(request, { choice, note }) {
  if (choice === 'once') return wrap({ behavior: 'allow' });
  if (choice === 'session') return EDIT_TOOLS.includes(request.toolName) ? wrap({ behavior: 'allow', updatedPermissions: ACCEPT_EDITS }) : undefined;
  if (choice === 'always') return request.always ? wrap({ behavior: 'allow', updatedPermissions: request.always }) : undefined;
  if (choice === 'no') return wrap({ behavior: 'deny', message: 'The user denied this request.' });
  if (choice === 'tell') return wrap({ behavior: 'deny', message: cleanNote(note, 'The user denied this request.') });
  return undefined;
}

function questionDecision(request, { answers, skip }) {
  if (skip === true) return wrap({ behavior: 'deny', message: 'The user skipped this question.' });
  if (!isObject(answers) || !Object.keys(answers).length) return undefined;
  const clean = {};
  for (const [question, label] of Object.entries(answers)) {
    if (typeof label !== 'string') return undefined;
    clean[question] = label;
  }
  return wrap({ behavior: 'allow', updatedInput: { ...request.toolInput, answers: clean } });
}

const refusal = (message) => wrap({ behavior: 'deny', message });
/** True when a "keep planning" with `message` is a decision file the hook prints (the whole file within DECISION_BYTES). */
const fitsDecision = (message) => isDecision(refusal(message));

function planDecision(request, { choice, note, message, plan, mode = 'auto' }) {
  const edited = typeof plan === 'string' ? { plan } : {};
  const allow = (extra) => wrap({ behavior: 'allow', updatedInput: { ...request.toolInput, ...edited }, ...extra });
  if (choice === 'approve') return allow({ updatedPermissions: ASK_FIRST });
  if (choice === 'auto') return AUTO_CHOICE_MODES.includes(mode) ? allow({ updatedPermissions: [{ type: 'setMode', mode, destination: 'session' }] }) : undefined;
  // Never cut: a message that does not fit is refused, and the card says so.
  if (choice === 'feedback') return message && fitsDecision(message) ? refusal(message) : undefined;
  if (choice === 'revise') return wrap({ behavior: 'deny', message: cleanNote(note, 'The user wants the plan revised. Keep planning.') });
  return undefined;
}

/** True when `raw` is a decision file the hook may print: within the size cap, starts with the fixed prefix, and parses as the one JSON shape. */
function isDecision(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > LIMITS.DECISION_BYTES || !raw.startsWith(DECISION_PREFIX)) return false;
  try {
    const value = JSON.parse(raw);
    const decision = value && value.hookSpecificOutput && value.hookSpecificOutput.decision;
    return isObject(decision) && (decision.behavior === 'allow' || decision.behavior === 'deny');
  } catch {
    return false;
  }
}

module.exports = {
  PROTOCOL, LIMITS, EDIT_TOOLS, END_REASONS, DECISION_PREFIX, isCardId, spoolPaths, kindOf, parseRequest, parseEventLine, buildDecision, isDecision, cleanNote, cleanText, fitsDecision,
};
