'use strict';
// The reply being written, in the panel: while a session works and its panel is on screen, one reader of the session's screen
// (core/attach-screen.js) sends the text of the reply block that is not in the transcript yet. It only reads. The reader starts and stops
// with that condition; at most MAX_READERS run at once, each has a hard lifetime, and every timer and process ends with the panel. The
// reader has the size of the session's terminal, so no other terminal changes. The transcript stays the authority: a record replaces the
// preview in the same message that carries it (panel-transcript.js). Where the screen cannot be read with confidence the panel shows what
// it showed without this. The same screen gives the token counter of the working line (`entry.screenCount`) and the plugin panel the CLI
// draws above its input box (`entry.pluginPanel`, plugin-panel.js). The panel outlives its reader: it stands until a later read shows the session without
// one, or the session, its process or the login changes. It is kept in memory only.
const os = require('os');
const { Terminal } = require('@xterm/headless');
const host = require('../core/host');
const ids = require('../core/ids');
const attachGroup = require('../core/attach-group');
const { isTested } = require('../core/cliversion');
const panelProtocol = require('../core/panel-protocol');
const { AttachScreen } = require('../core/attach-screen');
const { streamLaunch } = require('../core/stream-launch');
const { sessionSize, sizeWatch } = require('../core/session-size');
const { RecordedReplies, Reliability, KEPT } = require('../core/reply-match');

/** Each reader is one more `claude attach` process (about 89 MB resident). */
const MAX_READERS = 2;
/** A screen that stops showing the reply (a redraw, a tool row arriving) keeps the last text this long before it is cleared. */
const HOLD_MS = 1500;
/** A reader is replaced after this long. */
const LIFE_MS = 600000;
/** How often the session's terminal size is read again (each read starts `stty`): a reader drawn for another size is replaced. */
const SIZE_MS = 5000;
/** A reply that starts, is rewritten or cannot be read may be drawn for another size: the size is read this long after it, once for all of them. */
const REDRAW_MS = 1000;
/** After another Familiar attach of the job ended with this one, the size is read again only once those detaches have reached the session. */
const DETACH_MS = 1000;
/** A tab that is opened or shown again reads its session's screen once, at most this often for one session. */
const LOOK_EVERY_MS = 60000;
/** Where the user's choice to fold the plugin panel is kept, for every chat. */
const FOLDED_KEY = 'panel.pluginPanelFolded';
/** A reader that ended on its own starts again after RETRY_MS, at most MAX_FAILURES times while the session keeps working. */
const RETRY_MS = 5000;
const MAX_FAILURES = 3;

class PanelStream {
  /**
   * `post(entry, message)`, `entries` (the open panels), `claudePath()`, `cliVersion()`, `enabled()`, `pidOf(entry)` (the process of the
   * entry's job), `counted(entry)` (the screen's token counter changed), `memento` (keeps the fold of the band), `loginStamp()` (equal while the
   * login is the same), `look(sessionId)` (one read of a session's plugin panel), `show(sessionId)` (shows the one the CLI hides,
   * input-channel.js `showPanel`), `press(sessionId, { label, n, sign })` (presses a button in it, `pressPanel`), `refused(entry, result, other)` (says why
   * that did not work, `other` being the copy key of any other reason), `waits(entry)` (its session waits for an answer).
   * Test seams: `launchOf`, `sizeOf`, `Screen`, the times.
   */
  constructor({ post, entries, claudePath, cliVersion, enabled, pidOf, counted = () => {}, memento, loginStamp = async () => '', look, show, press, refused = () => {}, waits = () => false, launchOf = defaultLaunch, sizeOf = sessionSize, Screen = AttachScreen, holdMs = HOLD_MS, lifeMs = LIFE_MS, retryMs = RETRY_MS, sizeMs = SIZE_MS, redrawMs = REDRAW_MS, detachMs = DETACH_MS }) {
    this.post = post;
    this.entries = entries;
    this.claudePath = claudePath;
    this.cliVersion = cliVersion;
    this.enabled = enabled;
    this.pidOf = pidOf;
    this.counted = counted;
    this.memento = memento;
    this.loginStamp = loginStamp;
    this.look = look;
    this.showInCli = show;
    this.pressInCli = press;
    this.refused = refused;
    this.waits = waits;
    this.lookedAt = new Map();
    this.launchOf = launchOf;
    this.sizeOf = sizeOf;
    this.Screen = Screen;
    this.holdMs = holdMs;
    this.lifeMs = lifeMs;
    this.retryMs = retryMs;
    this.sizeMs = sizeMs;
    this.redrawMs = redrawMs;
    this.detachMs = detachMs;
    this.reliability = new Reliability();
    this.readers = 0;
    this.disposed = false;
  }

