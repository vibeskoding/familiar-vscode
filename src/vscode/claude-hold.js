'use strict';
// A session the Claude Code panel holds, as the Familiar panel sees it: who holds it, showing that chat's tab, and "Continue here"
// (close this window's tab, wait for its process to end, continue the session in the background). Opening such a session only reads it.
const notify = require('./notify');
const { host, model } = require('../core');
const { chatTabs, focusTab } = require('./editor');
const { requireTrust } = require('./cli');
const { EXIT_TIMEOUT_MS } = require('./handoff');
const { copy } = require('../core/panel-copy');
const { HOLDERS } = require('../core/session-state');

/** How long the background job of a session just continued is waited for before a message is given up on, and how often it is looked for. */
const JOB_WAIT_MS = 15000;
const JOB_POLL_MS = 250;

const inPanel = (r) => Boolean(r.inPanel || r.inOtherWindow);

class ClaudeHold {
  /** `handoff` (Handoff), `agents` (AgentsSource), `life` (Lifecycle). */
  constructor({ handoff, agents, life, jobWaitMs = JOB_WAIT_MS }) {
    this.handoff = handoff;
    this.agents = agents;
    this.life = life;
    this.jobWaitMs = jobWaitMs;
  }

  /**
   * `{ where: 'here' | 'other', row, tab }` while a live process of the Claude Code panel holds the session, else null. The process decides,
   * never a tab title: a closed tab whose process ended holds nothing, and a tab of another chat with the same title is not this one.
   * `tab` is set only for this window and only when exactly one chat tab carries the title and no other chat of this window does, so it
   * is safe to close. O(sessions + tabs).
   */
  async inspect(sessionId, { maxAgeMs = 0 } = {}) {
    const rows = await this.agents.list({ maxAgeMs }).catch(() => []);
    const held = rows.filter((r) => r.sessionId === sessionId && r.kind === 'interactive' && r.pid && inPanel(r));
    const row = held.find((r) => r.inPanel) || held[0];
    if (!row) return null;
    if (!row.inPanel) return { where: 'other', row, tab: undefined };
    const titled = row.name ? chatTabs().filter((t) => t.label === row.name) : [];
    const shared = titled.length !== 1 || Boolean(model.panelChatWithLabel(rows.filter((r) => r.inPanel), row.name, sessionId));
    return { where: 'here', row, tab: shared ? undefined : titled[0] };
  }

  async showTab(sessionId) {
    const held = await this.inspect(sessionId);
    if (held && held.tab) await focusTab(held.tab);
  }

  /**
   * Make the session writable in Familiar: close this window's Claude Code tab (asking first while a turn runs) and continue the
   * session in the background, with no prompt; a session nobody holds any more is only continued. Resolves `{ ok: true }` once the job is listed, else `{ ok: false, reason }` with `other`, `noTab`,
   * `cancelled`, `notExited`, `tab`, `forked`, `forkedKept` or `failed`; nothing is started for any of them but the last three. `forked`: the
   * CLI made a copy under a new id and this session has no job, so nothing may be typed; the copy was removed. `forkedKept`: it is still there.
   */
  async continueHere(session) {
    if (!requireTrust('Continuing a session')) return { ok: false, reason: 'cancelled' };
    let held = await this.inspect(session.sessionId);
    // Anything but a known idle turn (running, waiting for an answer, unknown) is asked about first.
    if (held && held.tab && held.row.status !== 'idle') {
      if (!await this.confirmInterrupt()) return { ok: false, reason: 'cancelled' };
      // The dialog can stay open for minutes: look again before anything is closed.
      held = await this.inspect(session.sessionId);
    }
    if (!held && await this.liveJob(session.sessionId)) return { ok: true };
    if (held && !held.tab) return { ok: false, reason: held.where === 'other' ? 'other' : 'noTab' };
    let target = session;
    if (held) {
      target = held.row;
      await this.handoff.closeOwnTab(held.tab);
      if (!await host.waitForExit(held.row.pid, EXIT_TIMEOUT_MS)) return { ok: false, reason: 'notExited' };
    }
    const why = await this.handoff.toBackground(target, target.name, false, { explicit: true });
    if (why === 'tab') return { ok: false, reason: 'tab' };
    if (why === 'copy' || why === 'copyKept') {
      // A job of the session may run after all (the reason for the copy): then that one is talked to.
      if (await this.liveJob(session.sessionId)) return { ok: true };
      return { ok: false, reason: why === 'copy' ? 'forked' : 'forkedKept' };
    }
    // Also true when another window or the tab event started the job first: what counts is that there is exactly one to talk to.
    if (await this.waitForJob(session.sessionId)) return { ok: true };
    return { ok: false, reason: 'failed' };
  }

  confirmInterrupt() {
    return notify.confirm(copy('st.held.confirm'), copy('st.held.confirm.detail', { client: HOLDERS.editor }), copy('st.readonly.take'), { life: this.life });
  }

  async liveJob(sessionId) {
    const rows = await this.agents.list().catch(() => []);
    return rows.some((r) => r.sessionId === sessionId && r.kind === 'background' && model.isRunningJob(r));
  }

  async waitForJob(sessionId) {
    const end = Date.now() + this.jobWaitMs;
    while (!this.life.disposed) {
      if (await this.liveJob(sessionId)) return true;
      if (Date.now() >= end) return false;
      await this.life.sleep(JOB_POLL_MS);
    }
    return false;
  }
}

module.exports = { ClaudeHold };
