'use strict';
// The plan review tab (an editor tab beside the chat): the whole plan of one session drawn by the chat page's Markdown renderer, with the
// comments the user puts on its text, and the answers of the plan card: approve with the CLI's own choices, send feedback, keep planning, and
// "Edit plan". A plan is known by the text it was first asked about (comments are kept under its key); an edit changes only the text shown.
// This class answers through the cards only (the gated hook or key route); it never writes to a session itself. The tab follows the session:
// a revised plan replaces the one on show. The plan is untrusted text: the page runs the policy of the chat page and builds no markup from
// anything but the Markdown renderer. Complexity: O(cards of one session + comments) per update; one tail of the transcript is read when no
// card holds the plan.
const crypto = require('crypto');
const path = require('path');
const vscode = require('vscode');
const panelCopy = require('../core/panel-copy');
const { answerInOrder } = require('../core/clip-answer');
const { renderCsp } = require('../core/render-csp');
const { viewerHtml } = require('../core/diagram-viewer');
const { cleanTitle, MAX_CLIP_CHARS } = require('../core/panel-protocol');
const { safeUrl } = require('../core/panel-links');
const { PENDING_STATES, outcomeText } = require('../core/card-model');
const { planKey } = require('../core/plan-review');
const { planStory } = require('../core/card-plan-story');
const { editorLanguage } = require('../core/code-language');
const { openCodeDocument } = require('./panel-transcript');
const notify = require('./notify');
const hook = require('../core/hook-protocol');
const { isSessionId } = require('../core/ids');

const VIEW_TYPE = 'familiar.planReview';
const NONCE_BYTES = 18;
const MEDIA_DIR = ['media', 'panel'];
const WEBVIEW_DIR = ['dist', 'webview'];
const ANSWERS = Object.freeze(['approve', 'auto', 'revise', 'feedback']);
const ID_CHARS = 32;
const NOOP = () => {};
const isClip = (value) => typeof value === 'string' && value.length <= MAX_CLIP_CHARS;

const isText = (value) => typeof value === 'string' && value.length <= hook.LIMITS.DECISION_BYTES;

class PlanReviewPanel {
  /**
   * `store` is a core ReviewStore and `cards` the panel's PanelCards. `entries` is the panel's map of open chat tabs; `latestPlan(entry)`
   * reads the newest plan of the transcript; `note(entry, key)` shows a composer notice; `openLink(url)` opens a checked link;
   * `openCode(text, language)` opens a code block in an editor and `copy(text)` writes the clipboard.
   */
  constructor({ extensionPath, store, cards, entries, latestPlan, note, openLink = (url) => vscode.env.openExternal(vscode.Uri.parse(url)), openCode = openCodeDocument, copy = (text) => vscode.env.clipboard.writeText(text) }) {
    this.extensionPath = extensionPath;
    this.store = store;
    this.cards = cards;
    this.entries = entries;
    this.latestPlan = latestPlan;
    this.note = note;
    this.openLink = openLink;
    this.openCode = openCode;
    this.copy = copy;
    this.panel = undefined;
    this.ready = false;
    /** `{ sessionId, key, original, text }` of the plan on show: `text` is `original` unless the plan was edited. */
    this.current = undefined;
    /** `{ cardId, rev }` of the waiting plan whose text the page was last given. */
    this.handed = undefined;
    this.listeners = [];
    this.seq = 0;
  }

  register(router) {
    router.on('plan.review', (entry) => this.reopen(entry));
    return this;
  }