  /** The conditions of a reader for this panel. */
  wanted(entry) {
    const { tx } = entry;
    return Boolean(!this.disposed && this.enabled() && !entry.disposed && entry.ready && entry.panel.visible && entry.working && tx && tx.inited
      && ids.isJobId(entry.state.jobId) && !this.reliability.unreliable);
  }

  /** Start or stop the reader of `entry` to match its conditions. Called on every change of them. */
  sync(entry) {
    if (entry.pluginPanel && this.outdated(entry)) this.clearPanel(entry);
    if (!this.wanted(entry)) {
      entry.streamFailures = 0;
      if (entry.stream) {
        this.stop(entry);
        if (!entry.working) this.lookOnce(entry);
      }
      return;
    }
    if (entry.stream && entry.stream.jobId !== entry.state.jobId) this.stop(entry);
    if (entry.streamResume || entry.stream || this.readers >= MAX_READERS || (entry.streamFailures || 0) >= MAX_FAILURES) return;
    if (entry.streamEndedAt !== undefined && Date.now() - entry.streamEndedAt < this.retryMs) return;
    this.start(entry);
  }

  /** `sync` of every panel: a reader's place became free, or the setting changed. */
  syncAll() {
    for (const entry of this.entries.values()) this.sync(entry);
  }

  async start(entry) {
    const stream = { jobId: entry.state.jobId, size: undefined, text: '', held: false, recorded: new RecordedReplies(), stopped: false };
    entry.stream = stream;
    this.readers += 1;
    try {
      stream.of = { sessionId: entry.state.sessionId, jobId: stream.jobId, pid: this.pidOf(entry) };
      stream.of.login = await this.loginStamp().catch(() => '');
      if (entry.pluginPanel && entry.pluginPanel.of.login !== stream.of.login) this.clearPanel(entry);
      const size = await this.sizeOf(stream.of.pid);
      const launch = size && await this.launchOf(this.claudePath(), stream.jobId, size);
      if (stream.stopped) return;
      stream.size = size;
      // What the transcript holds already is never shown as being written: the first paint of an attach is the whole last screen.
      const { session } = entry.tx;
      stream.recorded.add(await session.replyTexts(session.size - KEPT));
      if (stream.stopped) return;
      if (!launch) {
        this.onEnd(entry, stream);
        return;
      }
      // The home folder: an attach needs no project, so no project's settings are read for it.
      stream.screen = new this.Screen({ launch, Terminal, cwd: os.homedir(), onReply: (text, held) => this.onReply(entry, stream, text, held), onStatus: (count) => this.onStatus(entry, stream, count), onPanel: (panel) => this.onPanel(entry, stream, panel), onEnd: () => this.onEnd(entry, stream) });
      stream.screen.start();
      stream.leave = attachGroup.join(stream.jobId, () => this.yield(entry, stream));
      stream.life = setTimeout(() => this.replace(entry, stream), this.lifeMs);
      stream.fits = sizeWatch(size);
      stream.sizeTimer = setInterval(() => this.checkSize(entry, stream), this.sizeMs);
    } catch {
      this.onEnd(entry, stream);
    }
  }

  /** The session's terminal was resized (by the user or by another client): the reader is drawn for the old size. */
  async checkSize(entry, stream) {
    const now = await this.sizeOf(this.pidOf(entry)).catch(() => undefined);
    if (!stream.fits(now)) this.replace(entry, stream);
  }

  /** The screen may have been drawn again for a new size: read the size soon, not at the next round. Plain growing text never comes here. */
  checkSizeSoon(entry, stream) {
    if (stream.redrawTimer) return;
    stream.redrawTimer = setTimeout(() => {
      stream.redrawTimer = undefined;
      this.checkSize(entry, stream);
    }, this.redrawMs);
  }

  replace(entry, stream) {
    if (entry.stream !== stream) return;
    this.stop(entry);
    this.sync(entry);
  }

  /** Another Familiar attach of the job ended: this reader goes too, and comes back at the size the session then has. */
  yield(entry, stream) {
    if (entry.stream !== stream) return;
    this.pause(entry);
    this.stop(entry);
  }

  /** No reader for `entry` until the detaches just made have reached the session. */
  pause(entry) {
    clearTimeout(entry.streamResume);
    entry.streamResume = setTimeout(() => {
      entry.streamResume = undefined;
      this.sync(entry);
    }, this.detachMs);
  }

  onEnd(entry, stream) {
    if (entry.stream !== stream) return;
    entry.streamFailures = (entry.streamFailures || 0) + 1;
    entry.streamEndedAt = Date.now();
    this.stop(entry);
  }

