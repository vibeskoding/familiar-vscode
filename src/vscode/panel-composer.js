'use strict';
// The host side of the composer in the Familiar chat panel (epic E4): what each `composer.*` message does, and what the footer is told
// about its session. The page renders and types; every send, stop, mode change and command goes through the input channel here, and every
// path (attachments, mentions) is owned here: the page names an id the host gave it. Nothing in this file touches a terminal itself.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vscode = require('vscode');
const { folderOf } = require('../core/current-folder');
const attachments = require('../core/composer-attachments');
const refs = require('../core/attachment-refs');
const reuse = require('../core/reuse-message');
const messageCopy = require('../core/message-copy');
const { NOTES: BOX_NOTE } = require('../core/prompt-box');
const { splitImageMentions } = require('../core/message-images');
const claudeSettings = require('../core/claude-settings');
const compactWindow = require('../core/compact-window');
const compactSwitch = require('../core/compact-switch');
const autoCompact = require('../core/auto-compact');
const { isWaiting, turnRunning } = require('../core/input-channel');
const { createClaims } = require('../core/auto-compact-claims');
const host = require('../core/host');
const capabilities = require('../core/cli-capabilities');
const models = require('../core/models');
const { locateTranscript } = require('../core/panel-follow');
const sessionExport = require('../core/session-export');
const editorContext = require('../core/composer-context');
const logic = require('../core/composer-logic');
const menu = require('../core/composer-menu');
const { route } = require('../core/command-routes');
const mentions = require('../core/composer-mentions');
const addedDirs = require('../core/added-dirs');
const ids = require('../core/ids');
const protocol = require('../core/composer-protocol');
const session = require('../core/composer-session');
const modeScreen = require('../core/mode-screen');
const probes = require('../core/input-probe');
const { HOLDER_POLL_MS, HOLDERS } = require('../core/session-state');
const { copy } = require('../core/panel-copy');
const panelProtocol = require('../core/panel-protocol');
const { NOOP } = require('./lifecycle');
const { EditorContext } = require('./panel-context');
const notify = require('./notify');
const { PanelOutbox } = require('./panel-outbox');
const { PanelQueue } = require('./panel-queue');
const resume = require('./panel-resume');
const { isTrusted } = require('./cli');

/** A footer state that has not been posted when the CLI reads take this long is posted without them. */
const FIRST_STATE_MS = 100;
const nodeTimers = require('timers');
const REFRESH_MS = 20000;
const TRACK_MS = 1000;
/** After a live read caused by transcript growth, the next one waits this long: a tool-heavy turn grows the file many times a second, one listing is a process spawn. */
const LIVE_GAP_MS = 200;
/** While the session is known to work and its turn goes on, growth says nothing new: the listing is asked again at most this often (a wait for the user shows in it). */
const LIVE_KNOWN_MS = 3000;
/** A holder listing (a full one, with the process snapshot) up to this old is good enough for a footer read caused by growth. */
const HOLDER_LIVE_AGE_MS = 5000;
/** The footer read that follows a live read reuses its listing: one made this moment ago is not made again. */
const LIVE_SHARE_MS = 1000;
const INDEX_TTL_MS = 30000;
/** How long `@` waits for a folder that is still being read before it answers with what it has. */
const MENTION_WAIT_MS = 150;
const HELP_URL = 'https://code.claude.com/docs';
const REPORT_URL = 'https://github.com/vibeskoding/familiar-vscode/issues/new';
const IMAGE_FILE_MODE = 0o600;
/** The largest picture number `input.picture` carries: a hand-typed `[Image #N]` above it names no picture. */
const MAX_TOKEN = 1e9;
/** The most raw bytes whose base64 fits one message to the page (`composer.thumb`): the wire bound, not a rule; the page shrinks the picture off its main thread. */
const THUMB_WIRE_BYTES = Math.floor((protocol.MAX_IMAGE_BASE64_CHARS * 3) / 4);
/** The Memento key of `{ file name in the storage folder: session id }` for the files of sent messages. */
const OWNERS_KEY = 'familiar.attachmentOwners';
const DROP_DIR = /^drop-[0-9a-f]{16}$/;
const MIME_EXTENSION = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' });
/** The copy key that says why a send was refused, by the reason the input channel gives. */
/** The note for a mode step that was not taken, by the reason of `modeStep`. */
/** What a click on Close screen came to: the note, its tone and the button beside it. */
const CLOSE_NOTE = Object.freeze({
  closed: ['cmp.note.screen.closed', 'info'],
  none: ['cmp.note.screen.none', 'info'],
  busy: ['cmp.note.screen.busy', 'info'],
  noLive: ['cmp.note.noLive', 'error'],
  unverified: ['cmp.note.screen.unverified', 'wait', 'terminal'],
});
const MODE_REFUSED_NOTE = Object.freeze({ unknown: 'cmp.note.mode.unknown', far: 'cmp.note.mode.step', same: 'cmp.note.mode.same' });
const PRESS_KEY = 'familiar.panel.modePress';
/** When Familiar answered permission requests, kept so that a reloaded window still knows its own answers (composer-session.js `hookAllowed`). */
const OWN_ALLOWS_KEY = 'familiar.panel.ownAllows';
const MAX_OWN_ALLOWS = 200;
/** The listing a waiting switch may look at; the walk itself reads a fresh one. */
const AFTER_TURN_AGE_MS = 1000;
/** A walk that has not ended by now is given up: shorter than another window waits for it (input-channel.js) and than its lock lives (lock.js). */
const WALK_MAX_MS = 45000;
/** How long a model request waits for the CLI's answer in the transcript, and how much earlier than the click a record may be stamped (clocks of two processes). */
const MODEL_ASK_MS = 60000;
const MODEL_ASK_SLACK_MS = 2000;
/** The note for a settings write that was refused, by its reason. */
const SETTINGS_NOTE = Object.freeze({ parse: 'cmp.note.settings.parse', link: 'cmp.note.settings.link', write: 'cmp.note.settings.write', changed: 'cmp.note.settings.changed' });
/** A press that no prompt has answered for this long is forgotten (the session probably ended). */
const PRESS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** The sessions seen in Bypass, newest last, so the picker keeps offering it after a switch away; the list is bounded. */
const BYPASS_KEY = 'familiar.panel.bypassSessions';
const BYPASS = 'bypassPermissions';
/** The effort levels the CLI was seen to set, by session: `{ effort, at }`. Kept PRESS_MAX_AGE_MS, so a reload or a second window shows them. */
const EFFORT_KEY = 'familiar.panel.effortSet';
/** A burst of records costs one read of the footer: the context ring follows the turn within this long. */
const GROW_REFRESH_MS = 500;
const MAX_BYPASS_SESSIONS = 200;
/** True when background agents or commands run on after the turn: they work under the session's mode too. */
const runsBackgroundOnly = (row) => Boolean(row) && !turnRunning(row) && row.row.status === 'busy';
/**
 * True only when the listing says that nothing runs which a mode would change under: no prompt that waits, no turn, nothing in the background,
 * and the job finished or its process idle (an idle job at its first message is listed `blocked`). A state it does not name is not over.
 */
const turnOver = (row) => Boolean(row) && !isWaiting(row) && !turnRunning(row) && row.row.status !== 'busy' && (row.state === 'done' || row.row.status === 'idle');
/** What the footer says of the switch that waits, if one does. */
const waitingFacts = (waiting) => ({ modeAfterTurn: waiting ? waiting.target : null, modeAfterBackground: Boolean(waiting && waiting.background) });
/** The note for a switch that did not reach its mode, by the result of `walkTo`. */
const WALK_NOTE = Object.freeze({ absent: 'cmp.note.mode.absent', stuck: 'cmp.note.mode', noLive: 'cmp.note.noLive', failed: 'cmp.note.mode' });
const REFUSED_NOTE = Object.freeze({ waiting: 'cmp.note.waiting', path: 'cmp.note.attach.bad', mode: 'cmp.note.mode', looser: 'cmp.note.mode.held' });

/** How long a closed chat tab's process is waited for before the held tabs are read again (the listing still decides). */
const TAB_EXIT_WAIT_MS = 6000;
const LEAVE_COMMANDS = new Set(['exit', 'quit']);
/** The note for a Continue here that started nothing, or could not reach the job. */
const HELD_NOTE = Object.freeze({ other: 'cmp.note.held.close', noTab: 'cmp.note.held.close', notExited: 'cmp.note.held.stuck', failed: 'cmp.note.held.failed', forked: 'cmp.note.held.forked', forkedKept: 'cmp.note.held.forkedKept', tab: 'cmp.note.held.tab' });
/** The age of listing that will do to see, before a send, that the job still runs (the channel's own first look). */
const SEND_ROW_AGE_MS = 2000;

/** The delivery results after which the CLI never got the text. */
const WRITTEN_NOTHING = new Set(['refused', 'noLive', 'failed', 'detach']);
/** Those after which the CLI has a command. */
const TYPED = new Set(['sent', 'queued']);
/** The pending effort as the page is told it, or null. */
const shownAsk = (ask) => (ask ? { level: ask.level, state: ask.state } : null);
const isCompact = (text) => {
  const parts = logic.slashParts(text.trim());
  return Boolean(parts) && parts.name === 'compact';
};

/** globalState key of the Focus view switch, shared by all tabs. */
const FOCUS_VIEW_KEY = 'familiar.focusView';

/** What the host keeps for one panel's composer. */
class ComposerState {
  constructor() {
    this.attachments = new attachments.AttachmentSet();
    this.images = 0;
    this.last = '';
    this.lastMenu = '';
    this.lastCommands = '';
    this.facts = undefined;
    /** The transcript tail as the last read had it, and the auto-compact machine of this session (src/core/auto-compact.js). */
    this.records = [];
    /** The stop under way (Stop, Esc): a press meanwhile joins it. */
    this.stopping = undefined;
    this.auto = autoCompact.initial();
    this.autoTimer = undefined;
    /** How many `/compact` are being typed now (typingCompact). */
    this.typingCompact = 0;
    /** Follows a compaction while the tab is hidden, when the footer's clock stands still. */
    this.hiddenTimer = undefined;
    this.hiddenReading = false;
    /** An effort level chosen here and not confirmed yet: `{ level, state: 'applying'|'queued', at }`. */
    this.effortAsk = undefined;
    this.growTimer = undefined;
    /** The user chose Continue here on the read-only line (FC-SES-06); it ends when the holder lets go. */
    this.takeover = false;
    /** The Claude Code panel holds (or held, until a job runs) the session of this tab: `{ where, tab, pid }` while it holds it. */
    this.held = null;
    this.fromPanel = false;
    /** Why Send cannot continue this session while it is not running, and the folder it is continued in when it can. */
    this.blocked = null;
    this.resumeCwd = undefined;
    /** The running Continue here, shared by the button and every Send that arrives meanwhile. */
    this.continuing = null;
    /** The place of the last message that has not been written or given up yet (`takeTurn`), else undefined. */
    this.writing = undefined;
    /** How many hand-overs of this tab succeeded: a message that waited behind one looks at the session instead of asking for another. */
    this.handOvers = 0;
    /** The footer is read at the holder poll rate while the session is read-only (FC-SES-07). */
    this.fast = false;
    this.timer = undefined;
    /** The hidden-panel notification of this wait was raised (G-12: once per wait). */
    this.waitNotified = false;
    this.loadingCommands = false;
    /** The command and skill names of `commandsFolder`, once read. */
    this.registry = undefined;
    this.commandsFolder = undefined;
    /** The mode picked while a turn ran that the way to it had to wait for: `{ sessionId, target, background }`. */
    this.afterTurn = undefined;
    /** The screen is being read because the mode menu opened. */
    this.looking = false;
    /** Messages sent from this panel that are not Sent yet: `clientId -> { text, state }`, so a rebuilt page gets them back. */
    this.pending = new Map();
    /** A live read caused by transcript growth is running / was asked again while it ran. */
    this.live = false;
    this.liveAgain = false;
  }
}

class PanelComposer {
  /**
   * `panels` gives `post(entry, message)`, `entries` (a Map by session id) and `fire(event)`; `input` is the `PanelInput` (or a stub without
   * `send`, which leaves the composer showing no live session); `cli()` the version probe's result; `extensionVersion` Familiar's; `storageDir`
   * a folder for pasted images; `folders()` the open workspace folders.
   */
  constructor({ panels, input, status, agentsCount = async () => 0, cli = () => undefined, extensionVersion = '', images, storageDir, folders = () => [], ringAt = () => undefined, autoCompactOn = () => true, claimsDir, clock = Date.now, memento, life, configDir = host.configDir(), caps }) {
    /** The CLI capability snapshot service (src/core/cli-capabilities.js); without it the seed catalogue answers. */
    this.caps = caps;
    this.stopCaps = caps ? caps.onChange(() => this.pushCapabilities()) : () => undefined;
    this.configDir = configDir;
    this.panels = panels;
    this.memento = memento;
    /** Sessions with a mode step being asked or pressed, by session id: a second click, or a second tab of the session, finds it and does nothing. */
    this.stepping = new Set();
    /** The run that makes a waiting switch, by session id. */
    this.applying = new Map();
    // A switch that waits goes before the next message of its session.
    if (typeof input.beforeSend === 'function') input.beforeSend((sessionId) => this.applyWaiting(sessionId));
    /** When Familiar's approval hook was answered by this window (ms); the extension connects it to the cards. */
    this.answerTimes = () => [];
    this.claimsDir = claimsDir;
    this.queue = new PanelQueue({ composer: this, memento, clock });
    this.outbox = new PanelOutbox({ queue: this.queue, composer: this, clock });
    this.images = images;
    this.life = life;
    this.input = input;
    this.agentsCount = agentsCount;
    /** The status row's host side (`PanelStatus`): branch, pull request and the running agents; without it the footer counts agents with `agentsCount` only. */
    this.status = status;
    this.cli = cli;
    this.extensionVersion = extensionVersion;
    this.storageDir = storageDir;
    this.folders = folders;
    this.ringAt = ringAt;
    this.autoCompactOn = autoCompactOn;
    /** The errors already answered, shared by every window (src/core/auto-compact-claims.js). */
    this.claims = createClaims(claimsDir);
    /** How long the CLI gets to compact by itself before Familiar does (a property so a test can shorten it). */
    this.autoCompactDelayMs = autoCompact.DEFAULT_DELAY_MS;
    /** Where an administrator's settings live on this platform (read only; a property so a test points it at its own folder). */
    this.managedDir = compactWindow.MANAGED_DIRS[process.platform] || null;
    this.hiddenPollMs = TRACK_MS;
    this.clock = clock;
    this.handled = new Set();
    /** Listeners of other panel parts (the digest): `delivery(sessionId, clientId, state)` for every delivery state, `session(entry)` after the footer facts were read. */
    this.observers = { delivery: new Set(), session: new Set() };
    this.indexes = new Map();
    this.tracker = undefined;
    this.disposed = false;
    /** `ClaudeHold`, set by the extension once the hand-off exists; without it a held session is only read. */
    this.claudeHold = undefined;
    this.editor = new EditorContext(() => this.pushContext());
  }

  get active() {
    return typeof this.input.send === 'function';
  }

