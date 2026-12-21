'use strict';
// The typed, versioned message protocol between the extension host and the Familiar chat panel webview (no `vscode` import).
// Every message is a plain JSON object `{ v, type, ...payload }`. The host trusts nothing that comes from the webview or from
// the state VS Code hands back after a reload: `parseInbound` and `parseState` validate shape, size and version and never throw.
// The webview never sends a file path or a session id: the host owns both (it knows which panel a message came from).
const ids = require('./ids');
const text = require('./text');

/** Version of every message. A message of another version is refused, never half understood. */
const PROTOCOL_VERSION = 1;
/** Version of the state a panel keeps across a window reload (webview state, validated again by the host). */
const STATE_VERSION = 1;
const MAX_TITLE_CHARS = 200;
const MAX_FIELD_CHARS = 4096;

/** Webview to host. The payload keys of each type; an empty list means the message carries nothing else. */
const INBOUND = Object.freeze({
  ready: [],
  'diff.open': [],
  'bookmarks.toggle': ['open'],
  'history.open': [],
  'addDir.pick': [],
  'chat.new': [],
});

/** Host to webview. */
const OUTBOUND = Object.freeze(['init', 'diff', 'title', 'canAddDir']);

/** A typed event the host raises for later epics to act on (no webview involved). */
const EVENTS = Object.freeze({ addDirPicked: 'addDir.picked', newChatRequested: 'chat.newRequested' });

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const refused = (reason) => ({ ok: false, reason });

/** `{ v, type, ...payload }`: the one way a host message is made. */
function message(type, payload = {}) {
  if (!OUTBOUND.includes(type)) throw new Error(`unknown host message type ${type}`);
  return { ...payload, v: PROTOCOL_VERSION, type };
}

/**
 * Check a message that came from the webview. Returns `{ ok: true, msg }` with only the known keys of its type, or
 * `{ ok: false, reason }` (`shape`, `version`, `type`, `payload`). Extra keys are dropped, not passed on. O(keys).
 */
function parseInbound(raw) {
  if (!isObject(raw)) return refused('shape');
  if (raw.v !== PROTOCOL_VERSION) return refused('version');
  if (typeof raw.type !== 'string' || !Object.prototype.hasOwnProperty.call(INBOUND, raw.type)) return refused('type');
  const keys = INBOUND[raw.type];
  const msg = { v: PROTOCOL_VERSION, type: raw.type };
  for (const key of keys) {
    if (typeof raw[key] !== 'boolean') return refused('payload');
    msg[key] = raw[key];
  }
  return { ok: true, msg };
}

/** A title the panel may show: a clean one-liner of at most MAX_TITLE_CHARS, never empty. */
function cleanTitle(value, fallback) {
  const cleaned = typeof value === 'string' ? text.cleanDisplay(value) : '';
  return (cleaned || fallback).slice(0, MAX_TITLE_CHARS);
}

/**
 * The state a panel keeps across a reload: `{ v, sessionId?, draftId?, title, cwd?, bookmarksOpen }`. A panel is either a session
 * (`sessionId`) or an empty new chat (`draftId`). Returns the cleaned state, or undefined when it cannot be trusted (another
 * version, no identity, a bad id or path); the caller then closes the restored tab. O(fields).
 */
function parseState(raw) {
  if (!isObject(raw) || raw.v !== STATE_VERSION) return undefined;
  const hasSession = raw.sessionId !== undefined;
  const hasDraft = raw.draftId !== undefined;
  if (hasSession === hasDraft) return undefined;
  if (hasSession && !ids.isSessionId(raw.sessionId)) return undefined;
  if (hasDraft && !(typeof raw.draftId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw.draftId))) return undefined;
  if (raw.cwd !== undefined && !ids.isAbsolutePath(raw.cwd)) return undefined;
  if (typeof raw.title !== 'string' || raw.title.length > MAX_FIELD_CHARS) return undefined;
  const state = { v: STATE_VERSION, title: cleanTitle(raw.title, hasDraft ? 'New chat' : 'session'), bookmarksOpen: raw.bookmarksOpen === true };
  if (hasSession) state.sessionId = raw.sessionId;
  else state.draftId = raw.draftId;
  if (raw.cwd !== undefined) state.cwd = raw.cwd;
  return state;
}

/** The key one panel is filed under: its session id, or `draft:<id>` for an empty new chat. */
const keyOfState = (state) => state.sessionId || `draft:${state.draftId}`;

/** `{ type, ...payload }` of a host-side event (see EVENTS). */
const event = (type, payload) => ({ ...payload, type });

module.exports = { PROTOCOL_VERSION, STATE_VERSION, MAX_TITLE_CHARS, INBOUND, OUTBOUND, EVENTS, message, parseInbound, parseState, cleanTitle, keyOfState, event };
