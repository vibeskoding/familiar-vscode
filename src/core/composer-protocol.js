'use strict';
// The composer's part of the panel protocol (no `vscode` import): the payload schemas of its messages, merged into the tables of
// panel-protocol.js, and the draft the page keeps in its saved state. Every inbound payload is flat (scalars and arrays of strings), so
// no nested key from the webview reaches the host (decision record O-1). The webview never sends a path: attachments are named by an
// id that the host gave it, and the host owns the path behind it.

const { STATUSES } = require('./pr-lookup');

/**
 * The CLI's permission modes in the order Shift+Tab cycles them. Observed 2026-12-22 (CLI 2.1.348, a session started in Bypass; the screen
 * said so, nothing else shows it): bypassPermissions, auto, default (the screen says manual), acceptEdits, plan, then bypassPermissions again.
 * A session without Bypass enabled skips it; whether Bypass is enabled cannot be read from outside the screen.
 */
const MODES = Object.freeze(['default', 'acceptEdits', 'plan', 'bypassPermissions', 'auto']);
/** The model aliases of the CLI's documented `/model <alias>` and the effort levels of `/effort <level>`. */
const MODELS = Object.freeze(['default', 'sonnet', 'opus', 'haiku']);
const EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
const IMAGE_MIMES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

// Owner rule 2026-12-22: no artificial limits; the context window is the limit and the CLI enforces it. The bounds below are not product limits: a
// schema needs a ceiling, and these sit far above anything a person sends (a message up to 64 Mi characters, an image up to 256 Mi characters of base64,
// a hundred thousand chips or messages), only so a runaway page cannot exhaust memory with one message.
const MAX_SEND_CHARS = 2 ** 26;
/** A page bound on one message, far above what a session can hold (one entry per automatic compaction). */
const MAX_OWN_COMPACTIONS = 10000;
const MAX_LIST = 100000;
const MAX_IMAGE_BASE64_CHARS = 2 ** 28;
const MAX_ID_CHARS = 32;
const MAX_CLIENT_ID_CHARS = 64;
const MAX_QUERY_CHARS = MAX_SEND_CHARS;
const MAX_COMMANDS = MAX_LIST;
/** A file name on a chip: a wire bound far above any file name (255 bytes on the usual file systems). */
const MAX_NAME_CHARS = 4096;
const MAX_MENU_SECTIONS = 12;
const MAX_MENTIONS = 50;
const MAX_NOTICE_CHARS = 300;
const MAX_URI_CHARS = 8192;
const ATTACH_ID = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_CARET = MAX_SEND_CHARS;
/** A value typed into a command view's field: a wire bound far above any rule, name or address. */
const MAX_FIELD_TEXT = 65536;

const ATTACHMENT_KINDS = Object.freeze(['file', 'image']);
const GIT_ACTIONS = Object.freeze(['copy', 'pr', 'reveal']);
const PR_STATES = STATUSES;
const DELIVERY_STATES = Object.freeze(['sending', 'queued', 'sent', 'unrecorded', 'failed', 'unconfirmed']);
/** Why Send cannot continue a session that is not running (session-state.js `resumeBlock`). */
const RESUME_BLOCKS = Object.freeze(['cli', 'noConversation', 'noFolder', 'untrusted', 'agentView', 'agentViewKept']);