  /** Register the handlers of every `composer.*` message on `router`. */
  register(router) {
    // These judge by the footer facts. A page that shows a chat from its own copy can be clicked before the first reading has answered.
    const judged = (act) => (entry, msg) => (this.state(entry).facts ? act(entry, msg) : this.readAndPost(entry).then(() => act(entry, msg)));
    router
      .on('composer.send', (e, m) => this.send(e, m))
      .on('composer.stop', (e) => this.stop(e))
      .on('composer.retry', (e, m) => this.retry(e, m))
      .on('composer.mode', judged((e, m) => this.setMode(e, m)))
      .on('composer.modeOpen', judged((e) => this.lookAtMode(e)))
      .on('composer.model', judged((e, m) => this.setModel(e, m.model)))
      .on('composer.ultracode', judged((e, m) => this.setUltracode(e, m.on)))
      .on('composer.effort', judged((e, m) => this.setEffort(e, m.effort)))
      .on('composer.attach', (e) => this.attach(e))
      .on('composer.pasteImage', (e, m) => this.pasteImage(e, m))
      .on('composer.dropUris', (e, m) => this.dropUris(e, m.uris))
      .on('composer.dropFile', (e, m) => this.dropFile(e, m))
      .on('composer.view', (e, m) => this.viewImage(e, m))
      .on('composer.unattach', (e, m) => this.unattach(e, m.id))
      .on('composer.reuse', (e, m) => this.reuse(e, m))
      .on('composer.mention', (e, m) => this.mention(e, m))
      .on('composer.command', (e, m) => this.command(e, m))
      .on('composer.commandsWanted', (e) => this.freshCommands(e))
      .on('composer.compact', (e) => this.compact(e))
      .on('composer.cacheTtl', judged((e, msg) => this.setCacheTtl(e, msg.ttl)))
      .on('composer.compactWindow', judged((e, msg) => this.setCompactWindow(e, msg)))
      .on('composer.autoCompact', judged((e, msg) => this.setAutoCompact(e, msg.on)))
      .on('composer.terminal', (e) => this.terminal(e))
      .on('composer.closeScreen', (e) => this.closeScreen(e))
      .on('composer.focusView', (e, msg) => this.setFocusView(msg.on))
      .on('composer.focusSaved', () => this.adoptFocusView())
      .on('session.takeover', (e) => this.takeover(e))
      .on('session.showTab', (e) => this.claudeHold && this.claudeHold.showTab(e.state.sessionId))
      .on('session.fix', (e) => this.fixBlocked(e));
    this.queue.register(router);
    this.outbox.register(router);
    return this;
  }

  /** Keep Focus view for all tabs and show it in each at once. O(tabs). */
  async setFocusView(on) {
    for (const entry of this.panels.entries.values()) this.postFocusView(entry, on);
    await this.memento?.update(FOCUS_VIEW_KEY, on);
  }

  /** A tab that had Focus view on before the switch was stored makes it the setting of all tabs; a stored choice wins. */
  async adoptFocusView() {
    if (this.memento && this.memento.get(FOCUS_VIEW_KEY) === undefined) await this.setFocusView(true);
  }

  postFocusView(entry, on) {
    this.panels.post(entry, panelProtocol.message('composer.focusView', { on }));
  }

  /** A later epic says it handles menu event `name` (for example `bookmarks`): the row stops being disabled. */
  handle(name) {
    this.handled.add(name);
  }

  state(entry) {
    if (!entry.composer) entry.composer = new ComposerState();
    return entry.composer;
  }

  note(entry, key, tone = 'error', vars, action) {
    if (tone === 'error') notify.record(key, { during: entry.composer && entry.composer.facts && entry.composer.facts.working ? 'working' : undefined });
    this.panels.post(entry, panelProtocol.message('composer.notice', { text: copy(key, vars).slice(0, protocol.MAX_NOTICE_CHARS), tone, ...(action ? { action } : {}) }));
  }

  /** Say that the CLI's prompt box was left as it was: over the user's draft (nothing was sent), or because it could not be read. False when `result` is neither. */
  boxNote(entry, result) {
    const draft = result.status === 'refused' && result.reason === 'draft';
    if (!draft && !result.boxUnread) return false;
    this.panels.post(entry, panelProtocol.message('composer.notice', { text: draft ? BOX_NOTE.draft : BOX_NOTE.unread, tone: draft ? 'error' : 'info' }));
    return true;
  }

  // ---------- keeping the footer current ----------

  /** The page is ready: send the chips it may keep, the footer facts and the menu, and start the slow clock. */
  async onReady(entry) {
    const composer = this.state(entry);
    // A tab that is shown again draws the footer it had at once; the reads below then correct it (the page is hidden until it has one).
    composer.last = composer.facts ? JSON.stringify(composer.facts) : '';
    composer.lastMenu = '';
    composer.lastCommands = '';
    if (composer.facts) this.panels.post(entry, panelProtocol.message('composer.session', composer.facts));
    // Never switched yet: the page keeps what it saved itself.
    const focusView = this.memento?.get(FOCUS_VIEW_KEY);
    if (focusView !== undefined) this.postFocusView(entry, focusView === true);
    this.panels.post(entry, panelProtocol.message('composer.attachments', { items: composer.attachments.list() }));
    this.queue.onReady(entry);
    this.postCapabilities(entry);
    if (this.caps) this.caps.refresh().catch(NOOP);
    this.postContext(entry);
    if (this.status) this.status.onReady(entry).catch(NOOP);
    for (const [id, item] of composer.attachments.items) if (item.kind === 'image') this.sendThumb(entry, id, item.path).catch(NOOP);
    // A rebuilt page gets the messages that are not Sent yet back (D-1): switching tabs loses nothing.
    // Before they are drawn again, match them with what the transcript shows: a message that was delivered while the page was away is not drawn as waiting.
    if (this.active && composer.pending.size && this.input.tracking) await this.input.poll().catch(NOOP);
    const items = [...composer.pending].map(([clientId, p]) => ({ clientId, state: p.state, text: p.text.slice(0, protocol.MAX_SEND_CHARS) }));
    this.panels.post(entry, panelProtocol.message('input.pending', { items }));
    for (const [clientId, p] of composer.pending) this.sendPendingPictures(entry, clientId, p.text, p.files).catch(NOOP);
    await this.refresh(entry);
    this.startTimer(entry);
  }

  startTimer(entry) {
    const composer = this.state(entry);
    this.stopTimer(entry);
    if (this.disposed || entry.disposed) return;
    const every = composer.fast ? HOLDER_POLL_MS : REFRESH_MS;
    if (this.status) this.status.start(entry);
    const maxAgeMs = composer.fast ? HOLDER_POLL_MS : REFRESH_MS * 3;
    composer.timer = setInterval(() => this.refresh(entry, { maxAgeMs: this.timedAge(maxAgeMs) }).catch(NOOP), every);
  }

  /** The listing age a timer or a redraw may accept instead of `ms`: a settled listing is as good as a new one (sources.js `timedAge`). */
  timedAge(ms) {
    return typeof this.input.timedAge === 'function' ? this.input.timedAge(ms) : ms;
  }

  /** Read-only sessions are read at the holder poll rate, others at the slow one; the timer restarts only when that changes. */
  pace(entry, fast) {
    const composer = this.state(entry);
    if (composer.fast === fast) return;
    composer.fast = fast;
    if (composer.timer !== undefined) this.startTimer(entry);
  }

  /** Continue here on the read-only line: the box comes back for as long as the holder stays (the user's own choice). */
  async takeover(entry) {
    const composer = this.state(entry);
    if (composer.held) {
      const outcome = await this.continueHere(entry);
      if (!outcome.ok) this.noteHeld(entry, outcome.reason);
      return;
    }
    composer.takeover = true;
    await this.refresh(entry);
  }

  /** Continue here for a session of the Claude Code panel: one run at a time, whoever asked. */
  continueHere(entry) {
    const composer = this.state(entry);
    if (!composer.continuing) {
      const { sessionId, cwd } = entry.state;
      const rows = this.panels.rowsOf(new Set([sessionId])).get(sessionId) || [];
      const session = { sessionId, cwd: composer.resumeCwd || cwd, name: rows.map((r) => r.name).find(Boolean) };
      composer.continuing = this.claudeHold.continueHere(session)
        .catch(() => ({ ok: false, reason: 'failed' }))
        .then((outcome) => {
          if (outcome.ok) composer.handOvers += 1;
          return outcome;
        })
        .finally(() => {
          composer.continuing = null;
          this.refresh(entry, { maxAgeMs: 0 }).catch(NOOP);
        });
    }
    return composer.continuing;
  }

  /** The row of the tab's session when the sidebar lists it, else what the tab knows. */
  sessionOf(entry) {
    const { sessionId, cwd } = entry.state;
    const rows = this.panels.rowsOf(new Set([sessionId])).get(sessionId) || [];
    return rows[0] || { sessionId, cwd };
  }

  fixBlocked(entry) {
    return resume.fix(this.state(entry).blocked, this.sessionOf(entry));
  }

  /**
   * Looked at when a message is about to go out, so a footer read some seconds ago decides nothing: `{ continues }` when no job runs and
   * the session is to be continued first, `{ blocked }` when it cannot be, `{ held }` when a process outside has it, else `{}` (the job
   * runs, or nothing here can continue one). One listing (`maxAgeMs` old at most), the holder, and the reads of `resumePlan`.
   */
  async continuationFor(entry, { maxAgeMs = SEND_ROW_AGE_MS } = {}) {
    const { sessionId, cwd } = entry.state;
    if (!this.claudeHold || !sessionId || typeof this.input.agentRow !== 'function') return {};
    // A hand-over that runs is joined, even once its job is listed: a later message must not overtake the one that waits for it.
    if (this.state(entry).continuing) return { continues: true };
    let listed = true;
    const row = await this.input.agentRow(sessionId, { maxAgeMs }).catch(() => { listed = false; });
    if (row) return {};
    const holder = typeof this.input.holder === 'function' ? await this.input.holder(sessionId, { maxAgeMs: 0 }).catch(() => null) : null;
    const composer = this.state(entry);
    if (holder) return composer.held && composer.held.tab ? { continues: true } : { held: true, holder };
    const plan = await resume.resumePlan({ sessionId, cwd, configDir: this.configDir, listed });
    composer.blocked = plan.blocked;
    composer.resumeCwd = plan.cwd;
    return plan.blocked ? { blocked: plan.blocked } : { continues: true };
  }

  /** Continue the session first when it is not running; false when it could not be (said in the panel). For Retry and Send now. */
  async continueIfStopped(entry) {
    const found = await this.continuationFor(entry);
    if (found.blocked || found.held) this.noteUnreachable(entry, found);
    if (!found.continues) return !found.blocked && !found.held;
    const outcome = await this.continueHere(entry);
    if (!outcome.ok) this.noteHeld(entry, outcome.reason);
    return outcome.ok;
  }

  /** Why nothing can be typed into the session now: `blocked`, the reason it cannot be continued, else `holder`, who has it open. */
  noteUnreachable(entry, { blocked, holder }) {
    if (blocked) this.note(entry, `st.blocked.${blocked}`);
    else if (holder === HOLDERS.editor) this.noteHeld(entry, 'noTab');
    else this.note(entry, 'st.readonly.exit', 'error', { client: holder || copy('st.readonly.unknown') });
  }

  noteHeld(entry, reason) {
    if (reason !== 'cancelled') this.note(entry, HELD_NOTE[reason] || HELD_NOTE.failed, 'error', { client: HOLDERS.editor });
  }

  /** A chat tab closed: once its process ended, the tabs it held are read again, so the banner goes without waiting for a poll. */
  async onTabs(event) {
    if (!event.closed.length) return;
    const held = [...this.panels.entries.values()].filter((entry) => entry.composer && entry.composer.held);
    await Promise.all(held.map(async (entry) => {
      await host.waitForExit(entry.composer.held.pid, TAB_EXIT_WAIT_MS);
      await this.refresh(entry, { maxAgeMs: 0 });
    }));
  }

  /** Whether the Claude Code panel holds the session (`holder` names an editor), remembered for Send and the tab events. */
  async readHeld(composer, sessionId, holder, maxAgeMs) {
    const found = this.claudeHold && holder === HOLDERS.editor ? await this.claudeHold.inspect(sessionId, { maxAgeMs }) : null;
    composer.held = found ? { where: found.where, tab: Boolean(found.tab), pid: found.row.pid } : null;
    if (found) composer.fromPanel = true;
  }

  stopTimer(entry) {
    const composer = this.state(entry);
    if (composer.timer !== undefined) clearInterval(composer.timer);
    composer.timer = undefined;
    clearTimeout(composer.autoTimer);
    composer.autoTimer = undefined;
    clearInterval(composer.hiddenTimer);
    composer.hiddenTimer = undefined;
    if (this.status) this.status.stop(entry);
  }

  /** A hidden tab has no clock, but a compaction holds the queue until its end is read: read it (the page gets nothing) until it ends. */
  watchCompaction(entry) {
    const composer = this.state(entry);
    if (composer.auto.phase !== 'compacting' || this.disposed || entry.disposed) return;
    composer.hiddenTimer = setInterval(() => {
      if (composer.auto.phase !== 'compacting' || entry.disposed) {
        clearInterval(composer.hiddenTimer);
        composer.hiddenTimer = undefined;
      } else if (!composer.hiddenReading) {
        composer.hiddenReading = true;
        this.readCompaction(entry).catch(NOOP).finally(() => { composer.hiddenReading = false; });
      }
    }, this.hiddenPollMs);
    if (typeof composer.hiddenTimer.unref === 'function') composer.hiddenTimer.unref();
  }

  /** One read for `watchCompaction`: the session's state and transcript tail into the auto-compact machine. O(records). */
  async readCompaction(entry) {
    const composer = this.state(entry);
    const { sessionId, cwd } = entry.state;
    const row = await this.input.agentRow(sessionId, { maxAgeMs: 0 });
    const records = await this.input.records(sessionId, { cwd, maxAgeMs: 0 });
    if (composer.hiddenTimer === undefined) return;
    composer.records = records;
    await this.autoCompactStep(entry, records, { live: Boolean(row) && this.active, working: Boolean(row) && row.state === 'working', waiting: Boolean(row) && isWaiting(row) }, { gone: !row });
  }

  /** The tab became visible or hidden: the clock only runs while it is seen. */
  onVisible(entry, visible) {
    if (visible) {
      this.state(entry).waitNotified = false;
      if (this.status) this.status.onShown(entry);
      this.startTimer(entry);
      if (this.state(entry).held) this.refresh(entry, { maxAgeMs: 0 }).catch(NOOP);
    } else {
      this.stopTimer(entry);
      this.watchCompaction(entry);
    }
  }

  /**
   * A panel closed: stop its timer and forget what it held. The files the host wrote are NOT deleted: a message that was sent names them with
   * `@path`, and the agent (or another agent that reads the session) may open them later. `sweepAttachments` removes old ones.
   */
  drop(entry) {
    const composer = this.state(entry);
    this.stopTimer(entry);
    clearTimeout(composer.growTimer);
    clearTimeout(composer.liveTimer);
    if (this.status) this.status.drop(entry);
    composer.afterTurn = undefined;
    composer.attachments.clear();
    composer.pending.clear();
  }

  /**
   * Read the session and post what changed: the footer facts, and the menu built from them. At most one read per call; failures leave the last
   * facts. The page never waits for the CLI (audit N1): when no footer state has been posted yet and the reads take longer than FIRST_STATE_MS,
   * an optimistic one that allows typing and sending goes out first, and the real one follows when the reads end.
   */
  async refresh(entry, options = {}) {
    if (this.disposed || entry.disposed || !entry.ready) return;
    const composer = this.state(entry);
    const run = this.readAndPost(entry, options);
    if (!composer.facts) {
      // A one-shot of 100 ms, not one of the panel's clocks: it is cleared the moment the reads end and holds nothing open.
      const timer = nodeTimers.setTimeout(() => this.postOptimistic(entry), FIRST_STATE_MS);
      run.then(() => nodeTimers.clearTimeout(timer), () => nodeTimers.clearTimeout(timer));
    }
    return run;
  }

  /** A new session that is still starting (or failed to start): the box takes messages, which are held until it is ready. */
  draft(entry) {
    return Boolean(entry.state.draftId && !entry.state.sessionId) && this.active;
  }