  /** `held`: the text stops before a table the screen still draws (screen-tables.js); the page says that one is being written. */
  onReply(entry, stream, text, held = false) {
    // Reply text is read from a layout that only the tested versions are known to draw; the token counter has one strict line of its own.
    if (stream.stopped || !isTested(this.cliVersion())) return;
    if (text === null) {
      if (!stream.text) return;
      this.checkSizeSoon(entry, stream);
      if (!stream.hold) stream.hold = setTimeout(() => this.show(entry, stream, ''), this.holdMs);
      return;
    }
    clearTimeout(stream.hold);
    stream.hold = undefined;
    if (stream.recorded.covers(text)) {
      this.show(entry, stream, '');
      return;
    }
    // A redraw in progress shows less than before: the longer text stands.
    if (stream.text.startsWith(text) && (text !== stream.text || held === stream.held)) return;
    if (stream.text ? !text.startsWith(stream.text) : text) this.checkSizeSoon(entry, stream);
    this.show(entry, stream, text, held);
  }

  /** The CLI's own token counter as its screen shows it now. */
  onStatus(entry, stream, text) {
    if (stream.stopped || (entry.screenCount && entry.screenCount.text === text)) return;
    entry.screenCount = { text };
    this.counted(entry);
  }

  /**
   * What the screen shows of the plugin panel (null: none). It is taken away only when two reads in a row show none: a screen caught while
   * the CLI draws it again can lack it for one.
   */
  onPanel(entry, stream, panel) {
    if (stream.stopped || !isTested(this.cliVersion())) return;
    if (!panel) {
      stream.without = (stream.without || 0) + 1;
      if (entry.pluginPanel && stream.without > 1) this.clearPanel(entry);
      return;
    }
    stream.without = 0;
    this.keepPanel(entry, panel, stream.of);
  }

  /** `panel`, read for the session, job, process and login `of`: the page is told when it changed. */
  keepPanel(entry, panel, of) {
    const drawn = JSON.stringify(panel);
    if (entry.pluginPanel && entry.pluginPanel.drawn === drawn) return;
    entry.pluginPanel = { ...panel, drawn, of };
    this.sendPanel(entry);
  }

  /**
   * One read of the screen where no reader runs: when a turn ends, and (`opened`) when a tab of a session at rest is opened or shown again,
   * that at most once in LOOK_EVERY_MS. It never holds the page up, and a screen that cannot be read changes nothing. A session that waits for an
   * answer shows its dialog where the panel would be, so it is not read: what is known of its panel stands.
   */
  async lookOnce(entry, { opened = false } = {}) {
    const of = { sessionId: entry.state.sessionId, jobId: entry.state.jobId, pid: this.pidOf(entry) };
    if (!this.look || !this.enabled() || !isTested(this.cliVersion()) || !entry.ready || !entry.panel.visible || entry.working || entry.live === false || !ids.isJobId(of.jobId) || !of.pid || this.waits(entry)) return;
    if (opened) {
      if (Date.now() - (this.lookedAt.get(of.sessionId) || -LOOK_EVERY_MS) < LOOK_EVERY_MS) return;
      this.lookedAt.set(of.sessionId, Date.now());
    }
    of.login = await this.loginStamp().catch(() => '');
    const panel = await this.look(of.sessionId).catch(() => undefined);
    // Meanwhile the tab may have closed, moved on, or started a turn: then its reader tells.
    if (panel === undefined || entry.disposed || entry.working || entry.state.sessionId !== of.sessionId || entry.state.jobId !== of.jobId) return;
    if (panel) this.keepPanel(entry, panel, of);
    else if (entry.pluginPanel) this.clearPanel(entry);
  }

  /** True when the plugin panel of `entry` is of a session, a job or a process that is the tab's no more, or nothing may be read now. */
  outdated(entry) {
    const { sessionId, jobId, pid } = entry.pluginPanel.of;
    if (!this.enabled() || entry.live === false || sessionId !== entry.state.sessionId || jobId !== entry.state.jobId) return true;
    const now = this.pidOf(entry);
    return now !== undefined && now !== pid;
  }

  clearPanel(entry) {
    entry.pluginPanel = undefined;
    this.sendPanel(entry);
  }

  /** Another login: what any tab shows of the plugin panel was read under the one before. */
  forgetPanels() {
    this.lookedAt.clear();
    for (const entry of this.entries.values()) if (entry.pluginPanel) this.clearPanel(entry);
  }

  /** The page is told the plugin panel as it stands now, none included. */
  sendPanel(entry) {
    const { blocks = [], brief, shut, sign } = entry.pluginPanel || {};
    const folded = Boolean(this.memento && this.memento.get(FOLDED_KEY));
    const more = { ...(brief ? { brief } : {}), ...(sign ? { sign } : {}), ...(shut ? { shut: true } : {}), ...(entry.panelOpening ? { opening: true } : {}) };
    this.post(entry, panelProtocol.message('transcript.pluginPanel', { blocks, folded, ...more }));
  }