/** Webview to host. */
const INBOUND = Object.freeze({
  'composer.send': { text: { string: MAX_SEND_CHARS }, clientId: { string: MAX_CLIENT_ID_CHARS }, attachments: { array: { string: MAX_ID_CHARS }, max: MAX_LIST }, context: { optional: { shape: { key: { string: 40 }, file: 'boolean', selection: 'boolean' } } }, now: { optional: 'boolean' }, queue: { optional: 'boolean' } },
  // Messages an earlier page of this chat stored and never saw through (composer-outbox.js): `at` is when each was sent, a file is named by the id the host gave it.
  // `chat`: the name it was filed under (client-copies.js), which is not this tab's when the tab went on with another session. `now`: the page's clock as it says so.
  'outbox.back': { now: { int: [0, 8640000000000000] }, items: { array: { shape: { clientId: { string: MAX_CLIENT_ID_CHARS }, chat: { string: 80 }, text: { string: MAX_SEND_CHARS }, at: { int: [0, 8640000000000000] }, files: { array: { shape: { id: { string: MAX_ID_CHARS }, name: { string: MAX_NAME_CHARS } } }, max: MAX_LIST } } }, max: MAX_LIST } },
  'composer.stop': {},
  // The held queue (send-queue.js): each item is handled by its own id. Edit carries the new text; the host owns the item, its files and its place.
  'queue.sendNow': { id: { string: MAX_CLIENT_ID_CHARS } },
  'queue.edit': { id: { string: MAX_CLIENT_ID_CHARS }, text: { string: MAX_SEND_CHARS } },
  'queue.remove': { id: { string: MAX_CLIENT_ID_CHARS } },
  'queue.undo': { id: { string: MAX_CLIENT_ID_CHARS } },
  'composer.retry': { clientId: { string: MAX_CLIENT_ID_CHARS } },
  // No confirmation flag: the host asks the user itself, and nothing the page sends can stand for the answer.
  'composer.mode': { mode: { enum: MODES } },
  // The mode menu opened: the host reads the session's screen once and corrects the footer where it can.
  'composer.modeOpen': {},
  // `model` is a catalogue id or `default`; the host looks it up in src/core/models.js and refuses anything else, so the page never names a CLI argument.
  'composer.model': { model: { string: 64 } },
  'composer.ultracode': { on: 'boolean' },
  // The level is one the CLI reports for the current model; the host checks it against the snapshot (the levels differ by model and CLI).
  'composer.effort': { effort: { string: 20 } },
  'composer.attach': {},
  // `ref` is the page's own name for a picture it already shows (chip and token); the host gives it back in `composer.attached`.
  'composer.pasteImage': { mime: { enum: IMAGE_MIMES }, data: { string: MAX_IMAGE_BASE64_CHARS }, ref: { optional: { string: MAX_ID_CHARS } } },
  // A drop: the `file:` URIs of what the editor handed over (the host checks each one), or the bytes of a file the page could only read.
  'composer.dropUris': { uris: { array: { string: MAX_URI_CHARS }, max: MAX_LIST } },
  'composer.dropFile': { name: { string: MAX_NAME_CHARS }, data: { string: MAX_IMAGE_BASE64_CHARS }, ref: { optional: { string: MAX_ID_CHARS } } },
  // Open an attached picture in the separate image viewer: its id, and the ids of the message's pictures in token order (for Previous and Next).
  'composer.view': { id: { string: MAX_ID_CHARS }, ids: { array: { string: MAX_ID_CHARS }, max: MAX_LIST } },
  'composer.unattach': { id: { string: MAX_ID_CHARS } },
  // A sent message taken up again: the recalled entry `i`, or the pasted `text` of a copied one. The host answers `composer.reused`, then names each file.
  'composer.reuse': { ref: { string: MAX_ID_CHARS }, i: { optional: { int: [0, 1e9] } }, text: { optional: { string: MAX_SEND_CHARS } } },
  'composer.mention': { seq: { int: [0, 1e9] }, query: { string: MAX_QUERY_CHARS } },
  'composer.command': { id: { string: MAX_CLIENT_ID_CHARS }, text: { optional: { string: MAX_QUERY_CHARS } } },
  'composer.compact': {},
  // The login: open `/login` in the session's terminal; send the message the refused login left unanswered, once; the line about a removed login was
  // answered or closed.
  'login.signIn': {},
  'login.retry': {},
  'login.seen': {},
  // The `/` menu opened: the list of commands and skills is read again where it may have changed.
  'composer.commandsWanted': {},
  'composer.cacheTtl': { ttl: { enum: ['5m', '1h'] } },
  // The auto-compact window the user picked or typed (`auto`, `400k`, `250000`): the host reads it again with compact-window.js `parseSize` before it saves.
  // `apply` also types `/autocompact <size>` into the live session, which applies it to that session now.
  'composer.compactWindow': { size: { string: 40 }, apply: { optional: 'boolean' } },
  // Turn On or Turn Off of the context popover: the host writes `autoCompactEnabled` in the user settings only when that file decides it (compact-switch.js).
  'composer.autoCompact': { on: 'boolean' },
  'composer.terminal': {},
  // Close the screen a slash command left open; the host reads the screen before it sends Esc.
  'composer.closeScreen': {},
  // A bare slash command the panel answers itself (command-routes.js), and a click on a row or button of the view it opened, by its number.
  'command.run': { name: { string: 100 } },
  // `text` is what the view's field holds when it has one (a rule, a name, an address): the host checks it before anything uses it.
  'command.act': { seq: { int: [0, 1e9] }, id: { int: [0, MAX_LIST] }, text: { optional: { string: MAX_FIELD_TEXT } } },
  // Focus view was switched in this tab; the host keeps it for every tab.
  'composer.focusView': { on: 'boolean' },
  // The page starts with Focus view on from its own saved state.
  'composer.focusSaved': {},
  // A click on the header's folder or git tags: the host holds the folder, the branch name and the URL, so the page names only the action.
  'header.act': { action: { enum: GIT_ACTIONS } },
});