  /** The footer state before the CLI has answered: nothing is known, so the box is live (typing and Send work) while the window is active. */
  postOptimistic(entry) {
    const composer = this.state(entry);
    const sessionId = entry.state.sessionId;
    if (composer.facts || this.disposed || entry.disposed || !entry.ready) return;
    const payload = session.sessionPayload({ row: undefined, records: [], nowMs: this.clock(), cli: this.cli(), extensionVersion: this.extensionVersion, agents: 0, tasks: 0, modePressAt: undefined, ringAt: this.ringAt(), holder: null, takeover: false });
    payload.live = Boolean(sessionId) && this.active;
    payload.draft = this.draft(entry);
    payload.working = false;
    payload.claudePanel = null;
    payload.sendContinues = false;
    this.panels.post(entry, panelProtocol.message('composer.session', payload));
  }

  async readAndPost(entry, { maxAgeMs, holderAgeMs } = {}) {
    if (this.disposed || entry.disposed || !entry.ready) return;
    const composer = this.state(entry);
    const sessionId = entry.state.sessionId;
    let row;
    let records = [];
    let holder = null;
    let listed = true;
    if (sessionId && typeof this.input.agentRow === 'function') {
      row = await this.input.agentRow(sessionId, { maxAgeMs }).catch(() => { listed = false; });
    }
    // The transcript tail and who holds the session do not depend on each other: both are asked at once.
    [records, holder] = await Promise.all([
      sessionId && typeof this.input.agentRow === 'function' ? this.input.records(sessionId, { cwd: entry.state.cwd, maxAgeMs }).catch(() => []) : records,
      sessionId && typeof this.input.holder === 'function' ? this.input.holder(sessionId, { maxAgeMs: holderAgeMs === undefined ? maxAgeMs : holderAgeMs }).catch(() => null) : holder,
    ]);
    if (this.disposed || entry.disposed || !entry.ready) return;
    // A prompt written after a Shift+Tab shows the mode again: the lock ends.
    let press = sessionId ? this.pressed(sessionId) : undefined;
    if (press && probes.modeSince(records, press.at) !== undefined) {
      await this.setPress(sessionId, undefined);
      press = undefined;
    }
    if (sessionId && session.ranInBypass(records)) await this.rememberBypass(sessionId);
    const { agents, tasks } = await this.agentFacts(entry);
    if (this.disposed || entry.disposed || !entry.ready) return;
    // When the job's process started: the Agents popup tells a background call of this process from one of an earlier process.
    composer.startedAt = row && row.row && Number.isFinite(row.row.startedAt) ? row.row.startedAt : undefined;
    // A session started or a poll came round: the snapshot asks again only when it is due (a new CLI version, or 30 minutes).
    if (this.caps) this.caps.refresh().catch(NOOP);
    this.reportModelAnswer(entry, records);
    const snapshot = this.snapshot();
    const rawModel = probes.sessionInfo(records).model;
    const modelInfo = snapshot ? { key: capabilities.pickerOf(snapshot, rawModel).current.key, efforts: capabilities.effortsFor(snapshot, rawModel) } : {};
    const payload = session.sessionPayload({ row: row && row.row, records, nowMs: this.clock(), cli: this.cli(), extensionVersion: this.extensionVersion, agents, tasks, modePressAt: press && press.at, modeSeen: press && press.mode, bypassSeen: this.hadBypass(sessionId), screenModes: this.screenModes(), ringAt: this.ringAt(), holder, takeover: composer.takeover && Boolean(row), modelInfo, ownAllows: await this.ownAllows() });
    if (composer.afterTurn) composer.afterTurn.background = runsBackgroundOnly(row);
    Object.assign(payload, waitingFacts(composer.afterTurn), { messagesHeld: Boolean(sessionId) && this.messagesHeld(sessionId) });
    composer.flags = await claudeSettings.read({ configDir: this.configDir, cwd: entry.state.cwd, trusted: this.folderTrusted(entry.state.cwd) });
    if (this.disposed || entry.disposed || !entry.ready) return;
    // The transcript's confirmation of the last switch is newer than a settings file; the file answers when the session never confirmed one.
    if (payload.ultracode === null && typeof composer.flags.ultracode === 'boolean') payload.ultracode = composer.flags.ultracode;
    payload.ttlSetting = composer.flags.promptCacheTtl || null;
    payload.ttlLocked = session.cacheTtlLocked(process.env);
    // The auto-compact window for this model, whether the CLI compacts by itself, and where each is decided, from one read of the same files; the ring's
    // share follows a window of a known size only while auto-compact is on. Only the host's own variables are read, never the session's.
    const sources = await compactWindow.readSources({ configDir: this.configDir, cwd: entry.state.cwd, trusted: this.folderTrusted(entry.state.cwd), managedDir: this.managedDir });
    if (this.disposed || entry.disposed || !entry.ready) return;
    const window = await compactWindow.inEffect({ rawModel, env: process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, sources });
    const layers = compactWindow.layersOf(sources);
    const auto = compactSwitch.decide({ layers, env: process.env });
    const context = compactWindow.contextOf(payload.tokens, rawModel);
    payload.compactWindow = compactWindow.payloadOf(window);
    payload.autoCompact = compactSwitch.payloadOf({ state: auto, window, context, override: compactSwitch.overrideOf({ layers, env: process.env }) });
    payload.tokens = compactWindow.limitFor(payload.tokens, window, rawModel, auto.on);
    if (!holder) composer.takeover = false;
    await this.readHeld(composer, sessionId, holder, holderAgeMs === undefined ? maxAgeMs : holderAgeMs);
    if (this.disposed || entry.disposed || !entry.ready) return;
    if (composer.held) payload.readOnly = true;
    else if (row) composer.fromPanel = false;
    payload.claudePanel = composer.held ? { where: composer.held.where, tab: composer.held.tab } : null;
    // Send continues the session first: its tab can be closed from here, or no job runs it and nobody else holds it.
    const stopped = Boolean(this.claudeHold && sessionId && !row && !holder && !composer.held && !composer.fromPanel);
    const plan = stopped ? await resume.resumePlan({ sessionId, cwd: entry.state.cwd, configDir: this.configDir, listed }) : undefined;
    if (this.disposed || entry.disposed || !entry.ready) return;
    composer.blocked = this.active && plan ? plan.blocked : null;
    composer.resumeCwd = plan && plan.cwd;
    payload.blocked = composer.blocked;
    payload.canTakeOver = Boolean(row);
    payload.sendContinues = this.active && (composer.held ? composer.held.tab : composer.fromPanel ? !holder : Boolean(plan) && !plan.blocked);
    this.pace(entry, payload.readOnly);
    payload.live = payload.live && this.active;
    payload.draft = this.draft(entry);
    payload.working = payload.working && payload.live;
    composer.records = records;
    payload.compacting = await this.autoCompactStep(entry, records, payload, { gone: listed && !row });
    payload.compactQueued = composer.auto.phase === 'compacting' && Boolean(composer.auto.queued);
    if (this.disposed || entry.disposed || !entry.ready) return;
    this.settleEffort(composer, sessionId, records, payload);
    composer.facts = payload;
    if (typeof this.panels.syncControls === 'function') this.panels.syncControls(entry);
    this.postFacts(entry);
    for (const observer of this.observers.session) observer(entry);
    this.loadCommands(entry).catch(NOOP);
    // The turn may have ended with what this reading saw.
    if (composer.afterTurn) this.applyWaiting(sessionId);
  }

  /** The footer and the menu from the facts held, each sent only when it changed. */
  postFacts(entry) {
    const composer = this.state(entry);
    const signature = JSON.stringify(composer.facts);
    if (signature !== composer.last) {
      composer.last = signature;
      this.panels.post(entry, panelProtocol.message('composer.session', composer.facts));
    }
    this.postMenu(entry);
  }

  /**
   * The effort of this reading: a level seen set without a record (mid-turn) stands over an older transcript, and a queued choice ends when the
   * transcript tells the effort of a later time. Read at the last moment, so an older read never posts over a newer choice. O(records).
   */
  settleEffort(composer, sessionId, records, payload) {
    const ask = composer.effortAsk;
    if (ask && ask.state === 'queued' && probes.effortToldSince(records, ask.at)) composer.effortAsk = undefined;
    const set = sessionId ? this.effortSet(sessionId) : undefined;
    if (set) payload.effort = probes.sessionInfo(records, set).effort || null;
    payload.effortAsk = shownAsk(composer.effortAsk);
  }

  /** The pending choice drawn at once, ahead of the next reading. */
  postEffortAsk(entry) {
    const composer = this.state(entry);
    if (!composer.facts) return;
    composer.facts = { ...composer.facts, effortAsk: shownAsk(composer.effortAsk) };
    this.postFacts(entry);
  }

  effortSet(sessionId) {
    const map = this.memento && this.memento.get(EFFORT_KEY);
    const found = map && map[sessionId];
    return found && Number.isFinite(found.at) && this.clock() - found.at < PRESS_MAX_AGE_MS ? found : undefined;
  }

  async rememberEffort(sessionId, effort) {
    if (!this.memento) return;
    const map = { ...(this.memento.get(EFFORT_KEY) || {}), [sessionId]: { effort, at: this.clock() } };
    for (const [id, set] of Object.entries(map)) if (!(this.clock() - set.at < PRESS_MAX_AGE_MS)) delete map[id];
    await this.memento.update(EFFORT_KEY, map);
  }

  /**
   * One step of the auto-compact machine (src/core/auto-compact.js) on the records just read: sends `/compact` once for a "Prompt is too long" error the CLI
   * did not handle itself, queues the failed message again, reports a failed compaction with a Compact now retry, and looks again after a wait. Returns
   * whether a compaction is in flight (the footer ring and the transcript show it). `gone`: the listing was read and has no job for the session. O(records).
   */
  async autoCompactStep(entry, records, payload, { gone = false } = {}) {
    const composer = this.state(entry);
    const sessionId = entry.state.sessionId;
    // The job ended while it compacted: nothing will write the boundary any more, so the compaction is over now, not after the usual wait.
    const ended = gone && composer.auto.phase === 'compacting';
    if (!sessionId || (!payload.live && !ended)) return false;
    // A queued /compact stays queued while the turn waits for an answer, and one still being typed is no compaction that ended without a trace.
    const working = payload.working || (composer.auto.queued && payload.waiting === true) || (composer.typingCompact > 0 && !ended);
    const result = autoCompact.step(composer.auto, { records, working, enabled: this.autoCompactOn() !== false, now: this.clock(), delayMs: ended ? 0 : this.autoCompactDelayMs });
    composer.auto = result.state;
    for (const effect of result.effects) {
      if (effect.type === 'wait') {
        clearTimeout(composer.autoTimer);
        composer.autoTimer = setTimeout(() => this.refresh(entry).catch(NOOP), Math.max(50, effect.ms));
        if (typeof composer.autoTimer.unref === 'function') composer.autoTimer.unref();
      } else if (effect.type === 'compact') {
        // Another window or an earlier life of this tab may have answered this error: then nothing is sent.
        if (await this.claims.claim(sessionId, effect.key)) {
          composer.autoKey = effect.key;
          this.sendAutoCompact(entry, sessionId, effect.prompt).catch(NOOP);
        } else composer.auto = { ...composer.auto, phase: 'idle' };
      } else if (effect.type === 'done') {
        this.queue.compacted(entry);
      } else if (effect.type === 'failed') {
        this.queue.compactionFailed(entry);
        this.note(entry, `cmp.autocompact.failed.${effect.reason}`, 'error', undefined, 'compact');
        if (composer.autoKey) await this.claims.settle(sessionId, composer.autoKey, { failed: true });
        composer.autoKey = undefined;
      }
    }
    payload.ownCompactions = await this.ownCompactions(sessionId, records);
    return composer.auto.phase === 'compacting' && !composer.auto.queued;
  }

  /**
   * A `/compact` is about to be written (typed, or queued behind the running turn): watch for its boundary and hold the queue meanwhile. Progress
   * shows once no turn stands before it. Returns what takes it back, for a send that wrote nothing.
   */
  expectCompaction(entry) {
    const composer = this.state(entry);
    const before = composer.auto;
    composer.auto = { ...autoCompact.compactionSent(before, composer.records, this.clock()), queued: Boolean(composer.facts && composer.facts.working) };
    return () => { composer.auto = before; };
  }

  /** Resolves `sending`, a `/compact` on its way into the CLI (an attach, a look at the box): until then an idle session does not count as one that did not compact. */
  async typingCompact(entry, sending) {
    const composer = this.state(entry);
    composer.typingCompact += 1;
    try {
      return await sending;
    } finally {
      composer.typingCompact -= 1;
    }
  }

  /**
   * The automatic compaction: `/compact` through the input channel once, and the failed message as a held item (send now, edit, remove) that goes out
   * when the compaction ends. It is held before `/compact` is typed, so a compaction that ends during that send releases it too.
   */
  async sendAutoCompact(entry, sessionId, prompt) {
    const held = typeof prompt === 'string' ? this.queue.holdForCompaction(entry, prompt) : undefined;
    const result = await this.typingCompact(entry, this.input.send(sessionId, '/compact'));
    if (result.status === 'refused' || result.status === 'failed' || result.status === 'noLive') {
      const composer = this.state(entry);
      composer.auto = { ...composer.auto, phase: 'idle' };
      if (held !== undefined) this.queue.drop(entry, held);
      this.note(entry, 'cmp.autocompact.failed.none', 'error', undefined, 'compact');
      if (composer.autoKey) await this.claims.settle(sessionId, composer.autoKey, { failed: true });
      composer.autoKey = undefined;
      return;
    }
    this.refresh(entry).catch(NOOP);
  }

  /**
   * The boundaries of the compactions Familiar started (the CLI records our typed `/compact` as manual): a claim without a boundary takes the first one
   * after its error. O(claims * records), and records are read only while a claim is open.
   */
  async ownCompactions(sessionId, records) {
    const boundaries = [];
    for (const claim of await this.claims.list(sessionId)) {
      let { boundary } = claim;
      if (!boundary && !claim.failed) {
        boundary = autoCompact.boundaryAfterError(records, claim.key);
        if (boundary) await this.claims.settle(sessionId, claim.key, { boundary });
      }
      if (boundary) boundaries.push(boundary);
    }
    return boundaries.slice(-protocol.MAX_OWN_COMPACTIONS);
  }

  /**
   * Type a command (`/compact`) while a turn runs, with a bubble the user can see (Queued): the CLI runs it when the turn ends. The text goes exactly as
   * given. A person's message is never written this way: it waits in the held queue (panel-queue.js).
   */
  async queueVisible(entry, text) {
    const sessionId = entry.state.sessionId;
    const clientId = `h${this.clock().toString(36)}${(this.hostIds = (this.hostIds || 0) + 1).toString(36)}`;
    const composer = this.state(entry);
    composer.pending.set(clientId, { text, state: 'queued' });
    this.panels.post(entry, panelProtocol.message('input.pending', { items: [{ clientId, state: 'queued', text: text.slice(0, protocol.MAX_SEND_CHARS) }] }));
    const undo = isCompact(text) ? this.expectCompaction(entry) : undefined;
    const send = this.input.send(sessionId, text, { clientId });
    const sending = undo ? this.typingCompact(entry, send) : send;
    this.track();
    const result = await sending;
    if (result.status === 'refused' || result.status === 'noLive') {
      composer.pending.delete(clientId);
      this.queue.refused(entry, { clientId, text });
    }
    if (undo && WRITTEN_NOTHING.has(result.status)) undo();
    this.report(entry, clientId, result);
    this.track();
    this.refresh(entry).catch(NOOP);
  }

