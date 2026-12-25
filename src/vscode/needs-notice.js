'use strict';
// The "needs input" notice across windows (owner, 2026-12-25): one popup per wait, in the window the user looks at, that leads to where the
// session already is. Each window reads the shared registry (windows.js: the sessions every window has a tab of and which window has the
// focus); core/notice-owner.js elects the window that tells and the one that holds the tab, and a claim file keeps it to one popup even when
// two windows decide a moment apart. A click looks again first: a wait that ended opens nothing new; a tab here is shown; a tab in another
// window is asked to show itself there (a pending request, then the editor's own "open folder", which focuses the window that has that
// folder open); only a session no window has opens here. Complexity: O(windows x tabs) per session that starts to wait.
const path = require('path');
const { electNotifier } = require('../core/notice-owner');
const { forNotice } = require('../core/text');

/** The most of another window's folder name a notice shows. */
const MAX_FOLDER_LABEL_CHARS = 80;
/** Another window's folder as a notice may name it: its last part, cleaned like every other field (no control or bidi character, no Markdown link). */
const folderLabel = (folder) => forNotice(path.basename(folder), MAX_FOLDER_LABEL_CHARS);

const OPEN = 'Open';
const GO = 'Go to Window';

class NeedsNotice {
  /**
   * `pid` (this window's extension host), `others()` (the registry entries of the other windows), `focused()`, `openIds()` (sessions with a tab
   * here), `isVisible(sessionId)`, `claims` (NoticeClaims), `enabled()` (`familiar.notify`), `stillWaits(key)` (true while the session needs input
   * by the latest listing), `show(text, button)` (resolves the button), `open(row)` (the default open), `revealHere(sessionId)` (resolves the
   * entry or undefined), `revealIn(window, row)` (asks another window to show its tab; `window.folder` is cleaned and may be undefined),
   * `isLive(window)` (its pid runs and started at its `startKey`), `safeFolder(folder)` (core/notice-owner.js safeFolder), `status(text)`, `labelOf(row)` and `summaryOf(row)` (cleaned for a notice), `life`.
   */
  constructor(deps) {
    this.deps = deps;
    /** The sessions whose notice this window claimed, by session id. */
    this.claimed = new Set();
  }

  /** The picture every window decides on: this window as it is now, and the others as their last heartbeat says. */
  async windows() {
    const { pid, focused, openIds, others } = this.deps;
    const rest = (await Promise.resolve(others()).catch(() => [])).filter((w) => w && w.pid !== pid);
    // A heartbeat file is believed only for a process that runs and started when it says: a dead or reused pid holds nothing and tells nothing.
    const live = await Promise.all(rest.map((w) => Promise.resolve(this.deps.isLive(w)).then((ok) => (ok === true ? w : undefined), () => undefined)));
    return [{ pid, focused: focused(), sessions: openIds() }, ...live.filter(Boolean)];
  }

  /**
   * Sessions that just started to need input (`fresh`, listing rows) and the keys of all that need it now (`waiting`): tell the user of each
   * fresh one once, and let go of the claims whose wait ended so the next wait is told again.
   */
  async announce(fresh, waiting) {
    for (const sessionId of [...this.claimed]) {
      if (waiting.has(sessionId)) {
        await this.deps.claims.renew(sessionId, this.deps.pid);
      } else {
        this.claimed.delete(sessionId);
        await this.deps.claims.release(sessionId, this.deps.pid);
      }
    }
    if (!this.deps.enabled()) return;
    for (const row of fresh) await this.tell(row).catch(() => undefined);
  }

  async tell(row) {
    const { sessionId } = row;
    // A wait is told once: a session this window already told of stays quiet until its wait ends.
    if (typeof sessionId !== 'string' || this.claimed.has(sessionId)) return;
    // The user is looking at the session's tab: its card says it already.
    if (this.deps.focused() && this.deps.isVisible(sessionId)) return;
    const picture = await this.windows();
    const { notifier, holder } = electNotifier(picture, sessionId);
    if (notifier !== this.deps.pid || !await this.deps.claims.claim(sessionId, this.deps.pid)) return;
    this.claimed.add(sessionId);
    const elsewhere = holder !== undefined && holder !== this.deps.pid ? await this.cleaned(picture.find((w) => w.pid === holder)) : undefined;
    const label = elsewhere && elsewhere.folder ? folderLabel(elsewhere.folder) : '';
    const where = elsewhere ? ` It is open in another window${label ? ` (${label})` : ''}.` : '';
    const summary = row.summary ? this.deps.summaryOf(row) : '';
    const text = `"${this.deps.labelOf(row)}" needs input${summary ? `: ${summary}` : ''}.${where}`;
    this.deps.show(text, elsewhere ? GO : OPEN).then((choice) => {
      if (choice && !this.deps.life.disposed) this.click(row).catch(() => undefined);
    }, () => undefined);
  }

  /** `window` with only what may be used of it: its pid and a folder that passed `safeFolder` (else none: the user is told, nothing opens). */
  async cleaned(window) {
    if (!window) return undefined;
    const folder = await Promise.resolve(this.deps.safeFolder(window.folder)).catch(() => undefined);
    return folder ? { pid: window.pid, folder } : { pid: window.pid };
  }

  /** The click: where is the session now? Nothing opens for a wait that ended unless a tab of it exists to show. */
  async click(row) {
    const { sessionId } = row;
    if (await this.deps.revealHere(sessionId)) return;
    const picture = await this.windows();
    const { holder } = electNotifier(picture, sessionId);
    const elsewhere = holder !== undefined && holder !== this.deps.pid ? await this.cleaned(picture.find((w) => w.pid === holder)) : undefined;
    if (elsewhere) {
      await this.deps.revealIn(elsewhere, row);
      return;
    }
    if (!this.deps.stillWaits(sessionId)) {
      this.deps.status(`"${this.deps.labelOf(row)}" no longer needs input`);
      return;
    }
    await this.deps.open(row);
  }
}

module.exports = { NeedsNotice, OPEN, GO };