const CLOCK = { visible: 'boolean', state: { string: 10 }, minutes: { nullable: { int: [0, 60] } }, ttl: { nullable: { enum: ['5m', '1h'] } } };
const TOKENS = { used: { int: [0, 1e9] }, limit: { int: [1, 1e9] } };
const WINDOW_SOURCES = ['env', 'managed', 'local', 'project', 'user', 'default'];
/** The auto-compact window in effect (compact-window.js `decide`): tokens or null for auto, where it comes from, what the user file holds (as the command's size). */
const WINDOW = {
  value: { nullable: { int: [1, 1e9] } }, source: { enum: WINDOW_SOURCES }, model: { nullable: { string: 100 } }, saved: { nullable: { string: 20 } }, all: { nullable: { string: 20 } },
  override: { nullable: { enum: WINDOW_SOURCES } }, writable: 'boolean',
};

/** Whether the CLI compacts by itself (compact-switch.js `payloadOf`): where that is decided, the variable that turns it off, whether Familiar may switch it, what 100 % of the ring is and where it compacts. */
const AUTO_COMPACT = {
  on: 'boolean', source: { enum: WINDOW_SOURCES }, name: { nullable: { enum: ['DISABLE_COMPACT', 'DISABLE_AUTO_COMPACT'] } }, canToggle: 'boolean',
  scale: { enum: ['window', 'context'] }, at: { nullable: { int: [1, 1e9] } },
};