  /** The live state of the session as the CLI listing last said it: the transcript's working line follows it (it was only the views' 5 s poll before). */
  setWorking(entry, working) {
    entry.working = working;
    entry.workingAt = this.clock();
    if (typeof this.panels.syncWorking === 'function') this.panels.syncWorking(entry);
  }

  /**
   * The transcript grew (a record the CLI wrote): read the session's live state now, so the working line and the Stop button follow the turn within a listing (about
   * 50 ms) instead of the next poll (up to 5 s, or 20 s for the footer). One read at a time, a new one asked meanwhile runs after LIVE_GAP_MS; a change of state
   * posts the footer. O(1) per call; one listing per read.
   */
  onGrow(entry) {
    const composer = this.state(entry);
    if (this.disposed || entry.disposed || !entry.ready || !entry.state.sessionId || typeof this.input.agentRow !== 'function') return;
    if (typeof this.input.wake === 'function') this.input.wake(entry.state.sessionId);
    this.refreshAfterGrowth(entry, composer);
    if (composer.live) {
      composer.liveAgain = true;
      return;
    }
    const wait = this.midTurn(entry) ? (composer.liveAt || 0) + LIVE_KNOWN_MS - this.clock() : 0;
    if (wait > 0) {
      this.readLater(entry, composer, wait);
      return;
    }
    this.readLive(entry, composer);
  }

  /** The session is known to work and its transcript shows the turn going on: what the listing would say is known. O(1). */
  midTurn(entry) {
    const { facts } = this.state(entry);
    return Boolean(facts && facts.working && entry.tx && entry.tx.inited && entry.tx.session.turnOpen);
  }

  /** One more look after `wait` ms, so that the last growth of a burst is never the one that was skipped. */
  readLater(entry, composer, wait) {
    if (composer.liveTimer !== undefined) return;
    composer.liveTimer = setTimeout(() => {
      composer.liveTimer = undefined;
      if (!this.disposed && !entry.disposed && entry.ready && !composer.live) this.readLive(entry, composer);
    }, wait);
    if (typeof composer.liveTimer.unref === 'function') composer.liveTimer.unref();
  }

  readLive(entry, composer) {
    clearTimeout(composer.liveTimer);
    composer.liveTimer = undefined;
    composer.live = true;
    this.liveReads(entry, composer).catch(NOOP).finally(() => { composer.live = false; });
  }

  /** New records carry new footer facts (the context used, the effort): one read per GROW_REFRESH_MS while they arrive. */
  refreshAfterGrowth(entry, composer) {
    if (composer.growTimer !== undefined) return;
    composer.growTimer = setTimeout(() => {
      composer.growTimer = undefined;
      this.refresh(entry, { maxAgeMs: this.midTurn(entry) ? LIVE_KNOWN_MS : LIVE_SHARE_MS, holderAgeMs: HOLDER_LIVE_AGE_MS }).catch(NOOP);
    }, GROW_REFRESH_MS);
    if (typeof composer.growTimer.unref === 'function') composer.growTimer.unref();
  }

  async liveReads(entry, composer) {
    do {
      composer.liveAgain = false;
      composer.liveAt = this.clock();
      const row = await this.input.agentRow(entry.state.sessionId, { maxAgeMs: 0 }).catch(() => undefined);
      if (this.disposed || entry.disposed || !entry.ready) return;
      const working = Boolean(row) && row.state === 'working';
      this.setWorking(entry, working);
      if (!composer.facts || composer.facts.working !== working) await this.refresh(entry, { maxAgeMs: LIVE_SHARE_MS, holderAgeMs: HOLDER_LIVE_AGE_MS });
      if (composer.liveAgain && this.midTurn(entry)) {
        this.readLater(entry, composer, LIVE_KNOWN_MS);
        return;
      }
      if (composer.liveAgain) await new Promise((resolve) => nodeTimers.setTimeout(resolve, LIVE_GAP_MS).unref());
    } while (composer.liveAgain && !this.disposed && !entry.disposed);
  }

  /** How many agents and background tasks run, and (with a status row) the git facts posted when they changed. */
  async agentFacts(entry) {
    if (!this.status) return { agents: await this.agentsCount(entry).catch(() => 0), tasks: 0 };
    const counts = await this.status.read(entry);
    this.status.pushGit(entry).catch(NOOP);
    this.status.watch(entry).catch(NOOP);
    return counts;
  }

  /** The state of the menu's switches where it was read (transcript or the CLI's settings file); a missing key is unknown. */
  switchFacts(composer) {
    const out = {};
    const ultracode = (composer.facts || {}).ultracode;
    if (typeof ultracode === 'boolean') out.workflows = ultracode;
    // A file without the key means on: the CLI's own /config says "Switch automatically" then (spike 2026-12-22).
    out.fallback = (composer.flags || {}).switchModelsOnFlag !== false;
    return out;
  }

  /** The menu rows with the footer's facts; posted only when it changed. */
  postMenu(entry) {
    const composer = this.state(entry);
    const facts = composer.facts || {};
    const sections = menu.build({
      handled: this.handled,
      facts: { caps: capabilities.togglesOf(this.snapshot(), facts.modelRaw), efforts: facts.efforts, switches: this.switchFacts(composer), agents: (facts.agents || 0) + (facts.tasks || 0), runs: 0, model: facts.model, effort: facts.effortAsk ? facts.effortAsk.level : facts.effort, live: facts.live, working: facts.working, readOnly: facts.readOnly, drift: facts.drift },
    });
    const version = facts.agentVersion ? copy('menu.version', { agentVersion: facts.agentVersion }) : '';
    const signature = JSON.stringify([sections, version, this.extensionVersion]);
    if (signature === composer.lastMenu) return;
    composer.lastMenu = signature;
    this.panels.post(entry, panelProtocol.message('composer.menu', { sections, version, versionTitle: this.extensionVersion ? copy('menu.version.title', { version: this.extensionVersion }) : '' }));
  }

  /**
   * The commands and skills of the tab's folder, for a new, stopped or running session alike: asked until a list was read, never awaited by
   * a send. The registry behind `input.commands` runs the CLI once per folder and spaces the tries after a failure.
   */
  async loadCommands(entry) {
    const composer = this.state(entry);
    const folder = entry.state.cwd;
    if (composer.loadingCommands || !folder || folder === composer.commandsFolder || typeof this.input.commands !== 'function') return;
    composer.loadingCommands = true;
    try {
      // The job moved (`/cd`): the other folder's skills leave the menu.
      if (composer.registry) {
        composer.registry = composer.commandsFolder = undefined;
        this.postCommands(entry);
      }
      const list = await this.input.commands(folder);
      if (!list || entry.disposed || entry.state.cwd !== folder) return;
      composer.registry = list.names;
      composer.commandsFolder = folder;
      this.postCommands(entry);
    } finally {
      composer.loadingCommands = false;
    }
  }

  /**
   * The `/` menu opened: the folder's list is asked again, so a skill or command added since the tab was opened is in the menu. The page
   * draws the list it has meanwhile and nothing waits for this; the registry keeps it to one run per folder.
   */
  async freshCommands(entry) {
    const composer = this.state(entry);
    const folder = entry.state.cwd;
    if (!folder || folder !== composer.commandsFolder) return this.loadCommands(entry);
    const list = await this.input.commands(folder, { refresh: true });
    if (!list || entry.disposed || entry.state.cwd !== folder) return undefined;
    composer.registry = list.names;
    return this.postCommands(entry);
  }

  // ---------- delivery ----------

  /** A delivery state from the input channel: it goes to the page of that session, and the poll timer runs while any message waits. */
  onDelivery(sessionId, clientId, state) {
    const entry = this.panels.entries.get(sessionId);
    if (entry) {
      const pending = this.state(entry).pending.get(clientId);
      // Unrecorded is settled like Sent: the CLI took it, and no transcript item will come for it.
      const settled = state === 'sent' || state === 'unrecorded';
      if (pending) {
        pending.state = state;
        // The pasted images stay on disk after the message is Sent: the message names them with `@path`, and the session may read them again.
        if (settled) this.state(entry).pending.delete(clientId);
      }
      if (settled) this.queue.seen(entry, clientId);
      if (state === 'failed') notify.record('send.failed');
      // Not sent: the message goes back above the box with its actions instead of a bubble that can only be retried.
      if (state !== 'failed' || !this.queue.unconfirmed(entry, clientId)) this.panels.post(entry, panelProtocol.message('input.delivery', { clientId, state }));
    }
    // Also with no page to hear it, and for a command, which leaves no words to look for.
    if (state === 'sent' || state === 'unrecorded') this.queue.finish(clientId);
    for (const observer of this.observers.delivery) observer(sessionId, clientId, state);
    this.track();
  }

  /** The page is about to be given `inputs`: `{ ids, done }`, the waiting messages they replace and what to call once the page has been told. */
  settle(entry, inputs, options) {
    const sessionId = entry.state.sessionId;
    return sessionId && typeof this.input.drawn === 'function' ? this.input.drawn(sessionId, inputs, options) : { ids: [], done: NOOP };
  }

  /** The page shows the transcript's record of `clientId` already: what still waits for it goes. */
  onDrawn(sessionId, clientId) {
    const entry = this.panels.entries.get(sessionId);
    if (!entry) return;
    this.panels.post(entry, panelProtocol.message('input.dropped', { clientId }));
    this.queue.post(entry);
  }

  /** Before the page of `entry` gets its list: the messages an earlier page left on it are followed, so the list names those it holds. */
  async beforeInit(entry) {
    const { handed = [] } = entry;
    entry.handed = undefined;
    if (handed.length && this.active) await this.outbox.expect(entry, handed);
  }

  /** A terminal step began (the terminal is in front; `command` is the slash command whose screen it shows) or ended (back to the panel, which is shown again). */
  onStep(sessionId, what, command) {
    const entry = this.panels.entries.get(sessionId);
    if (!entry) return;
    if (what === 'shown') this.note(entry, command ? 'cmp.note.step.command' : 'cmp.note.step', 'wait', { command }, 'close');
    else entry.panel.reveal(undefined, false);
  }

  /** Poll the delivery state once a second while a message waits to show in the transcript; the timer ends by itself. */
  track() {
    if (this.tracker !== undefined || this.disposed || !this.input.tracking) return;
    this.tracker = setInterval(() => {
      this.input.poll().catch(NOOP);
      if (!this.input.tracking) this.stopTracking();
    }, TRACK_MS);
  }

  stopTracking() {
    if (this.tracker !== undefined) clearInterval(this.tracker);
    this.tracker = undefined;
  }

  // ---------- sending ----------

  /**
   * One note for a send that did not go out. A refusal (nothing to send, waiting, no live session) writes nothing, so the page takes the
   * bubble back and puts the text in the box again (`input.refused`); only a failure of the channel is a Not sent with Retry.
   */
  report(entry, clientId, result) {
    const refusal = result.status === 'refused' || result.status === 'noLive';
    const told = this.boxNote(entry, result);
    if (result.status === 'refused') {
      if (!told) this.note(entry, REFUSED_NOTE[result.reason] || 'cmp.note.failed', result.reason === 'waiting' ? 'wait' : 'error');
    } else if (result.status === 'noLive') this.note(entry, 'cmp.note.noLive');
    else if (result.status === 'failed') this.note(entry, 'cmp.note.failed');
    else return;
    if (refusal && result.reason === 'waiting') this.offerTerminal(entry);
    if (clientId && refusal) this.panels.post(entry, panelProtocol.message('input.refused', { clientId, reason: String(result.reason || result.status).slice(0, 20) }));
  }

  /**
   * Nothing of `msg` was typed: the page takes its bubble back and puts the text in the box again, or asks for it above the box (`queue.undo`)
   * when the box holds something else by then. Without a page the queue keeps it.
   */
  turnAway(entry, msg, reason) {
    if (this.keepUnsent(entry, msg)) return;
    this.queue.refused(entry, msg);
    // The page let go of the chips with the send: they come back ahead of the text.
    this.panels.post(entry, panelProtocol.message('composer.attachments', { items: this.state(entry).attachments.list() }));
    this.panels.post(entry, panelProtocol.message('input.refused', { clientId: msg.clientId, reason: String(reason).slice(0, 20) }));
  }

  /** When the tab is hidden there is no page to take `msg` back: it is kept. True when it was. */
  keepUnsent(entry, msg) {
    if (entry.ready) return false;
    this.keepAbove(entry, msg);
    return true;
  }

  /** `msg` stays above the box as Not sent, with its files, which leave the box. */
  keepAbove(entry, msg) {
    const { attachments: held } = this.state(entry);
    const files = held.take(msg.attachments || []).map(({ kind, name, path, own }) => ({ kind, name, path, own: own === true }));
    this.queue.wait(entry, { id: msg.clientId, text: msg.text, files, named: [], at: this.clock(), restored: this.clock(), unsent: true });
    this.panels.post(entry, panelProtocol.message('composer.attachments', { items: held.list() }));
    this.queue.changed(entry);
  }

  /**
   * The session waits for an answer. The panel's own strip says so and offers the terminal step (FC-SND-10); a host notification is raised only
   * when the panel is hidden, so the user is told, and at most once per wait (cleared when the panel is shown again).
   */
  offerTerminal(entry) {
    const composer = this.state(entry);
    if (entry.panel.visible || composer.waitNotified) return;
    composer.waitNotified = true;
    notify.choose(copy('cmp.note.waiting'), [copy('cmp.note.waiting.open')], { severity: 'info', life: this.life })
      .then((choice) => (choice === copy('cmp.note.waiting.open') && !entry.disposed ? this.terminal(entry) : undefined)).catch(NOOP);
  }

  /** `/exit` and `/quit`: the panel's tab closes and nothing is written. */
  leave(entry, clientId) {
    this.queue.finish(clientId);
    this.panels.post(entry, panelProtocol.message('input.refused', { clientId, reason: 'detach' }));
    entry.panel.dispose();
  }

  /**
   * A message's place among those sent to this tab, taken the moment it arrives: `before` resolves once every earlier one has been written or
   * given up, with why when the one just ahead could not reach the session. `done(failed)` gives the place up; a second call does nothing.
   * A quicker look at the session therefore never puts a later message ahead of an earlier one. O(1).
   */
  takeTurn(entry) {
    const composer = this.state(entry);
    const before = composer.writing || Promise.resolve(undefined);
    let done;
    const own = new Promise((resolve) => { done = resolve; });
    const turn = before.then(() => own);
    composer.writing = turn;
    turn.then(() => { if (composer.writing === turn) composer.writing = undefined; });
    return { before, done };
  }

  async send(entry, msg) {
    const turn = this.takeTurn(entry);
    try {
      await this.sendInTurn(entry, msg, turn);
    } finally {
      turn.done();
    }
  }