  serialize() {
    return vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, { deserializeWebviewPanel: (panel, state) => this.revive(panel, state) });
  }

  /** The newest plan of `entry`: the open plan card's, else the transcript's. Says so when there is none. */
  async reopen(entry) {
    const item = this.cards.planCard(entry);
    const found = item ? item.request.toolInput.plan : ((await this.latestPlan(entry).catch(NOOP)) || {}).text;
    if (!found) {
      this.note(entry, 'cmp.note.noplan');
      return false;
    }
    return this.show(entry, found);
  }

  /** Put `text`, a plan of the session of `entry`, on show in the tab there is or in a new one. */
  show(entry, text) {
    const { sessionId } = entry.state;
    if (!sessionId || !text) return false;
    const item = this.cards.planCard(entry, planKey(text));
    this.current = item ? planOf(sessionId, item) : { sessionId, key: planKey(text), original: text, text };
    if (this.panel) {
      this.panel.reveal(undefined, false);
      this.send().catch(NOOP);
      return true;
    }
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, panelCopy.copy('pln.title'), { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, { ...this.options(), retainContextWhenHidden: true });
    return this.attach(panel);
  }

  options() {
    return { enableScripts: true, localResourceRoots: [MEDIA_DIR, WEBVIEW_DIR].map((dir) => vscode.Uri.file(path.join(this.extensionPath, ...dir))) };
  }

  attach(panel) {
    this.panel = panel;
    this.ready = false;
    panel.title = cleanTitle(panelCopy.copy('pln.title'), 'Plan');
    this.listeners.push(panel.webview.onDidReceiveMessage((msg) => this.onMessage(msg)), panel.onDidDispose(() => this.closed()), panel.onDidChangeViewState(() => this.unlock()));
    try {
      panel.webview.options = this.options();
      panel.webview.html = this.html(panel);
    } catch (e) {
      console.error('Familiar plan review could not load:', e && e.message);
      panel.dispose();
      return false;
    }
    return true;
  }

  html(panel) {
    const uri = (dir, file) => panel.webview.asWebviewUri(vscode.Uri.file(path.join(this.extensionPath, ...dir, file))).toString();
    return viewerHtml({
      cspSource: panel.webview.cspSource, nonce: crypto.randomBytes(NONCE_BYTES).toString('hex'), title: panelCopy.copy('pln.title'), copy: panelCopy.planCopy(), csp: renderCsp(),
      scriptUri: uri(WEBVIEW_DIR, 'plan-review.js'), styleUri: uri(MEDIA_DIR, 'plan-review.css'), extraStyleUris: [uri(MEDIA_DIR, 'diagram-viewer.css'), uri(WEBVIEW_DIR, 'renderers.css'), uri(MEDIA_DIR, 'transcript.css')],
    });
  }

  /** A restored tab: its saved plan is checked like any other input of the page. Its chat tab may come back later. */
  revive(panel, state) {
    if (this.panel || !state || !isSessionId(state.session) || typeof state.plan !== 'string' || !state.plan) {
      panel.dispose();
      return;
    }
    const original = typeof state.original === 'string' && state.original ? state.original : state.plan;
    this.current = { sessionId: state.session, key: planKey(original), original, text: state.plan };
    this.attach(panel);
  }

  entry() {
    return this.current && [...this.entries.values()].find((e) => !e.disposed && e.state.sessionId === this.current.sessionId);
  }

  /** The session `from` goes on as `to` (`/clear`): its comments, and the tab when it shows a plan of it, go along. */
  follow(from, to) {
    this.store.move(from, to);
    if (!this.current || this.current.sessionId !== from) return;
    this.current = { ...this.current, sessionId: to };
    this.send().catch(NOOP);
  }

  /** A plan card of `entry` changed: a new plan of the session replaces the one on show, an edit changes its text, then the tab is drawn again. */
  planChanged(entry) {
    if (!this.current || entry.state.sessionId !== this.current.sessionId) return;
    const open = this.cards.planCard(entry);
    if (open && planKey(open.request.toolInput.plan) !== this.current.key) {
      this.current = planOf(this.current.sessionId, open);
    } else {
      const shown = this.cards.planCard(entry, this.current.key);
      if (shown && shown.planText !== undefined) this.current = planOf(this.current.sessionId, shown);
    }
    this.send().catch(NOOP);
  }

  /**
   * Where the plan stands: `pending` with the card's route (and what its card knows: the mark of the text shown, "Edit plan", why it asks
   * again or that it was edited), or `done` with the words of how it ended.
   */
  async standing(entry) {
    const item = entry && this.cards.planCard(entry, this.current.key);
    // A card read from the session with no key to send (no identity of the request, or keys off) is for reading only.
    const route = item && item.source === 'waiting' && !item.keys.length ? 'read' : item && (item.source || 'hook');
    if (item && PENDING_STATES.includes(item.state)) {
      const autoMode = route === 'hook' ? this.cards.shownAutoMode(entry, item) : undefined;
      const edit = route === 'hook' && Boolean(item.planEdit);
      // The text goes with its mark, both from the card at this moment: a restored tab never draws its saved text under a newer mark.
      return { status: 'pending', route, busy: item.state !== 'pending', cardId: item.id, autoMode, text: item.planText, rev: item.planRev, edit, state: item.planNote || item.planSource };
    }
    const latest = entry && await this.latestPlan(entry).catch(NOOP);
    const same = latest && (planKey(latest.text) === this.current.key || (latest.use && latest.use.plan === this.current.key));
    if (same && latest.outcome) return { status: 'done', outcome: outcomeWords(latest), feedback: latest.feedback, text: latest.text };
    const outcome = item && outcomeText(item);
    return outcome ? { status: 'done', outcome } : { status: 'none' };
  }

  async send() {
    if (!this.current || !this.panel || !this.ready) return;
    this.seq += 1;
    const mine = this.seq;
    const { sessionId, key, original } = this.current;
    const entry = this.entry();
    const standing = await this.standing(entry);
    if (mine !== this.seq || !this.panel || !this.current) return;
    const { cardId, text = this.current.text, ...shown } = standing;
    const review = this.store.summary(sessionId, original);
    const { comments } = this.store.read(sessionId, key);
    const delivered = await Promise.resolve(this.panel.webview.postMessage({ type: 'show', session: sessionId, key, plan: text, ...(text === original ? {} : { original }), comments, review, ...shown })).catch(NOOP);
    if (delivered !== true || mine !== this.seq) return;
    this.handed = cardId ? { cardId, rev: shown.rev } : undefined;
    this.unlock();
  }

  /** A large plan counts as read only while this tab is in view and was given that very text: then its card may be approved, for it only. */
  unlock() {
    const entry = this.entry();
    if (entry && this.handed && this.panel && this.panel.visible) this.cards.markOpened(entry, this.handed.cardId, this.handed.rev);
  }

  /** A change of the comments or the note: the tab and the plan card show the same. */
  changed() {
    const entry = this.entry();
    if (entry) this.cards.redrawPlan(entry, this.current.key);
    return this.send();
  }

  onMessage(msg) {
    if (!msg || typeof msg !== 'object' || !this.current) return undefined;
    const { sessionId, key } = this.current;
    // A message of a plan that was replaced meanwhile must not reach the new one.
    if (msg.type !== 'ready' && msg.key !== key) return undefined;
    if (msg.type === 'ready') {
      this.ready = true;
      return this.send();
    }
    if (msg.type === 'add' && isText(msg.quote) && isText(msg.text)) return this.store.add(sessionId, key, msg) && this.changed();
    if (msg.type === 'edit' && isText(msg.id) && msg.id.length <= ID_CHARS && isText(msg.text)) {
      this.store.edit(sessionId, key, msg.id, msg.text);
      return this.changed();
    }
    if (msg.type === 'delete' && isText(msg.id)) {
      this.store.remove(sessionId, key, msg.id);
      return this.changed();
    }
    if (msg.type === 'note' && isText(msg.note)) {
      this.store.setNote(sessionId, key, msg.note);
      return this.changed();
    }
    if (msg.type === 'answer' && ANSWERS.includes(msg.choice)) return this.answer(msg.choice, isText(msg.rev) ? msg.rev : undefined);
    if (msg.type === 'plan.edit') return this.editPlan().catch(() => notify.error(panelCopy.copy('err.action')));
    // The buttons of the drawn plan, as in the chat: an untitled document and the clipboard; nothing is run or written.
    if (msg.type === 'clip' && isClip(msg.text)) return this.clip(msg.text);
    if (msg.type === 'code.open' && isClip(msg.text)) {
      const language = editorLanguage(typeof msg.language === 'string' ? msg.language : '');
      return Promise.resolve(this.openCode(msg.text, language)).catch(() => notify.warn(panelCopy.copy('code.openFailed')));
    }
    const entry = this.entry();
    if (msg.type === 'terminal' && entry) return this.cards.showTerminal(sessionId);
    if (msg.type === 'link' && isText(msg.url) && safeUrl(msg.url)) return Promise.resolve(this.openLink(safeUrl(msg.url))).catch(NOOP);
    return undefined;
  }

  /** "Edit plan": the card's own (the file is the host's to name). */
  async editPlan() {
    const entry = this.entry();
    const item = entry && this.cards.planCard(entry, this.current.key);
    if (item) await this.cards.editPlan(entry, { id: item.id });
  }

  /** Write the clipboard and tell the page whether it holds the text (its button shows it). Never rejects. */
  clip(text) {
    const tell = (ok) => this.panel && Promise.resolve(this.panel.webview.postMessage({ type: 'clipped', ok })).catch(NOOP);
    return answerInOrder(this, () => this.copy(text), tell);
  }

  /** The answer of a button, sent through the card: the same gates as a click on the card. */
  answer(choice, rev) {
    const entry = this.entry();
    const item = entry && this.cards.planCard(entry, this.current.key);
    if (!item) return this.send();
    return Promise.resolve(this.cards.answer(entry, { id: item.id, choice, rev })).then(() => this.send());
  }

  /** The session is gone: its tab and comments go with it (`purge`), or only the tab. */
  closeOf(sessionId, purge = false) {
    if (purge) this.store.drop(sessionId);
    if (this.current && this.current.sessionId === sessionId) this.dispose();
  }

  closed() {
    for (const listener of this.listeners) listener.dispose();
    this.listeners = [];
    this.panel = undefined;
    this.ready = false;
    this.current = undefined;
    this.handed = undefined;
  }

  dispose() {
    const panel = this.panel;
    this.closed();
    if (panel) panel.dispose();
  }
}

/** The tab's plan from a card: known by the text asked about, showing the text the card shows. */
function planOf(sessionId, item) {
  const original = item.request.toolInput.plan;
  return { sessionId, key: planKey(original), original, text: item.planText === undefined ? original : item.planText };
}

/** How the plan ended, in the words of its transcript row. */
function outcomeWords({ outcome, story, edited, feedback }) {
  const said = planStory(outcome, { story, edited, feedback });
  return [said.key, said.edited].filter(Boolean).map((key) => panelCopy.copy(key)).join(' \u00B7 ');
}

module.exports = { PlanReviewPanel, VIEW_TYPE };