/** Host to webview. The `object` entries are built by the host from its own tables. */
const OUTBOUND = Object.freeze({
  // The view of a command: `rows` of a section and `buttons` carry `action`, the number the page posts back; the host owns what it does.
  // `heading` is the view's name beside the command, `icon` the name of its glyph (the page draws only names it knows), `tone` marks a view that failed.
  'command.view': {
    seq: { int: [0, 1e9] }, title: { string: 200 }, heading: { optional: { string: 200 } }, icon: { optional: { string: 40 } }, tone: { optional: { enum: ['error'] } },
    note: { optional: { string: 2000 } }, sections: { array: 'object', max: MAX_MENU_SECTIONS }, buttons: { array: 'object', max: MAX_MENU_SECTIONS },
    // A newer `command.view` of the same `seq` follows (a value still being read): a view the user closes meanwhile stays closed.
    more: { optional: 'boolean' },
    // One field for a value the user types (a step of an add flow); its text goes back with the next action.
    input: { optional: { shape: { label: { string: 200 }, placeholder: { optional: { string: 200 } }, value: { optional: { string: MAX_FIELD_TEXT } } } } },
  },
  // A view that takes a moment to read: the page shows its frame with placeholder rows until the `command.view` of the same `seq` arrives.
  'command.loading': { seq: { int: [0, 1e9] }, title: { string: 200 }, heading: { optional: { string: 200 } }, icon: { optional: { string: 40 } } },
  // Open one of the page's own controls (the pickers, Focus view, the context card, the mode menu).
  'command.open': { target: { enum: ['model', 'effort', 'focus', 'context', 'window', 'mode'] } },
  'composer.session': {
    claudePanel: { optional: { nullable: { shape: { where: { enum: ['here', 'other'] }, tab: 'boolean' } } } }, sendContinues: { optional: 'boolean' },
    blocked: { optional: { nullable: { enum: RESUME_BLOCKS } } }, canTakeOver: { optional: 'boolean' },
    live: 'boolean', working: 'boolean', readOnly: 'boolean', holder: { nullable: { string: 60 } }, draft: { optional: 'boolean' },
    mode: { nullable: { string: 40 } }, modes: { array: { string: 40 }, max: MODES.length },
    waiting: { optional: 'boolean' }, modePending: 'boolean', modeAny: { optional: 'boolean' }, modeNext: { nullable: { string: 40 } },
    hookAnswers: { optional: 'boolean' },
    model: { nullable: { string: 120 } }, modelKey: { optional: { nullable: { string: 64 } } }, modelRaw: { optional: { nullable: { string: 120 } } }, ultracode: { optional: { nullable: 'boolean' } }, efforts: { optional: { array: { string: 20 }, max: 8 } }, effort: { nullable: { string: 20 } },
    effortAsk: { optional: { nullable: { shape: { level: { string: 20 }, state: { enum: ['applying', 'queued'] } } } } },
    tokens: { nullable: { shape: TOKENS } }, compacting: 'boolean', compactQueued: { optional: 'boolean' }, compactWindow: { optional: { nullable: { shape: WINDOW } } }, autoCompact: { optional: { nullable: { shape: AUTO_COMPACT } } }, ownCompactions: { array: { string: 80 }, max: MAX_OWN_COMPACTIONS }, agents: { int: [0, 9999] }, tasks: { int: [0, 9999] }, clock: { shape: CLOCK }, ttlSetting: { nullable: { enum: ['5m', '1h'] } }, ttlSupported: 'boolean', ttlLocked: 'boolean', ringAt: { int: [0, 100] },
    drift: 'boolean', version: { string: 40 }, agentVersion: { nullable: { string: 40 } }, testedVersion: { string: 40 },
  },
  // The header's folder (the session's directory as the host wants it shown: the parent and the last name, the absolute path for the tooltip) and its git tags
  // (branch or short sha, the folder name of a linked worktree, pull request and its status). Null: nothing to show (no folder; not a repository). The page never sends a path: it names an action.
  'header.dir': { dir: { nullable: { shape: { parent: { string: 4096 }, name: { string: 1024 }, full: { string: 8192 } } } } },
  'header.git': { branch: { nullable: { shape: { name: { string: 1024 }, detached: 'boolean' } } }, tree: { nullable: { string: 1024 } }, pr: { nullable: { shape: { number: { int: [1, 1e9] }, state: { enum: PR_STATES } } } } },
  'composer.menu': { sections: { array: 'object', max: MAX_MENU_SECTIONS }, version: { string: 200 }, versionTitle: { optional: { string: 200 } } },
  // What the CLI says it supports (models, versions, switches, commands), from the capability snapshot or the seed catalogue; posted when the page is ready and when the snapshot changes.
  'composer.capabilities': { picker: 'object', toggles: 'object' },
  'composer.commands': { names: { array: { string: 100 }, max: MAX_COMMANDS }, info: { optional: { array: 'object', max: MAX_COMMANDS } } },
  'composer.attachments': { items: { array: { shape: { id: { string: MAX_ID_CHARS }, kind: { enum: ATTACHMENT_KINDS }, name: { string: MAX_NAME_CHARS } } }, max: MAX_LIST } },
  'composer.attached': { id: { string: MAX_ID_CHARS }, kind: { enum: ATTACHMENT_KINDS }, name: { string: MAX_NAME_CHARS }, ref: { optional: { string: MAX_ID_CHARS } } },
  // The files of a reused message by the page's own `ref` for each; `text` only for a paste (the words without the `@path` lines).
  'composer.reused': { ref: { string: MAX_ID_CHARS }, text: { optional: { string: MAX_SEND_CHARS } }, chips: { array: { shape: { ref: { string: MAX_ID_CHARS }, kind: { enum: ATTACHMENT_KINDS }, name: { string: MAX_NAME_CHARS }, token: { optional: { int: [1, 1e9] } }, gone: { optional: 'boolean' } } }, max: MAX_LIST } },
  // The editor context (null: no file is open): names and counts only, never a path. `key` changes with the file and the line range.
  'composer.context': { context: { nullable: { shape: { file: { nullable: { shape: { name: { string: MAX_NAME_CHARS } } } }, selection: { nullable: { shape: { lines: { int: [1, 1e9] } } } }, key: { string: 40 } } } } },
  // The picture behind an image chip, to be shrunk to a thumbnail by the page and dropped.
  'composer.thumb': { id: { string: MAX_ID_CHARS }, mime: { enum: IMAGE_MIMES }, data: { string: MAX_IMAGE_BASE64_CHARS } },
  // The picture behind `[Image #n]` of a waiting bubble, for a page that does not hold its thumbnail (a reload, an item the host held).
  'input.picture': { clientId: { string: MAX_CLIENT_ID_CHARS }, n: { int: [0, 1e9] }, mime: { enum: IMAGE_MIMES }, data: { string: MAX_IMAGE_BASE64_CHARS } },
  'composer.mentions': { seq: { int: [0, 1e9] }, items: { array: 'object', max: MAX_MENTIONS }, pending: { optional: 'boolean' } },
  // The outcome of one `composer.cacheTtl`: the lifetime asked for and whether the settings file holds it now; the reason of a failure is the notice that came before.
  'composer.cacheTtlResult': { ttl: { enum: ['5m', '1h'] }, ok: 'boolean', text: { string: MAX_NOTICE_CHARS } },
  // The outcome of one `composer.compactWindow`: the size as the page sent it, whether the user settings hold it now, and the sentence to show.
  'composer.compactWindowResult': { size: { string: 40 }, ok: 'boolean', text: { string: MAX_NOTICE_CHARS } },
  // The outcome of one `composer.autoCompact`: the state asked for, whether the user settings hold it now, and the sentence of a failure.
  'composer.autoCompactResult': { on: 'boolean', ok: 'boolean', text: { string: MAX_NOTICE_CHARS } },
  'composer.notice': { text: { string: MAX_NOTICE_CHARS }, tone: { enum: ['info', 'error', 'wait'] }, action: { optional: { enum: ['terminal', 'compact', 'close', 'fork', 'retry'] } } },
  'input.pending': { items: { array: { shape: { clientId: { string: MAX_CLIENT_ID_CHARS }, state: { enum: DELIVERY_STATES }, text: { string: MAX_SEND_CHARS } } }, max: MAX_LIST } },
  // The messages Familiar holds while the session works, in order: what the page draws above the box. Files are by name only.
  'queue.items': { items: { array: { shape: { id: { string: MAX_CLIENT_ID_CHARS }, text: { string: MAX_SEND_CHARS }, files: { array: { shape: { kind: { enum: ATTACHMENT_KINDS }, name: { string: 200 } } }, max: MAX_LIST }, unconfirmed: { optional: 'boolean' }, unsent: { optional: 'boolean' } } }, max: MAX_LIST } },
  'input.refused': { clientId: { string: MAX_CLIENT_ID_CHARS }, reason: { string: 20 } },
  'input.delivery': { clientId: { string: MAX_CLIENT_ID_CHARS }, state: { enum: DELIVERY_STATES } },
  // Text for the box that the user did not type but chose (a digest button with Shift, Undo, Something else): inserted at the caret, after a blank line when the box holds a draft, never replacing it.
  'composer.insert': { text: { string: MAX_SEND_CHARS }, focus: 'boolean' },
  // A message that was shown as Sending and is not going out (the digest's send was refused): its bubble goes and nothing returns to the box.
  'input.dropped': { clientId: { string: MAX_CLIENT_ID_CHARS } },
  // `onOpen`: the focus of a tab that was just opened; the page takes it only when it has the focus, so it never closes a pick opened meanwhile.
  'composer.focus': { onOpen: { optional: 'boolean' } },
  // VS Code's Esc keybinding while the tab is active and its page has no focus: the page treats it as one Esc press.
  'composer.escape': {},
  // The one Focus view setting of all tabs: sent when a page is ready and to every tab when one switches it.
  'composer.focusView': { on: 'boolean' },
});