  async sendInTurn(entry, msg, turn) {
    const sessionId = entry.state.sessionId;
    if (!this.active || (!sessionId && !entry.state.draftId)) {
      this.report(entry, undefined, { status: 'noLive' });
      this.turnAway(entry, msg, 'noLive');
      return;
    }
    const text = logic.sanitize(msg.text);
    const side = logic.slashParts(text.trim());
    if (sessionId && side && side.name === 'btw') {
      this.panels.fire(panelProtocol.event(panelProtocol.EVENTS.sideQuestion, { sessionId, text: side.rest.trim() }));
      if (!this.handled.has('sideQuestion')) this.note(entry, 'cmp.note.btw', 'info');
      return;
    }
    // A command the panel answers itself is never typed and never queued: its bubble goes.
    if (side && this.commands && !(msg.attachments || []).length && route(side.name, side.rest)) {
      this.queue.finish(msg.clientId);
      this.panels.post(entry, panelProtocol.message('input.dropped', { clientId: msg.clientId }));
      turn.done();
      await this.commands.run(entry, side.name);
      return;
    }
    const composer = this.state(entry);
    const continues = Boolean(composer.facts && (composer.facts.claudePanel || composer.facts.sendContinues));
    const since = composer.handOvers;
    // Leaving closes the tab and writes nothing: a starting session does not hold it (a held `/exit` would never go out).
    if ((continues || !sessionId) && side && LEAVE_COMMANDS.has(side.name)) return this.leave(entry, msg.clientId);
    // The host holds read-only itself: a page with a stale state would fork a conversation that is open elsewhere. Continuing it here is not that.
    if (composer.facts && composer.facts.readOnly && !continues) {
      this.turnAway(entry, msg, 'readonly');
      return;
    }
    const named = editorContext.mentionsFor(this.editor.current(), folderOf(entry), msg.context, this.editor.allowed());
    // A message sent during a turn, or behind one that is held, waits in the queue instead of being written (the order stays).
    // "Send now" skips the queue, except while a new session is still starting: there is nothing to write to yet.
    if ((msg.now !== true || !sessionId) && await this.holdInOrder(entry, msg, text, named)) return;
    const full = attachments.withMentions(text, [...composer.attachments.paths(msg.attachments), ...named]);
    const files = (msg.attachments || []).map((id) => composer.attachments.items.get(id)).filter(Boolean).map(({ kind, name, path: file, own }) => ({ kind, name, path: file, own: own === true }));
    const record = { text: msg.text, state: 'sending', files };
    composer.pending.set(msg.clientId, record);
    // What was sent earlier goes first. A message that waited behind one that could not reach the session goes back with it: no second attempt.
    const failed = await turn.before || await this.reach(entry, continues, since);
    if (failed) {
      // Nothing was written: the page gets its text back.
      turn.done(failed);
      composer.pending.delete(msg.clientId);
      if (failed.handOver) this.noteHeld(entry, failed.reason);
      else this.refresh(entry, { maxAgeMs: 0 }).catch(NOOP);
      this.turnAway(entry, msg, failed.reason);
      return;
    }
    // Claimed before the first key: whoever finds the message again after a reload or a lost connection knows that it may have been typed.
    if (await this.queue.claim(msg.clientId) === 'taken') {
      composer.pending.delete(msg.clientId);
      this.queue.wait(entry, { id: msg.clientId, text: msg.text, files, named, at: this.clock(), unconfirmed: true });
      this.queue.changed(entry);
      return;
    }
    // Kept in saved state until the transcript shows it; a command leaves no prompt record to match, so it is not kept.
    if (!/^\s*[/!]/.test(text)) {
      this.queue.sending(entry, { id: msg.clientId, text: msg.text, files, named });
    }
    const undo = isCompact(text) ? this.expectCompaction(entry) : undefined;
    // An earlier message that found no job is being continued and sent again: this one goes after it.
    if (composer.resending) await composer.resending;
    const send = this.sendOrContinue(entry, sessionId, full, msg.clientId);
    const sending = undo ? this.typingCompact(entry, send) : send;
    // The channel writes in the order it is called, so the next message may go now.
    turn.done();
    // The delivery clock runs from the call (Sending times out into Not sent even when the send never returns): poll from now, not from the end.
    this.track();
    const result = await sending;
    if (undo && WRITTEN_NOTHING.has(result.status)) undo();
    if (result.status === 'detach') {
      // /exit and /quit: leave. The panel's tab closes; the session keeps running in the background.
      composer.pending.delete(msg.clientId);
      this.queue.forget(entry, msg.clientId);
      await this.queue.unclaim(msg.clientId);
      this.leave(entry, msg.clientId);
      return;
    }
    const refused = result.status === 'refused' || result.status === 'noLive';
    // Before it is forgotten: an item missing from a save counts as removed.
    const kept = refused && this.keepUnsent(entry, msg);
    if (refused) {
      // Nothing was written: the chips stay, and the page gets the text back.
      composer.pending.delete(msg.clientId);
      this.queue.forget(entry, msg.clientId);
      await this.queue.unclaim(msg.clientId);
    } else {
      this.recordOwners(sessionId, composer.attachments.take(msg.attachments)).catch(NOOP);
    }
    this.panels.post(entry, panelProtocol.message('composer.attachments', { items: composer.attachments.list() }));
    if (result.status === 'failed') {
      this.queue.unconfirmed(entry, msg.clientId);
      const held = result.wrote === false && await this.queue.neverTyped(entry, msg.clientId);
      // A command that may have run has a bubble, not an item above the box: it says so there.
      if (!held && result.wrote && composer.pending.has(msg.clientId)) {
        record.state = 'unconfirmed';
        this.panels.post(entry, panelProtocol.message('input.delivery', { clientId: msg.clientId, state: 'unconfirmed' }));
      }
    }
    this.report(entry, undefined, result);
    if (refused && !kept) this.turnAway(entry, msg, result.reason || result.status);
    this.track();
    this.refresh(entry).catch(NOOP);
  }

  /**
   * `input.send`, called at once. When the channel finds no live job (`noLive`: it looks before it writes, so nothing was written), the job ended
   * between the composer's look and the write: the session is looked at afresh, continued when it is not running, and the same message sent once
   * more. One more try at most; a session that is blocked or held elsewhere, or a continuation that fails, keeps the noLive answer (the page gets
   * its text back). Until the second try is called, `composer.resending` holds back the messages that come after (sendInTurn), so none overtakes
   * it; a send that hangs holds back nothing. Resolves the channel's last result.
   */
  async sendOrContinue(entry, sessionId, full, clientId) {
    const first = await this.input.send(sessionId, full, { clientId });
    if (first.status !== 'noLive' || !this.active || entry.disposed) return first;
    const composer = this.state(entry);
    const step = this.sendAgain(entry, sessionId, full, clientId, composer.resending);
    const gate = step.then(NOOP, NOOP);
    composer.resending = gate;
    const again = await step.catch(() => undefined);
    if (composer.resending === gate) composer.resending = undefined;
    if (!again) return first;
    this.track();
    return again.sending;
  }

  /** The second try of `sendOrContinue`, after `earlier` (a second try already under way): `{ sending }` once it is called, else undefined. */
  async sendAgain(entry, sessionId, full, clientId, earlier) {
    if (earlier) await earlier;
    const composer = this.state(entry);
    const since = composer.handOvers;
    const found = await this.continuationFor(entry, { maxAgeMs: 0 });
    // The tab may show another session by now: continuing it would continue that one, not the session the message was written to.
    if (found.blocked || found.held || entry.state.sessionId !== sessionId) return undefined;
    // Not running: continued first. Running again (a message sent meanwhile continued it, also while this looked): written to as it is.
    const outcome = found.continues && composer.handOvers === since ? await this.continueHere(entry) : { ok: true };
    if (!outcome.ok) {
      this.noteHeld(entry, outcome.reason);
      return undefined;
    }
    return { sending: this.input.send(sessionId, full, { clientId }) };
  }

  /**
   * Hold `msg` if the queue must have it; resolves true when it did. One decision at a time per panel, in the order the messages came: each may
   * look at the session first, and a quicker look must not put a later message ahead. The wait is bounded (shouldHold), and it covers the decision only.
   */
  holdInOrder(entry, msg, text, named) {
    const composer = this.state(entry);
    const turn = (composer.deciding || Promise.resolve()).then(async () => {
      if (!(await this.queue.shouldHold(entry, text, msg.queue === true))) return false;
      this.queue.hold(entry, msg, named);
      return true;
    });
    composer.deciding = turn.catch(NOOP);
    return turn;
  }

  /**
   * Bring the session within reach of one message: looked at now, whatever the footer last said, and continued when it is not running.
   * Resolves undefined when it can be written to, else `{ reason, handOver }`; `handOver` says the hand-over itself failed, which is worth a note.
   * `continues` is what the footer said, for a session of the Claude Code panel, which goes through its own hand-over; `since` is the count of
   * hand-overs when the message arrived.
   */
  async reach(entry, continues, since) {
    const composer = this.state(entry);
    let found = { continues };
    const ofPanel = Boolean(composer.facts && composer.facts.claudePanel) || composer.fromPanel;
    if (!ofPanel || composer.handOvers !== since) found = await this.continuationFor(entry);
    if (found.blocked || found.held) return { reason: found.held ? 'readonly' : found.blocked, handOver: false };
    // A hand-over that ended while this looked (another message's) left the session running: it is not continued twice.
    if (!found.continues || (composer.handOvers !== since && !composer.continuing)) return undefined;
    const outcome = await this.continueHere(entry);
    return outcome.ok ? undefined : { reason: outcome.reason, handOver: true };
  }

  async retry(entry, msg) {
    if (!this.active) return;
    const turn = this.takeTurn(entry);
    let sending;
    try {
      await turn.before;
      if (!(await this.continueIfStopped(entry))) return;
      sending = this.input.retry(msg.clientId);
    } finally {
      turn.done();
    }
    const result = await sending;
    if (result.status === 'unknown') this.note(entry, 'cmp.note.noLive');
    else this.report(entry, undefined, result);
    this.track();
  }

  /**
   * Stop the turn (the Stop button, Esc). A press while a stop of the same tab is under way joins it, so a second Esc never writes a second Esc
   * into a CLI that may be idle by then (Esc twice there opens its rewind dialog). A stop that cannot be made or confirmed says so.
   */
  stop(entry) {
    const composer = this.state(entry);
    if (!composer.stopping) composer.stopping = this.stopOnce(entry).finally(() => { composer.stopping = undefined; });
    return composer.stopping;
  }

  async stopOnce(entry) {
    const sessionId = entry.state.sessionId;
    if (!sessionId || !this.active) {
      this.note(entry, 'cmp.note.noLive');
      return;
    }
    const result = await this.input.stop(sessionId);
    if (result !== 'stopped') this.note(entry, result === 'noLive' ? 'cmp.note.noLive' : 'cmp.note.stop');
    this.refresh(entry).catch(NOOP);
  }

  /** The last mode press of `sessionId` as `{ at, mode? }` (kept in the editor's state, so a reload or a second window sees it), or undefined; `mode` is what the screen said after it. */
  pressed(sessionId) {
    const map = this.memento && this.memento.get(PRESS_KEY);
    const found = map && map[sessionId];
    const press = typeof found === 'number' ? { at: found } : found;
    return press && Number.isFinite(press.at) && this.clock() - press.at < PRESS_MAX_AGE_MS ? press : undefined;
  }

  async setPress(sessionId, at, mode) {
    if (!this.memento) return;
    const map = { ...(this.memento.get(PRESS_KEY) || {}) };
    if (at === undefined) delete map[sessionId];
    else map[sessionId] = mode ? { at, mode } : at;
    for (const [id, press] of Object.entries(map)) if (!(this.clock() - (typeof press === 'number' ? press : press.at) < PRESS_MAX_AGE_MS)) delete map[id];
    await this.memento.update(PRESS_KEY, map);
  }

  hadBypass(sessionId) {
    const list = this.memento && this.memento.get(BYPASS_KEY);
    return Array.isArray(list) && list.includes(sessionId);
  }

  async rememberBypass(sessionId) {
    if (!this.memento || this.hadBypass(sessionId)) return;
    const list = this.memento.get(BYPASS_KEY);
    await this.memento.update(BYPASS_KEY, [...(Array.isArray(list) ? list : []), sessionId].slice(-MAX_BYPASS_SESSIONS));
  }

  /**
   * The mode the CLI's first plan option switches the session of `entry` to (permission-modes.md): Bypass where the session ran in it, accept
   * edits where its model has no auto mode, else auto.
   */
  planAuto(entry) {
    if (this.hadBypass(entry.state.sessionId)) return BYPASS;
    return capabilities.autoUnavailable(this.snapshot(), (this.state(entry).facts || {}).modelRaw) ? 'acceptEdits' : 'auto';
  }

  /** True when the screen of a session can be read, so any mode can be reached and verified. */
  screenModes() {
    return typeof this.input.modeScreenSupported === 'function' && this.input.modeScreenSupported();
  }

  /**
   * The HOST's question before a step that can end in Bypass: a notification the page cannot answer (nothing it sends can stand for the answer).
   * `mode` is where the step is meant to go; where that is not Bypass, the step leaves Plan blind and the next mode may be Bypass.
   */
  confirmMode(mode) {
    const effect = copy(mode === BYPASS ? 'cmp.mode.bypass.effect' : 'cmp.mode.confirm.text');
    return notify.confirm(copy('cmp.mode.ask', { mode: copy(`mode.${mode}`) }), effect, copy('cmp.mode.ask.button'), { life: this.life });
  }

  /**
   * A change of the permission mode, at once; only a step that can end in Bypass is asked by the HOST first. Where the session's screen can be
   * read, any mode: the screen says where Shift+Tab is before the first press and after each one (core/mode-screen.js), and a screen that says
   * nothing gets no key. Elsewhere one step from the mode the transcript showed. One change of a session at a time: the claim is taken before
   * the first await, so a second click starts no second one.
   */
  async setMode(entry, msg) {
    const sessionId = entry.state.sessionId;
    const composer = this.state(entry);
    const facts = composer.facts;
    if (!sessionId || !this.active || !facts) return this.note(entry, 'cmp.note.noLive');
    // The mode the button shows, picked while a switch waits, takes that one back, also when the session has ended meanwhile.
    if (composer.afterTurn && msg.mode === facts.mode) {
      this.dropAfterTurn(entry);
      // Where messages are held, the pick also says where the session stands now: it is looked at as any other.
      if (!this.messagesHeld(sessionId)) return undefined;
    }
    if (!facts.live) return this.note(entry, 'cmp.note.noLive');
    // As for Send: a page with a stale state must not press into a conversation that is open elsewhere.
    if (facts.readOnly) return this.note(entry, 'cmp.readonly', 'info', { client: facts.holder || copy('cmp.readonly.unknown') });
    if (this.stepping.has(sessionId)) return this.note(entry, 'mode.locked', 'info');
    if (!this.screenModes()) return this.stepMode(entry, sessionId, facts, msg.mode);
    this.stepping.add(sessionId);
    try {
      const from = await this.input.screenMode(sessionId);
      if (this.disposed || entry.disposed) return undefined;
      if (!from) return this.note(entry, 'cmp.note.mode.unread');
      return await this.switchMode(entry, sessionId, from, msg.mode);
    } finally {
      this.stepping.delete(sessionId);
    }
  }

  /**
   * True unless a fresh listing says that the session's turn is over (`turnOver`) and no message just sent is still starting one: a failed
   * read and no job count as a turn that runs, so that a switch which must not pass a looser mode then waits instead of walking.
   */
  async turnRuns(sessionId) {
    try {
      if (!turnOver(await this.input.agentRow(sessionId, { maxAgeMs: 0, fresh: true }))) return true;
      return typeof this.input.turnStarting === 'function' && await this.input.turnStarting(sessionId);
    } catch {
      return true;
    }
  }

  async switchMode(entry, sessionId, from, target) {
    if (from === BYPASS) await this.rememberBypass(sessionId);
    // Into Bypass is asked first, and so is sending on into a session that already stands there.
    if (target === BYPASS && (from !== target || this.messagesHeld(sessionId)) && !(await this.confirmMode(target))) return undefined;
    if (this.disposed || entry.disposed) return undefined;
    this.dropAfterTurn(entry);
    return this.walkAlone(entry, sessionId, target);
  }

