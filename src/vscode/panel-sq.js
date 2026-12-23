'use strict';
// The host side of the side question popup in the Familiar chat panel (contract FC-SQ-01 to 08): what each `sq.*` message does, and how a
// typed `/btw` or a command menu row opens the popup. The exchanges live in `core/side-question.js` for the life of this window host
// (memory only: nothing reaches the transcript, the settings or the disk). The answer comes from a fork of the session that the CLI never
// saves (see the core file); the session itself never sees the question, so a running turn is not interrupted.
const notify = require('./notify');
const vscode = require('vscode');
const { host } = require('../core');
const sideQuestion = require('../core/side-question');
const panelProtocol = require('../core/panel-protocol');
const composerProtocol = require('../core/composer-protocol');
const panelTrust = require('../core/panel-trust');
const { answerInOrder } = require('../core/clip-answer');
const { cliMessage, isTrusted } = require('./cli');

/** One question may take this long: a large session on a slow model (every spawn has a timeout). */
const ANSWER_TIMEOUT_MS = 5 * 60 * 1000;
const NOOP = () => undefined;

class PanelSideQuestion {
  /**
   * `panels` is `{ post(entry, message), entries (Map by session id), onEmit(listener) }` of the container; `composer` the `PanelComposer`
   * (told that this handles the `sideQuestion` event); `claudePath()` the program; `trustOf(cwd)` the folder rule of panel-trust; `life` the timers and the abort signal. Seams: `runner`,
   * `trusted`, `clipboard`.
   */
  constructor({ panels, composer, claudePath, trustOf, life, runner = host.run, trusted = isTrusted, clipboard = vscode.env.clipboard }) {
    this.panels = panels;
    this.composer = composer;
    this.claudePath = claudePath;
    this.trustOf = trustOf;
    this.life = life;
    this.runner = runner;
    this.trusted = trusted;
    this.clipboard = clipboard;
    /** Sessions whose popup is open on the page. */
    this.shown = new Set();
    this.subscription = undefined;
    this.store = new sideQuestion.SideQuestions({
      answer: (sessionId, question, context) => this.answer(question, sessionId, context),
      onChange: (sessionId, announce) => this.push(sessionId, announce),
      setTimer: (fn, ms) => this.life.setTimeout(fn, ms),
      clearTimer: (handle) => this.life.clearTimeout(handle),
    });
  }

  /** Add the handlers of the `sq.*` messages to `router`, take over the `/btw` and menu events, and follow the panel's events. */
  register(router) {
    router
      .on('sq.open', (entry) => this.open(entry))
      .on('sq.ask', (entry, msg) => this.ask(entry, msg.text))
      .on('sq.retry', (entry, msg) => this.retry(entry, msg.id))
      .on('sq.copy', (entry, msg) => this.copy(entry, msg.id))
      .on('sq.clear', (entry) => this.act(entry, () => this.store.clear(entry.state.sessionId)))
      .on('sq.undo', (entry) => this.act(entry, () => this.store.undo(entry.state.sessionId)))
      .on('sq.close', (entry) => this.shown.delete(entry.state.sessionId));
    this.composer.handle('sideQuestion');
    this.subscription = this.panels.onEmit((event) => this.onEvent(event));
    return this;
  }

  /** A typed `/btw` (with or without a question) and the menu rows (Side question, and Ask: ...) both arrive as events of the composer. */
  onEvent(event) {
    if (!event) return;
    const typed = event.type === panelProtocol.EVENTS.sideQuestion;
    const row = event.type === composerProtocol.EVENTS.menuAction && event.event === 'sideQuestion';
    if (!typed && !row) return;
    const entry = this.panels.entries.get(event.sessionId);
    if (entry) this.open(entry, event.text).catch(NOOP);
  }

  /** Open the popup on the latest exchange, and ask `text` first when there is one. */
  async open(entry, text) {
    const sessionId = entry.state.sessionId;
    this.shown.add(sessionId);
    this.push(sessionId);
    if (text && text.trim()) await this.ask(entry, text);
  }

  /**
   * Why the popup cannot ask now, or null. The question runs the CLI with `-p` in the session's folder, which skips the CLI's own trust
   * dialog and starts the folder's hooks and MCP servers, so it needs a trusted window AND a trusted folder, as the command probe does.
   */
  reasonOf(entry) {
    if (!this.trusted() || this.trustOf(entry.state.cwd) !== panelTrust.TRUSTED) return 'offline';
    const facts = entry.composer && entry.composer.facts;
    return facts && facts.readOnly ? 'readonly' : null;
  }

  async ask(entry, text) {
    if (this.reasonOf(entry)) {
      this.push(entry.state.sessionId);
      return;
    }
    this.shown.add(entry.state.sessionId);
    await this.store.ask(entry.state.sessionId, text, { cwd: entry.state.cwd });
  }

  async retry(entry, id) {
    if (this.reasonOf(entry)) return;
    await this.store.retry(entry.state.sessionId, id, { cwd: entry.state.cwd });
  }

  act(entry, run) {
    run();
    this.push(entry.state.sessionId);
  }

  /** Copy an answer; the page is told whether the clipboard holds it (also when the answer is gone). */
  copy(entry, id) {
    const text = this.store.answerOf(entry.state.sessionId, id);
    const write = () => (text === undefined ? Promise.reject(new Error('no such answer')) : this.clipboard.writeText(text));
    return answerInOrder(entry, write, (ok) => this.panels.post(entry, panelProtocol.message('transcript.clipped', { ok })));
  }

  /** The popup's whole state to the page of `sessionId` (a session without a page is skipped). */
  push(sessionId, announce) {
    const entry = this.panels.entries.get(sessionId);
    if (!entry) return;
    const body = { ...this.store.view(sessionId), open: this.shown.has(sessionId), reason: this.reasonOf(entry) };
    this.panels.post(entry, panelProtocol.message('sq.state', announce ? { ...body, announce } : body));
  }

  /** The answer to `question` of session `sessionId`: resolves `{ ok, text }` or `{ ok: false, reason }`, never rejects. */
  async answer(question, sessionId, { cwd, signal }) {
    if (!cwd) return { ok: false, reason: 'the session has no folder' };
    try {
      const out = await this.runner(this.claudePath(), sideQuestion.buildArgs(sessionId, question), { cwd, timeoutMs: ANSWER_TIMEOUT_MS, signal: signal || this.life.signal, group: true });
      return sideQuestion.parseResult(out);
    } catch (err) {
      notify.record('sq.failed');
      return { ok: false, reason: sideQuestion.cleanReason(cliMessage(err)) };
    }
  }

  dispose() {
    this.store.dispose();
    if (this.subscription && typeof this.subscription.dispose === 'function') this.subscription.dispose();
  }
}

module.exports = { PanelSideQuestion, ANSWER_TIMEOUT_MS };