/** Typed events the host raises for later epics (no webview involved): a menu row or a typed `/btw` whose backend is another epic. */
const EVENTS = Object.freeze({ menuAction: 'composer.menuAction', sideQuestion: 'composer.sideQuestion' });

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A message that was not sent, kept in the saved draft so it can go back into the box: `{ clientId, text }` or undefined. */
function cleanUnsent(raw) {
  if (!isObject(raw) || typeof raw.clientId !== 'string' || raw.clientId.length > MAX_CLIENT_ID_CHARS || typeof raw.text !== 'string' || raw.text.length > MAX_SEND_CHARS) return undefined;
  return { clientId: raw.clientId, text: raw.text };
}

/** One attachment chip of a saved draft: `{ id, kind, name }` or undefined. The path is not part of it. */
function cleanChip(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string' || !ATTACH_ID.test(raw.id) || !ATTACHMENT_KINDS.includes(raw.kind)) return undefined;
  if (typeof raw.name !== 'string' || !raw.name || raw.name.length > MAX_NAME_CHARS) return undefined;
  return { id: raw.id, kind: raw.kind, name: raw.name };
}

/**
 * The draft a panel keeps in its saved state: `{ text, caret, attachments }`, cleaned and bounded (extra keys dropped, a bad chip
 * skipped, the caret clamped into the text), or undefined when `raw` is not a draft. Nothing here is trusted: it came back from the page. O(size).
 */