  /**
   * The walk to `target` with nothing else sent into the session meanwhile, by any tab or window (input-channel.js `exclusive`), and what the
   * user is told of it. `waited`: the switch was held for the end of a turn.
   */
  async walkAlone(entry, sessionId, target, { waited = false } = {}) {
    const walk = await this.input.exclusive(sessionId, (job) => this.walkExclusive(entry, sessionId, target, { job, waited }), WALK_MAX_MS);
    if (walk.status === 'locked') return waited ? this.holdAfterTurn(entry, sessionId, target) : this.note(entry, 'cmp.note.mode.other', 'info');
    if (walk.status !== 'failed') return this.afterWalk(entry, sessionId, target, walk);
    // It did not end, or broke: where the session stands is not known.
    this.input.holdBack(sessionId);
    return this.afterWalk(entry, sessionId, target, { result: 'failed', mayBeLooser: true });
  }

  /**
   * What runs with the session to itself: the screen, the turn, the walk to the end also when the tab closes meanwhile (half a walk can stand
   * in a looser mode), and what it leaves for the messages that wait behind it. Resolves what `walkTo` resolves, or `{ result: 'unread' }`.
   */
  async walkExclusive(entry, sessionId, target, { job, waited }) {
    // Read with the session to itself: the question may have stood for a while, and a message sent just before may have started a turn.
    const from = await this.input.screenMode(sessionId);
    if (!from) {
      // A switch that waited was to be the safer mode of what comes next, which now cannot be said.
      if (waited) this.input.holdBack(sessionId);
      return { result: 'unread', mayBeLooser: waited };
    }
    // A walk that passes a looser mode while a turn runs would let that turn run tools the user did not allow.
    if (modeScreen.looserOnTheWay(from, target) && await this.turnRuns(sessionId)) return { result: 'busy', mode: from };
    await this.setPress(sessionId, this.clock());
    this.refresh(entry).catch(NOOP);
    const walk = await modeScreen.walkTo({
      from,
      target,
      read: () => this.input.screenMode(sessionId),
      press: async () => (job.cancelled ? 'failed' : this.input.pressMode(sessionId, () => !job.cancelled)),
      mayEnter: async () => !(await this.turnRuns(sessionId)),
    });
    if (job.cancelled) return walk;
    if (walk.result === 'done') this.input.letGo(sessionId);
    else if (walk.mayBeLooser) this.input.holdBack(sessionId);
    return walk;
  }

  /** The footer and the user are told how a walk ended. */
  async afterWalk(entry, sessionId, target, { result, mode, mayBeLooser, stray }) {
    if (result !== 'unread') await this.setPress(sessionId, this.clock(), mode);
    await this.refresh(entry);
    // A notification of Visual Studio Code, not a line of the tab: the tab may be hidden or closed by now.
    if (mayBeLooser) notify.warn(stray ? copy('cmp.note.mode.stray', { mode: copy(`mode.${stray}`) }) : copy('cmp.note.mode.held'));
    if (result === 'done') return undefined;
    if (result === 'busy') return this.holdAfterTurn(entry, sessionId, target);
    if (result === 'waiting') {
      if (!mayBeLooser) this.note(entry, 'cmp.note.waiting', 'wait');
      return this.offerTerminal(entry);
    }
    if (mayBeLooser) return undefined;
    return this.note(entry, result === 'unread' ? 'cmp.note.mode.unread' : WALK_NOTE[result] || 'cmp.note.mode');
  }

  /** True while nothing is sent into the session, because a walk may have left it looser than asked. */
  messagesHeld(sessionId) {
    return typeof this.input.isHeldBack === 'function' && this.input.isHeldBack(sessionId);
  }

  /** Keep the switch to `target` until the turn ends: the mode button says so, the next pick replaces it, and it goes with the tab. */
  holdAfterTurn(entry, sessionId, target) {
    if (this.disposed || entry.disposed) return;
    this.state(entry).afterTurn = { sessionId, target, background: false };
    this.showAfterTurn(entry);
  }

  dropAfterTurn(entry) {
    const composer = this.state(entry);
    if (!composer.afterTurn) return;
    composer.afterTurn = undefined;
    this.showAfterTurn(entry);
  }

  /** The footer with the switch that waits, at once: the next reading of the session carries it too. */
  showAfterTurn(entry) {
    const composer = this.state(entry);
    if (!composer.facts) return;
    composer.facts = { ...composer.facts, ...waitingFacts(composer.afterTurn) };
    this.postFacts(entry);
  }

  /** The tab in which a switch of the session waits, or undefined. O(tabs). */
  waitingSwitch(sessionId) {
    for (const entry of this.panels.entries.values()) {
      const waiting = this.state(entry).afterTurn;
      if (waiting && waiting.sessionId === sessionId) return entry;
    }
    return undefined;
  }

  /**
   * Make the switch of the session that waits, if its turn is over: called before a message is sent (which then waits for it), when the sessions
   * are listed and when the footer is read. One run at a time; resolves when it ended, undefined when nothing waits.
   */
  applyWaiting(sessionId) {
    let run = this.applying.get(sessionId);
    if (run) return run;
    const entry = this.waitingSwitch(sessionId);
    if (!entry || this.stepping.has(sessionId)) return undefined;
    run = this.applyAfterTurn(entry).catch(NOOP).finally(() => this.applying.delete(sessionId));
    this.applying.set(sessionId, run);
    return run;
  }

  /** The sessions were listed anew (panel.js `sync`): a switch that waits looks again. O(tabs). */
  onListing() {
    for (const entry of this.panels.entries.values()) {
      const waiting = this.state(entry).afterTurn;
      if (waiting) this.applyWaiting(waiting.sessionId);
    }
  }

  /** Make the switch that waits, once the listing says the turn is over; until then, and when that is never seen, nothing is pressed. */
  async applyAfterTurn(entry) {
    const composer = this.state(entry);
    const waiting = composer.afterTurn;
    if (!waiting || this.disposed || entry.disposed) return;
    const { sessionId, target } = waiting;
    if (sessionId !== entry.state.sessionId) {
      this.giveUp(entry, 'cmp.note.mode.dropped.ended');
      return;
    }
    let row;
    try {
      row = await this.input.agentRow(sessionId, { maxAgeMs: this.timedAge(AFTER_TURN_AGE_MS) });
    } catch {
      // A listing that failed says nothing.
      return;
    }
    if (composer.afterTurn !== waiting) return;
    if (!row) {
      this.giveUp(entry, 'cmp.note.mode.dropped.ended');
      return;
    }
    if (waiting.background !== runsBackgroundOnly(row)) {
      waiting.background = !waiting.background;
      this.showAfterTurn(entry);
    }
    if (!turnOver(row)) return;
    // A hidden tab reads nothing, so who holds the session is asked here, as Send asks.
    const holder = typeof this.input.holder === 'function' && await this.input.holder(sessionId);
    // A newer pick, or a click that took this one back, may have come during the question.
    if (composer.afterTurn !== waiting || this.stepping.has(sessionId)) return;
    if (holder && !composer.takeover) {
      this.giveUp(entry, 'cmp.note.mode.dropped.open');
      return;
    }
    this.stepping.add(sessionId);
    try {
      this.dropAfterTurn(entry);
      await this.walkAlone(entry, sessionId, target, { waited: true });
    } finally {
      this.stepping.delete(sessionId);
    }
  }

  /** Drop the switch that waits and say why: it was picked, so it does not vanish without a word, also when the tab is hidden. */
  giveUp(entry, key) {
    const { target } = this.state(entry).afterTurn;
    this.dropAfterTurn(entry);
    notify.warn(copy(key, { mode: copy(`mode.${target}`) }));
  }

  /**
   * The mode menu opened: the screen is read once, so that the button and the check follow a mode the user changed in the terminal, or the CLI
   * changed itself (a plan approval does). The menu is not kept waiting, and nothing is pressed.
   */
  async lookAtMode(entry) {
    const sessionId = entry.state.sessionId;
    const composer = this.state(entry);
    const { facts } = composer;
    if (!sessionId || !this.screenModes() || !facts || !facts.live || facts.readOnly || this.stepping.has(sessionId) || composer.looking) return;
    composer.looking = true;
    try {
      const mode = await this.input.screenMode(sessionId);
      if (!mode || this.disposed || entry.disposed || this.stepping.has(sessionId) || mode === composer.facts.mode) return;
      if (mode === BYPASS) await this.rememberBypass(sessionId);
      await this.setPress(sessionId, this.clock(), mode);
      await this.refresh(entry);
    } finally {
      composer.looking = false;
    }
  }

  /** The times Familiar answered a permission request, this window's and those kept from before. O(kept). */
  async ownAllows() {
    const kept = (this.memento && this.memento.get(OWN_ALLOWS_KEY)) || [];
    const fresh = this.answerTimes().filter((at) => !kept.includes(at));
    if (!fresh.length) return kept;
    const all = [...kept, ...fresh].slice(-MAX_OWN_ALLOWS);
    if (this.memento) await this.memento.update(OWN_ALLOWS_KEY, all);
    return all;
  }

  /**
   * One step of Shift+Tab where the screen cannot be read: only from a mode the transcript showed, only to the next mode. The press cannot be
   * confirmed (the transcript shows the mode with the next prompt), so it is remembered and the mode is unknown until a prompt written after it
   * shows the mode: no second press from another click, tab, reload or window.
   */
  async stepMode(entry, sessionId, facts, target) {
    if (this.pressed(sessionId) !== undefined) return this.note(entry, 'cmp.note.mode.pending');
    const step = session.modeStep({ modes: facts.modes, current: facts.mode, target });
    if (!step.ok) return this.note(entry, MODE_REFUSED_NOTE[step.reason]);
    this.stepping.add(sessionId);
    try {
      return await this.pressOnce(entry, sessionId, facts, step);
    } finally {
      this.stepping.delete(sessionId);
    }
  }

  async pressOnce(entry, sessionId, facts, { next, needsConfirm }) {
    if (needsConfirm && !(await this.confirmMode(next))) return undefined;
    // The facts are read again by every refresh while a question stands: what matters is that the session is still in the mode it was asked from.
    const now = this.state(entry).facts;
    if (this.disposed || entry.disposed || !now || !now.live || now.mode !== facts.mode) return this.note(entry, 'cmp.note.mode.unknown');
    await this.setPress(sessionId, this.clock());
    // The page shows "A mode change is in progress" and holds the picker from here, while the press is written.
    this.refresh(entry).catch(NOOP);
    const result = await this.input.pressMode(sessionId);
    if (result !== 'sent') {
      await this.setPress(sessionId, undefined);
      this.refresh(entry).catch(NOOP);
      if (result === 'waiting') {
        this.note(entry, 'cmp.note.waiting', 'wait');
        return this.offerTerminal(entry);
      }
      return this.note(entry, result === 'noLive' ? 'cmp.note.noLive' : 'cmp.note.mode');
    }
    this.note(entry, 'cmp.note.mode.sent', 'info');
    return this.refresh(entry);
  }

  /** `/name args` through the channel, with `failKey` as the note when it cannot be sent. */
  async runCommand(entry, line, failKey = 'cmp.note.command.failed') {
    const undo = isCompact(`/${line}`) ? this.expectCompaction(entry) : undefined;
    const send = this.sendCommand(entry, line, failKey);
    const status = await (undo ? this.typingCompact(entry, send) : send);
    if (undo && !TYPED.has(status)) undo();
    // A command behind a running turn leaves nothing to see until the turn ends: say so.
    if (status === 'queued') this.note(entry, 'cmp.note.command.queued', 'info', { command: `/${line}` });
    this.refresh(entry).catch(NOOP);
  }

  /** Type `/line` into the session and note why when it could not be. Resolves the send's status, `held` for a chat still starting, or undefined. */
  async sendCommand(entry, line, failKey) {
    const sessionId = entry.state.sessionId;
    if (this.draft(entry)) {
      this.holdCommand(entry, `/${line}`);
      return 'held';
    }
    if (!sessionId || !this.active) {
      this.note(entry, 'cmp.note.noLive');
      return undefined;
    }
    const command = `/${line}`;
    const result = await this.input.send(sessionId, command);
    const told = this.boxNote(entry, result);
    if ((result.status === 'refused' && !told) || result.status === 'failed') {
      const key = result.status === 'refused' ? REFUSED_NOTE[result.reason] || failKey : failKey;
      this.note(entry, key, key === 'cmp.note.waiting' ? 'wait' : 'error', { command });
    } else if (result.status === 'noLive') this.note(entry, 'cmp.note.noLive');
    return result.status;
  }

  /** A command chosen for a chat that is still starting: held with its messages and typed when the session is ready. */
  holdCommand(entry, command) {
    this.hostIds = (this.hostIds || 0) + 1;
    this.queue.hold(entry, { clientId: `h${this.clock().toString(36)}${this.hostIds.toString(36)}`, text: command, attachments: [] }, []);
    this.note(entry, 'cmp.note.command.starting', 'info', { command });
  }

  /**
   * Whether the project settings of `cwd` may be read: the workspace is trusted (decision 24) and the folder is one of its folders or inside one. A session of a folder that
   * is not open here is not covered by the trust, so its project files are not read.
   */
  folderTrusted(cwd) {
    if (typeof cwd !== 'string' || !cwd || !isTrusted()) return false;
    const inside = (root) => cwd === root || cwd.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
    return this.folders().some((f) => typeof f === 'string' && f !== '' && inside(f));
  }

  /** The capability snapshot in use, or undefined (the seed catalogue then answers). */
  snapshot() {
    return this.caps ? this.caps.snapshot() : undefined;
  }

  /** What the page needs to draw the picker and the toggles: from the snapshot, else the seed. The current model is not in it (the session says it). */
  capabilitiesMessage() {
    const snapshot = this.snapshot();
    const { current, ...picker } = capabilities.pickerOf(snapshot, null);
    return panelProtocol.message('composer.capabilities', { picker, toggles: capabilities.togglesOf(snapshot, null) });
  }

  /** The capabilities to one page, and (for the commands) the list the page filters. */
  postCapabilities(entry) {
    this.panels.post(entry, this.capabilitiesMessage());
    this.postCommands(entry);
  }

  /** The snapshot changed (a new model, a removed one, a new command): every open page learns it, and the menu is rebuilt. */
  pushCapabilities() {
    if (this.disposed) return;
    for (const entry of this.panels.entries.values()) {
      if (!entry.ready) continue;
      const composer = this.state(entry);
      composer.last = '';
      composer.lastMenu = '';
      this.postCapabilities(entry);
      this.refresh(entry).catch(NOOP);
    }
  }

  /** The names the `/` menu filters: the folder's own list (read by the registry) and the CLI's, with the CLI's description and argument hint when it gave one. */
  postCommands(entry) {
    const composer = this.state(entry);
    const snapshot = this.snapshot();
    const names = new Set([...(composer.registry || []), ...(snapshot ? snapshot.commands.map((c) => c.name) : [])]);
    if (!names.size) return;
    const info = snapshot ? snapshot.commands.filter((c) => c.description || c.hint).map((c) => ({ name: c.name, description: c.description, hint: c.hint })) : [];
    const signature = `${[...names].join(' ')}|${info.length}`;
    if (signature === composer.lastCommands) return;
    composer.lastCommands = signature;
    this.panels.post(entry, panelProtocol.message('composer.commands', { names: [...names], info }));
  }

  /** The values the CLI accepts after `/model `, from the snapshot or the seed: the page can name nothing else. */
  modelValues() {
    return capabilities.acceptedModelValues(this.snapshot());
  }

  /**
   * A click on a model of the picker: the page names a value of the current snapshot (or the seed catalogue without one); the host checks that it is one and types
   * the visible `/model <value>`. What the CLI answers (a model that fails, with its own error text) is shown in a notice when the transcript has it, and the model stays.
   */
  async setModel(entry, key) {
    if (typeof key !== 'string' || !this.modelValues().has(key)) return this.note(entry, 'cmp.note.model');
    this.state(entry).modelAsk = { at: this.clock(), value: key };
    return this.runCommand(entry, `model ${key}`, 'cmp.note.model');
  }