  /** The user folded or opened the panel in the chat `by`: the choice holds for every chat, now and later. Opened, it is opened in the CLI too. */
  async fold(folded, by) {
    const opens = !folded && by && !by.panelOpening;
    if (opens) by.panelOpening = true;
    try {
      if (this.memento) await this.memento.update(FOLDED_KEY, folded);
      for (const entry of this.entries.values()) if (entry.pluginPanel) this.sendPanel(entry);
      if (opens) await this.open(by);
    } finally {
      if (opens) {
        by.panelOpening = false;
        if (!by.disposed) this.sendPanel(by);
      }
    }
  }

  /** Show the plugin panel of `entry` as it is now, also when the CLI hides it: nobody has to go to the terminal for it. */
  async open(entry) {
    // What is known of a session at rest may be old.
    if (!entry.pluginPanel?.shut) await this.lookOnce(entry);
    if (entry.disposed || !entry.pluginPanel?.shut || !this.showInCli) return;
    await this.work(entry, (sessionId) => this.showInCli(sessionId), 'plugin.failed');
  }

  /** Press the `n`-th button named `label` of the panel the page showed (`sign`), and show what the plugin made of it. */
  async press(entry, { label, n, sign }) {
    if (entry.pluginPanel && this.pressInCli) await this.work(entry, (sessionId) => this.pressInCli(sessionId, { label, n, sign }), 'plugin.press.failed');
  }

  /** `act` on the panel in the CLI: the page then shows the panel as it is there, and why when it did not work (`failed`: the words for that). */
  async work(entry, act, failed) {
    const { of } = entry.pluginPanel;
    const { result, panel } = await act(of.sessionId).catch(() => ({ result: 'failed' }));
    if (entry.disposed || entry.state.sessionId !== of.sessionId || entry.state.jobId !== of.jobId) return;
    if (panel) this.keepPanel(entry, panel, of);
    else if (panel === null) this.clearPanel(entry);
    if (!['shown', 'pressed', 'busy'].includes(result)) this.refused(entry, result, failed);
  }

  show(entry, stream, text, held = false) {
    stream.hold = undefined;
    const isHeld = Boolean(text) && held;
    if (text === stream.text && isHeld === stream.held) return;
    stream.text = text;
    stream.held = isHeld;
    this.post(entry, panelProtocol.message('transcript.preview', isHeld ? { text, held: true } : { text }));
  }

  /** The preview on screen now (empty: none). */
  current(entry) {
    return entry.stream ? entry.stream.text : '';
  }

  /** True when the preview on screen now stops before a table that is still being written. */
  held(entry) {
    return Boolean(entry.stream && entry.stream.text && entry.stream.held);
  }

  /** The transcript holds `texts` now: returns the preview that stays beside them, for the message that carries them. */
  record(entry, texts) {
    const { stream } = entry;
    if (!stream) return '';
    stream.recorded.add(texts);
    if (stream.text && stream.recorded.covers(stream.text)) {
      this.reliability.note(stream.recorded.holds(stream.text));
      stream.text = '';
      stream.held = false;
    }
    return stream.text;
  }

  /**
   * End the reader of `entry`. The text it showed stays for `holdMs` when the panel is still on screen, so a record that is a moment behind
   * the end of the turn replaces it without a gap.
   */
  stop(entry) {
    const { stream } = entry;
    if (!stream) return;
    stream.stopped = true;
    clearTimeout(stream.hold);
    clearTimeout(stream.life);
    clearInterval(stream.sizeTimer);
    clearTimeout(stream.redrawTimer);
    if (stream.screen) stream.screen.stop();
    if (stream.leave && stream.leave()) this.pause(entry);
    entry.stream = undefined;
    this.readers -= 1;
    if (stream.text && !entry.disposed && entry.ready) this.clearLater(entry);
    setImmediate(() => this.syncAll());
  }

  clearLater(entry) {
    clearTimeout(entry.lingering);
    entry.lingering = setTimeout(() => {
      if (!this.current(entry)) this.post(entry, panelProtocol.message('transcript.preview', { text: '' }));
    }, this.holdMs);
  }

  /** Forget the panel: its reader and its timers. */
  drop(entry) {
    this.stop(entry);
    entry.pluginPanel = undefined;
    clearTimeout(entry.lingering);
    clearTimeout(entry.streamResume);
    entry.streamResume = undefined;
  }

  dispose() {
    this.disposed = true;
    for (const entry of this.entries.values()) this.drop(entry);
  }
}

/** The launch of the reader for job `jobId`, or undefined where the screen cannot be read. */
async function defaultLaunch(claudePath, jobId, size) {
  return streamLaunch(await host.spawnPlan(claudePath, ['attach', jobId]), size);
}

module.exports = { PanelStream, MAX_READERS, HOLD_MS, LIFE_MS, SIZE_MS, MAX_FAILURES };