function parseDraft(raw) {
  if (!isObject(raw) || typeof raw.text !== 'string' || raw.text.length > MAX_SEND_CHARS) return undefined;
  const caret = Number.isInteger(raw.caret) ? Math.min(Math.max(raw.caret, 0), Math.min(raw.text.length, MAX_CARET)) : raw.text.length;
  const chips = Array.isArray(raw.attachments) ? raw.attachments.slice(0, MAX_LIST).map(cleanChip).filter(Boolean) : [];
  const unsent = Array.isArray(raw.unsent) ? raw.unsent.slice(0, MAX_LIST).map(cleanUnsent).filter(Boolean) : [];
  return { text: raw.text, caret, attachments: chips, unsent };
}

module.exports = {
  MODES, MODELS, EFFORTS, IMAGE_MIMES, MAX_SEND_CHARS, MAX_LIST, MAX_CLIENT_ID_CHARS, MAX_IMAGE_BASE64_CHARS, MAX_COMMANDS, MAX_MENU_SECTIONS, MAX_MENTIONS, MAX_NOTICE_CHARS,
  MAX_OWN_COMPACTIONS, ATTACH_ID, ATTACHMENT_KINDS, DELIVERY_STATES, GIT_ACTIONS, PR_STATES, INBOUND, OUTBOUND, EVENTS, parseDraft,
};