  /**
   * After a model was asked for: the CLI's answer is in the transcript (`Set model to ...`, or its own error such as "API error: 503 The model x is not available on any
   * account"). A refusal is shown in a notice with the CLI's own words and the model stays as it was; an answer that is a success, or none within a minute, ends the wait.
   */
  reportModelAnswer(entry, records) {
    const composer = this.state(entry);
    const ask = composer.modelAsk;
    if (!ask) return;
    if (this.clock() - ask.at > MODEL_ASK_MS) {
      composer.modelAsk = undefined;
      return;
    }
    const answer = records.map((r) => ({ r, text: probes.commandOutput(r) })).filter((x) => x.text !== undefined && Date.parse(x.r.timestamp) >= ask.at - MODEL_ASK_SLACK_MS).pop();
    if (!answer) return;
    composer.modelAsk = undefined;
    if (/^Set model to /.test(answer.text)) return;
    this.panels.post(entry, panelProtocol.message('composer.notice', { text: answer.text.replace(/\s+/g, ' ').trim().slice(0, protocol.MAX_NOTICE_CHARS), tone: 'error' }));
  }

  /**
   * The effort slider: a level the CLI reports for the current model, typed as `/effort <level>`. The choice is drawn as pending until the CLI
   * is seen to take it: by the record it writes, or, mid-turn where it writes none, by its line on the screen. A choice that could not be
   * typed goes, and the note says why. A newer choice takes over an older one.
   */
  async setEffort(entry, level) {
    const composer = this.state(entry);
    const facts = composer.facts || {};
    const allowed = facts.efforts || capabilities.effortsFor(this.snapshot(), facts.modelRaw);
    if (!allowed.includes(level)) return this.note(entry, 'cmp.note.model');
    const sessionId = entry.state.sessionId;
    const ask = { level, state: 'applying', at: this.clock() };
    composer.effortAsk = ask;
    this.postEffortAsk(entry);
    const canLook = sessionId && typeof this.input.effortShown === 'function';
    // Mid-turn the line is on screen for a few seconds: the look starts before the command is typed.
    let shown = canLook && facts.working ? this.input.effortShown(sessionId, level) : undefined;
    const status = await this.sendCommand(entry, `effort ${level}`, 'cmp.note.model');
    if (status === 'queued' && canLook && !shown) shown = this.input.effortShown(sessionId, level);
    const onScreen = status === 'queued' && Boolean(await shown);
    if (composer.effortAsk !== ask) return undefined;
    if (status === 'sent' || onScreen) {
      await this.rememberEffort(sessionId, level);
      if (composer.effortAsk === ask) composer.effortAsk = undefined;
      if (onScreen) this.note(entry, 'cmp.note.effort.busy', 'info', { level: copy(`cmp.effort.${level}`) });
    } else if (status === 'queued' || status === 'held') {
      ask.state = 'queued';
      this.postEffortAsk(entry);
      if (status === 'queued') this.note(entry, 'cmp.note.command.queued', 'info', { command: `/effort ${level}` });
    } else composer.effortAsk = undefined;
    return this.refresh(entry).catch(NOOP);
  }

  /** The Ultracode toggle: the CLI's own `/effort ultracode on|off`, typed visibly, only where the CLI lists it. */
  async setUltracode(entry, on) {
    if (!capabilities.togglesOf(this.snapshot(), (this.state(entry).facts || {}).modelRaw).ultracode) return this.note(entry, 'cmp.note.model');
    return this.runCommand(entry, `effort ultracode ${on ? 'on' : 'off'}`, 'cmp.note.model');
  }

  /**
   * The footer clock's lifetime choice: the CLI's `promptCacheTtl` setting, written to the user's settings file by the hardened writer; the CLI reloads
   * the file while it runs and the next request uses it (spike 2026-12-22). Only offered when the CLI has the setting and no environment variable pins it.
   */
  async setCacheTtl(entry, ttl) {
    const facts = this.state(entry).facts || {};
    if (!facts.ttlSupported || facts.ttlLocked) return;
    const result = await claudeSettings.write({ configDir: this.configDir, key: 'promptCacheTtl', value: ttl });
    const failure = result.ok ? '' : SETTINGS_NOTE[result.reason] || 'cmp.note.settings.write';
    if (failure) this.note(entry, failure);
    this.panels.post(entry, panelProtocol.message('composer.cacheTtlResult', { ttl, ok: result.ok, text: failure ? copy(failure) : '' }));
    this.refresh(entry).catch(NOOP);
  }

  /**
   * The auto-compact window the user picked or typed in the context popover (`size` as the page sent it), saved only on that click or Enter: read again
   * here, then written for the session's model by compact-window.js `save` (the user settings, as `/autocompact` saves it). With `apply`, `/autocompact
   * <size>` also goes to the live session (queued behind a running turn), which applies it there now: the CLI reads `modelSettings` when a session
   * starts (settings.md, "When edits take effect", read 2026-12-24). The page is answered with `composer.compactWindowResult`, then the footer is read again.
   */
  async setCompactWindow(entry, { size, apply }) {
    const facts = this.state(entry).facts || {};
    const window = facts.compactWindow;
    const parsed = compactWindow.parseSize(size);
    let failure = '';
    if (!parsed.ok) failure = `cmp.win.bad.${parsed.reason}`;
    else if (!window || !window.writable || !window.model) failure = 'cmp.win.note.model';
    else {
      const result = await compactWindow.save({ configDir: this.configDir, model: window.model, value: parsed.value });
      if (!result.ok) failure = result.reason === 'model' ? 'cmp.win.note.model' : SETTINGS_NOTE[result.reason] || 'cmp.note.settings.write';
    }
    if (failure) this.note(entry, failure);
    this.panels.post(entry, panelProtocol.message('composer.compactWindowResult', { size: String(size).slice(0, 40), ok: !failure, text: failure ? copy(failure) : '' }));
    if (!failure && apply === true && facts.live && !facts.readOnly) {
      const line = `autocompact ${compactWindow.commandArg(parsed.value)}`;
      if (facts.working) await this.queueVisible(entry, `/${line}`);
      else await this.runCommand(entry, line);
    }
    this.refresh(entry).catch(NOOP);
  }

  /**
   * Turn On or Turn Off of the context popover: `autoCompactEnabled` written to the user settings by the hardened writer (backup, atomic, other keys
   * kept, a file that is not plain JSON or a link out of the config folder refused), as the CLI's `/config` toggle does, only on that click and only
   * when the user file decides (the session's facts say `canToggle`) and the state differs. The CLI reloads its settings files while it runs
   * (settings.md, "When edits take effect", read 2026-12-25). The page is answered with `composer.autoCompactResult`, then the footer is read again.
   */
  async setAutoCompact(entry, on) {
    const auto = (this.state(entry).facts || {}).autoCompact;
    // A click that the state overtook (already so, or a file above now decides) writes nothing; the page is still answered so it stops waiting.
    if (!auto || !auto.canToggle || auto.on === on) {
      this.panels.post(entry, panelProtocol.message('composer.autoCompactResult', { on, ok: Boolean(auto) && auto.on === on, text: '' }));
      return;
    }
    const result = await claudeSettings.write({ configDir: this.configDir, key: compactSwitch.SETTING, value: on });
    const failure = result.ok ? '' : SETTINGS_NOTE[result.reason] || 'cmp.note.settings.write';
    if (failure) this.note(entry, failure);
    this.panels.post(entry, panelProtocol.message('composer.autoCompactResult', { on, ok: result.ok, text: failure ? copy(failure) : '' }));
    this.refresh(entry).catch(NOOP);
  }

  /** The flagged-message switch: the CLI's `switchModelsOnFlag` setting, flipped in the user's settings file; the CLI reloads the file while it runs. */
  async toggleFallback(entry) {
    const flags = this.state(entry).flags || {};
    // Unset means on: the CLI's /config shows "Switch automatically" for a file without the key (spike 2026-12-22, logs-config.txt).
    const on = flags.switchModelsOnFlag !== false;
    const result = await claudeSettings.write({ configDir: this.configDir, key: 'switchModelsOnFlag', value: !on });
    if (!result.ok) this.note(entry, SETTINGS_NOTE[result.reason] || 'cmp.note.settings.write');
    // The menu closes on the click, so the new state is said.
    else this.note(entry, on ? 'cmp.note.fallback.off' : 'cmp.note.fallback.on', 'info');
    this.refresh(entry).catch(NOOP);
  }

  /** Clear: a new session, so the user is asked first, in a notification; the tab follows the new transcript. */
  async clearSession(entry) {
    if (!(await notify.confirm(copy('menu.clear.ask'), copy('menu.clear.detail'), copy('menu.clear.button'), { life: this.life }))) return;
    await this.runCommand(entry, 'clear');
  }

  /** Export: the whole session as text or as a Markdown file, by the user's choice. */
  async exportSession(entry) {
    const copyText = copy('menu.export.copy');
    const saveFile = copy('menu.export.save');
    const choice = await vscode.window.showQuickPick([copyText, saveFile], { placeHolder: copy('menu.export') });
    if (!choice || entry.disposed) return;
    const file = await locateTranscript(entry.state.sessionId, { configDir: this.configDir }).catch(() => undefined);
    const exported = file ? await sessionExport.renderFile(file, { title: entry.state.title || '' }).catch(() => undefined) : undefined;
    if (!exported) return this.note(entry, 'cmp.note.export');
    if (choice === copyText) {
      await vscode.env.clipboard.writeText(exported.text);
      return this.note(entry, 'menu.export.copied', 'info');
    }
    const cwd = folderOf(entry) || this.folders()[0];
    const name = `${(entry.state.title || 'session').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)}.md`;
    const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(cwd ? path.join(cwd, name) : name), filters: { Markdown: ['md'] } });
    if (!target || entry.disposed) return undefined;
    const saved = path.posix.basename(target.path);
    // The dialog can answer with a place that is no local file, so the editor writes it.
    try {
      await vscode.workspace.fs.writeFile(target, Buffer.from(exported.markdown));
    } catch {
      return this.note(entry, 'ce.write.write', 'error', { file: saved });
    }
    return this.note(entry, 'menu.export.saved', 'info', { file: saved });
  }

  /** Compact: the CLI's command, only when the footer's own rule allows it (not while working, not for an ended session). */
  async compact(entry) {
    const composer = this.state(entry);
    // Pressed before the first reading has answered (a slow machine; the page shows its optimistic footer by then): not yet known is not
    // "no live session", so read first. O(records).
    if (!composer.facts) await this.readAndPost(entry);
    const facts = composer.facts;
    if (!facts || logic.compactBlocked(facts)) {
      // Never silent: the header menu and the error row offer it for any session.
      this.note(entry, 'cmp.note.noLive');
      return;
    }
    // While a turn runs the command waits in the queue as a visible item and runs when the turn ends (owner rule: never blocked, never silent).
    if (facts.working) {
      await this.queueVisible(entry, '/compact');
      return;
    }
    await this.runCommand(entry, 'compact');
  }

  async terminal(entry) {
    const sessionId = entry.state.sessionId;
    if (!sessionId || !this.active) return;
    const result = await this.input.reveal(sessionId);
    if (result !== 'shown') this.note(entry, 'cmp.note.noLive');
  }

  /** The Close screen button: the host checks what is on the screen before it sends Esc. */
  async closeScreen(entry) {
    const sessionId = entry.state.sessionId;
    if (!sessionId || !this.active || typeof this.input.closeScreen !== 'function') return;
    const result = await this.input.closeScreen(sessionId);
    const [key, tone, action] = CLOSE_NOTE[result] || CLOSE_NOTE.unverified;
    if (!entry.disposed) this.note(entry, key, tone, undefined, action);
    this.refresh(entry).catch(NOOP);
  }

  /** The note after the add-folder button sent its command (FC-ADD-02): queued behind a turn, or added. */
  noteAddDir(entry, folder, result) {
    if (result.status === 'queued') this.note(entry, 'addDir.queued', 'info');
    else if (result.status === 'sent') this.note(entry, 'addDir.done', 'info', { path: folder });
    else this.report(entry, undefined, result);
  }

  // ---------- the menu ----------

  async command(entry, msg) {
    const row = menu.find(msg.id);
    if (!row) return;
    const { action } = row;
    if (action.command) {
      if (row.id === 'compact') await this.compact(entry);
      else if (!this.commands || !await this.commands.run(entry, action.command)) await this.runCommand(entry, action.command);
    } else if (action.host) await this.hostAction(entry, action.host);
    else if (action.event && row.unknownCommand && !this.switchKnown(entry, row.id)) await this.runCommand(entry, row.unknownCommand);
    else if (action.event) this.eventAction(entry, row, action.event, msg.text);
  }

  /** Whether the state of switch `id` was read (true or false); an unknown state runs the row's own slash command, which shows the real one. */
  switchKnown(entry, id) {
    const switches = (this.state(entry).facts || {}).switches;
    return Boolean(switches) && typeof switches[id] === 'boolean';
  }

  eventAction(entry, row, name, text) {
    const sessionId = entry.state.sessionId;
    if (!this.handled.has(name)) {
      this.note(entry, 'cmp.note.soon', 'info');
      return;
    }
    this.panels.fire(panelProtocol.event(protocol.EVENTS.menuAction, { sessionId, row: row.id, event: name, text: text || '' }));
  }

  async hostAction(entry, name) {
    if (name === 'terminal') await this.terminal(entry);
    else if (name === 'settings') await vscode.commands.executeCommand('workbench.action.openSettings', 'familiar');
    else if (name === 'ultracode') await this.setUltracode(entry, (this.state(entry).facts || {}).ultracode !== true);
    else if (name === 'fallback') await this.toggleFallback(entry);
    else if (name === 'export') await this.exportSession(entry);
    else if (name === 'clear') await this.clearSession(entry);
    else if (name === 'help') await vscode.env.openExternal(vscode.Uri.parse(HELP_URL));
    // The Report Issue dialog in this chat; with reporting off, the plain issue page.
    else if (name === 'report' && !this.panels.openReport(entry)) await vscode.env.openExternal(vscode.Uri.parse(REPORT_URL));
  }

  // ---------- attachments ----------

  /** Remember which session each sent file belongs to (by its name in the storage folder), so the sweep keeps the files of a session that still exists. */
  async recordOwners(sessionId, items) {
    const own = items.filter((i) => i.own).map((i) => {
      const folder = path.basename(path.dirname(i.path));
      return DROP_DIR.test(folder) ? folder : path.basename(i.path);
    });
    if (!this.memento || !own.length) return;
    await this.memento.update(OWNERS_KEY, { ...(this.memento.get(OWNERS_KEY) || {}), ...Object.fromEntries(own.map((n) => [n, sessionId])) });
  }

  /**
   * Delete the old files no transcript can show (see `sweepAttachments`): a file stays while the session that sent it has a transcript, or
   * any transcript names it (a fork, or a message whose owner was never recorded; its owner is recorded then). Nothing is deleted when the
   * transcripts cannot be listed or read. Forgets the owners of what was deleted.
   */
  async sweep(now = Date.now()) {
    await this.queue.sweep();
    const owners = (this.memento && this.memento.get(OWNERS_KEY)) || {};
    const sessions = await refs.sessionFiles(this.configDir);
    if (!sessions) return;
    const owned = (name) => sessions.has(owners[name]);
    const unowned = (await refs.expired(this.storageDir, { now, keepDays: ATTACHMENT_KEEP_DAYS })).filter((name) => !owned(name));
    const named = await refs.referencedBy(sessions, unowned);
    await sweepAttachments(this.storageDir, { now, inUse: (name) => owned(name) || named.has(name) });
    if (!this.memento) return;
    const left = new Set(await fs.promises.readdir(this.storageDir).catch(() => []));
    const kept = Object.fromEntries(Object.entries({ ...owners, ...Object.fromEntries(named) }).filter(([name]) => left.has(name)));
    await this.memento.update(OWNERS_KEY, kept);
  }

  /** Delete the files the host wrote: a dropped file lives alone in its own `drop-<hex>` folder, which goes with it. */
  removeFiles(items) {
    for (const item of items) {
      if (!item.own) continue;
      const folder = path.dirname(item.path);
      if (DROP_DIR.test(path.basename(folder)) && path.dirname(folder) === this.storageDir) fs.promises.rm(folder, { recursive: true, force: true }).catch(NOOP);
      else fs.promises.unlink(item.path).catch(NOOP);
    }
  }

  // ---------- editor context chips ----------

  /** The context chips for `entry`: the open file and the selection, by name and line count only (FC-CMP-05). */
  postContext(entry) {
    if (entry.disposed) return;
    this.panels.post(entry, panelProtocol.message('composer.context', { context: editorContext.describe(this.editor.current(), this.editor.allowed()) }));
  }

  pushContext() {
    if (this.disposed) return;
    for (const entry of this.panels.entries.values()) if (entry.ready) this.postContext(entry);
  }

  /** The picture of image chip `id` for the page to shrink to a thumbnail; a picture that cannot be read keeps the icon. */
  async sendThumb(entry, id, file) {
    const picture = await readPicture(file);
    if (picture && !entry.disposed) this.panels.post(entry, panelProtocol.message('composer.thumb', { id, ...picture }));
  }

  /**
   * The pictures of a waiting bubble: the image files of the message, paired with the `[Image #N]` tokens of its text in order of first appearance
   * (the order the box sends them in). A file that is gone or is not a picture is skipped. One file at a time. O(files + text).
   */
  async sendPendingPictures(entry, clientId, text, files = []) {
    const numbers = [...new Set(logic.tokenNumbers(text))];
    const images = files.filter((f) => f.kind === 'image');
    for (let i = 0; i < Math.min(numbers.length, images.length); i += 1) {
      const picture = await readPicture(images[i].path).catch(() => undefined);
      if (entry.disposed) return;
      if (picture && numbers[i] <= MAX_TOKEN) this.panels.post(entry, panelProtocol.message('input.picture', { clientId, n: numbers[i], ...picture }));
    }
  }

  /**
   * A click on the thumbnail of an attached picture: open it in the separate image viewer. `ids` are the message's pictures in token order; only
   * ids of this panel's attached pictures count, the file is read here (any size) and checked by its first bytes, and the page never names a path.
   */
  viewImage(entry, msg) {
    if (!this.images) return;
    const items = this.state(entry).attachments.items;
    const listed = [...new Set([...msg.ids, msg.id])].filter((id) => items.has(id) && items.get(id).kind === 'image');
    const n = listed.indexOf(msg.id) + 1;
    if (!n) return;
    const load = async (k) => {
      const file = items.get(listed[k - 1]) && items.get(listed[k - 1]).path;
      const stat = file ? await fs.promises.stat(file).catch(() => undefined) : undefined;
      if (!stat || !stat.isFile()) return undefined;
      const bytes = await fs.promises.readFile(file);
      const mime = Object.keys(MIME_EXTENSION).find((m) => MIME_EXTENSION[m] === attachments.imageExtension(bytes));
      return mime ? { mime, data: bytes.toString('base64') } : undefined;
    };
    this.images.open({ n, count: listed.length, load, owner: entry.state.sessionId, back: () => {
      if (entry.panel) entry.panel.reveal(undefined, false);
      this.panels.post(entry, panelProtocol.message('composer.focus'));
    } });
  }

  /** `+`: the file picker. Each pick must be a regular file within the size limit; the host keeps the path, the page gets an id and a name. */
  async attach(entry) {
    const composer = this.state(entry);
    const cwd = folderOf(entry);
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: true, canSelectFolders: false, canSelectMany: true, title: copy('cmp.add'), openLabel: copy('cmp.add.file'),
      defaultUri: cwd ? vscode.Uri.file(cwd) : undefined,
    });
    for (const uri of picked || []) {
      if (entry.disposed || !uri || uri.scheme !== 'file') continue;
      const stat = await fs.promises.stat(uri.fsPath).catch(() => undefined);
      if (!stat || !stat.isFile()) this.note(entry, 'cmp.note.attach.bad');
      else this.added(entry, composer.attachments.add(uri.fsPath));
    }
  }

  added(entry, added, ref) {
    if (added.error) this.note(entry, 'cmp.note.attach.bad');
    else {
      this.panels.post(entry, panelProtocol.message('composer.attached', ref ? { ...added, ref } : added));
      if (added.kind === 'image') this.sendThumb(entry, added.id, this.state(entry).attachments.items.get(added.id).path).catch(NOOP);
    }
  }

  /** Files dropped from the editor or the explorer: `file:` URIs, each checked like a picked file. Nothing else is read. */
  async dropUris(entry, uris) {
    for (const text of uris) {
      let uri;
      try {
        uri = vscode.Uri.parse(text, true);
      } catch {
        this.note(entry, 'cmp.note.attach.bad');
        continue;
      }
      const stat = uri.scheme === 'file' ? await fs.promises.stat(uri.fsPath).catch(() => undefined) : undefined;
      if (entry.disposed) return;
      if (!stat || !stat.isFile()) this.note(entry, 'cmp.note.attach.bad');
      else this.added(entry, this.state(entry).attachments.add(uri.fsPath));
    }
  }

  /** A file dropped from outside the editor, whose path the page cannot know: its bytes are saved under its own name, in a folder of its own, mode 0600. */
  async dropFile(entry, msg) {
    const name = attachments.nameOf(msg.name).replace(/[\\/:*?"<>|]/g, '_');
    const folder = path.join(this.storageDir, `drop-${crypto.randomBytes(8).toString('hex')}`);
    const file = path.join(folder, name);
    try {
      await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
      await fs.promises.writeFile(file, Buffer.from(msg.data, 'base64'), { mode: IMAGE_FILE_MODE, flag: 'wx' });
      const added = this.state(entry).attachments.add(file, { name, own: true });
      if (added.error) this.removeFiles([{ own: true, path: file }]);
      this.added(entry, added, msg.ref);
    } catch {
      this.removeFiles([{ own: true, path: file }]);
      this.note(entry, 'cmp.note.attach.bad');
    }
  }

  /**
   * A pasted image: decoded; its first bytes must say it is the image type it claims (the file is written under that extension); it is written to the
   * extension's storage with mode 0600. There is no limit on the number or the size of images; a file that is not added is deleted.
   */
  async pasteImage(entry, msg) {
    const composer = this.state(entry);
    const bytes = Buffer.from(msg.data, 'base64');
    const extension = attachments.imageExtension(bytes);
    if (!bytes.length || extension !== MIME_EXTENSION[msg.mime]) {
      this.note(entry, 'cmp.note.attach.bad');
      return;
    }
    const file = path.join(this.storageDir, `paste-${crypto.randomBytes(8).toString('hex')}.${extension}`);
    try {
      await fs.promises.mkdir(this.storageDir, { recursive: true, mode: 0o700 });
      await fs.promises.writeFile(file, bytes, { mode: IMAGE_FILE_MODE, flag: 'wx' });
      composer.images += 1;
      const added = composer.attachments.add(file, { kind: 'image', name: copy('cmp.image', { n: composer.images }), own: true });
      if (added.error) this.removeFiles([{ own: true, path: file }]);
      this.added(entry, added, msg.ref);
    } catch {
      this.removeFiles([{ own: true, path: file }]);
      this.note(entry, 'cmp.note.attach.bad');
    }
  }

  /**
   * A sent message taken up again (recall, or a pasted copy): tell the page its chips, then attach each file as a pick would, under the page's
   * `ref`. A file that is gone is named as such and never attached. A picture only the record holds is written out again.
   */
  async reuse(entry, { ref, i, text }) {
    const session = entry.tx && entry.tx.session;
    // A pasted copy of a message Familiar made brings its files back; any other pasted words are read with only Familiar's own files.
    const copied = i === undefined ? await messageCopy.recall(this.storageDir, text || '') : undefined;
    const parsed = copied || (i === undefined ? reuse.parse(text || '', { ownOnly: true }) : session && await reuse.ofEntry(session, i).catch(() => undefined));
    await this.takeUp(entry, ref, parsed, { i, confined: i === undefined && !copied, withText: i === undefined });
  }

  /** The prompt at entry `i` goes back into the box, after a rewind: its words and files. */
  async restore(entry, i) {
    const session = entry.tx && entry.tx.session;
    const raw = session && await session.textOf(i);
    if (raw === undefined) return;
    const blocks = Math.max(0, await session.imageCountOf(i) - splitImageMentions(raw).names.length);
    await this.takeUp(entry, `host${crypto.randomBytes(4).toString('hex')}`, reuse.parse(raw, { blocks }), { i, withText: true });
  }

  /** Name the chips of `parsed` to the page under `ref` (with its words when `withText`), then attach each file that is there. */
  async takeUp(entry, ref, parsed, { i, confined = false, withText }) {
    const home = os.homedir();
    const cwd = folderOf(entry);
    const files = parsed ? await reuse.locateAll(parsed.files, { place: { cwd, home }, trusted: [cwd, home], confined, own: this.storageDir }) : [];
    for (const file of files) if (file.block) Object.assign(file, await messageCopy.saveBlock(entry.tx.session, i, file.block, this.storageDir, IMAGE_FILE_MODE));
    if (entry.disposed) return;
    const chips = files.map((file, k) => ({ ref: `${ref}-${k}`, ...reuse.chipOf(file) }));
    this.panels.post(entry, panelProtocol.message('composer.reused', { ref, ...(withText ? { text: parsed ? parsed.text : '' } : {}), chips }));
    for (const [k, file] of files.entries()) {
      if (!file.gone) this.added(entry, this.state(entry).attachments.add(file.path, { kind: file.kind, name: file.name, own: Boolean(file.block) }), chips[k].ref);
    }
  }

  unattach(entry, id) {
    this.removeFiles([this.state(entry).attachments.remove(id)].filter(Boolean));
  }

  // ---------- @ mentions ----------

  /**
   * The folders `@` searches: the session's own and the ones added to it (never the rest of the window's workspace). `trusted` are the user's own
   * of them and the home, the only places a link may lead to on a share: a folder that settings name is not one.
   */
  async mentionRoots(entry) {
    const cwd = folderOf(entry);
    if (!cwd) return { roots: [], trusted: [] };
    const added = await this.addedDirs(entry);
    const outside = added.filter(({ path: dir }) => ids.isAbsolutePath(dir) && !ids.isInside(dir, cwd));
    return {
      roots: [cwd, ...outside.map((row) => row.path)],
      trusted: [cwd, ...outside.filter((row) => row.source === 'session').map((row) => row.path), os.homedir()],
    };
  }

  /**
   * The folders added to the session beside the one it started in (added-dirs.js `listDirs`, the Manage Directory list): a project's settings
   * count only in a trusted workspace folder. Read incrementally from the session file; an error is an empty list. O(new bytes + folders).
   */
  async addedDirs(entry) {
    const composer = this.state(entry);
    composer.dirLog = composer.dirLog || new addedDirs.DirLog();
    const file = typeof this.panels.transcriptOf === 'function' ? await this.panels.transcriptOf(entry).catch(NOOP) : undefined;
    const { cwd: started, jobId } = entry.state;
    return addedDirs.listDirs({ log: composer.dirLog, file, cwd: started, jobId, configDir: this.configDir, projectSettings: this.folderTrusted(started) }).catch(() => []);
  }

  /** The reading of `root` (composer-mentions.js `readFolder`), kept INDEX_TTL_MS; an older one is stopped and read again. */
  folderIndex(root, trusted) {
    const hit = this.indexes.get(root);
    if (hit && this.clock() - hit.at < INDEX_TTL_MS) return hit.read;
    if (hit) hit.read.stopped = true;
    const read = mentions.readFolder(root, { trusted, ...(this.readdir ? { readdir: this.readdir } : {}) });
    this.indexes.set(root, { at: this.clock(), read });
    return read;
  }

  /** What the readings of `roots` hold now, as search entries: the added folders are written absolute and shown from their own name. O(entries). */
  mentionEntries(roots, reads) {
    const out = [];
    roots.forEach((root, i) => {
      for (const { rel, dir } of reads[i].entries) {
        out.push(i === 0 ? { path: rel, shown: rel, dir } : { path: path.join(root, rel), shown: `${path.basename(root)}/${rel}`, dir });
      }
    });
    return out;
  }

  /**
   * Answer the page's `@`: at once when the folders are read, else after MENTION_WAIT_MS with what is known (`pending`), and again when they are,
   * unless a newer question came meanwhile.
   */
  async mention(entry, msg) {
    const composer = this.state(entry);
    composer.mentionSeq = msg.seq;
    const { roots, trusted } = await this.mentionRoots(entry);
    const reads = roots.map((root) => this.folderIndex(root, trusted));
    const unfinished = () => reads.some((read) => !read.finished);
    const done = Promise.all(reads.map((read) => read.done));
    if (unfinished()) {
      let timer;
      await Promise.race([done, new Promise((resolve) => { timer = nodeTimers.setTimeout(resolve, MENTION_WAIT_MS); })]);
      nodeTimers.clearTimeout(timer);
    }
    const answer = () => {
      if (entry.disposed || composer.mentionSeq !== msg.seq) return;
      const recent = this.editor.recentFiles().map((file) => mentions.mentionPath(roots[0], file));
      const items = mentions.search(this.mentionEntries(roots, reads), msg.query, { recent });
      this.panels.post(entry, panelProtocol.message('composer.mentions', { seq: msg.seq, items, pending: unfinished() }));
    };
    answer();
    if (unfinished()) done.then(answer).catch(NOOP);
  }

  // ---------- teardown ----------

  dispose() {
    this.disposed = true;
    this.stopCaps();
    this.editor.dispose();
    this.stopTracking();
    this.queue.dispose();
    for (const { read } of this.indexes.values()) read.stopped = true;
    for (const entry of this.panels.entries.values()) {
      this.stopTimer(entry);
      clearTimeout(this.state(entry).growTimer);
    }
  }
}

/** How long a pasted or dropped file stays on disk after it was written: the message that names it can be read again for as long as its session exists. */
const ATTACHMENT_KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `{ mime, data }` (base64) of the picture at `file`, or undefined for a file too big for one message (about 192 MiB) or not a picture. Rejects when
 * it cannot be read.
 */
async function readPicture(file) {
  const stat = await fs.promises.stat(file);
  if (!stat.isFile() || stat.size > THUMB_WIRE_BYTES) return undefined;
  const bytes = await fs.promises.readFile(file);
  const extension = attachments.imageExtension(bytes);
  const mime = Object.keys(MIME_EXTENSION).find((m) => MIME_EXTENSION[m] === extension);
  return mime ? { mime, data: bytes.toString('base64') } : undefined;
}

/**
 * Delete the files the host wrote (`paste-<hex>.<ext>`, `drop-<hex>/`) that are older than `keepDays` and not in use: `inUse(name)` says whether
 * a transcript can still show a name. Nothing else in the folder is touched; a file that cannot be read or removed is left. Best effort. O(files).
 */
async function sweepAttachments(dir, { now = Date.now(), keepDays = ATTACHMENT_KEEP_DAYS, inUse = () => false } = {}) {
  if (!dir) return;
  const old = await refs.expired(dir, { now, keepDays });
  await Promise.all(old.filter((n) => !inUse(n)).map((n) => fs.promises.rm(path.join(dir, n), { recursive: true, force: true }).catch(NOOP)));
}

module.exports = { PanelComposer, ComposerState, REFUSED_NOTE, sweepAttachments, ATTACHMENT_KEEP_DAYS };
