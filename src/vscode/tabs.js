'use strict';
// Chat-tab events: a closed tab keeps its session running in the background; an opened one takes it back from there.
const { host, model } = require('../core');
const { cfg, chatTabs, folders, isChatTab } = require('./editor');
const { isTrusted } = require('./cli');
const switches = require('./switches');

const CLOSE_EXIT_TIMEOUT_MS = 6000;

/** The chat tabs of this window and what their events mean. `deps`: data, handoff (Handoff), tick(). */
class Tabs {
  constructor(deps) {
    this.deps = deps;
    // Labels of the chat tabs seen so far: a `changed` event with a known label is focus or state, not a new tab.
    this.known = new Set(chatTabs().map((t) => t.label));
  }

  /** A closed chat tab whose process ended moves its session to Background (keepOnClose). */
  async onChatClosed(tabs) {
    const { data, handoff } = this.deps;
    const open = data.sessions.filter((s) => s.inPanel && !handoff.handing.has(s.sessionId));
    const labels = tabs.map((t) => t.label);
    // Only the chats whose tab closed are waited for; a chat that stays open must not hold the others back.
    const named = open.filter((s) => labels.includes(s.name));
    const before = named.length ? named : open;
    if (!before.length) return;
    const exited = await Promise.all(before.map((s) => host.waitForExit(s.pid, CLOSE_EXIT_TIMEOUT_MS)));
    const gone = before.filter((_, i) => exited[i]);
    for (const s of gone) {
      const label = labels.find((l) => l === s.name) || (gone.length === 1 && labels.length === 1 ? labels[0] : s.name);
      handoff.toBackground(s, label, s.status === 'busy');
    }
  }

  /** A tab that appeared (or was renamed to a new label) for a running background session hands it to the panel. */
  async onChatOpened(tabs, renamed) {
    const { data, handoff, tick } = this.deps;
    if (typeof data.setSessions === 'function') data.setSessions(await handoff.recentSessions().catch(() => data.sessions));
    else data.sessions = await handoff.recentSessions().catch(() => data.sessions);
    for (const t of tabs) {
      const s = model.backgroundForTab(data.sessions, t.label, folders());
      // A tab whose title another chat already running in the panel carries is that chat's, not this background session's. A listing
      // whose process query failed shows no such chat; the hand-off lists again and does nothing while it still cannot tell (`handToPanel`).
      if (s && !model.panelChatWithLabel(data.sessions, t.label, s.sessionId)) await handoff.handToPanel(s, t, { confirm: renamed.has(t) });
    }
    tick();
  }

  /**
   * Handle one tab event. Only opened tabs, and changed tabs with a label not seen before, are hand-off candidates; a
   * rename is a weaker signal than an open, so it asks before stopping anything. O(tabs) per event. Both reactions are part of the
   * Claude Code panel hand-off, so they run only while its switch is on (read here, on every event); otherwise the event only refreshes.
   */
  onTabs(e) {
    const { handoff, tick } = this.deps;
    if (!switches.isOfficialPanelOn()) {
      this.known = new Set(chatTabs().map((t) => t.label));
      tick();
      return;
    }
    const closed = e.closed.filter((t) => isChatTab(t) && !handoff.closedByUs(t));
    const opened = e.opened.filter(isChatTab);
    const renamed = new Set(e.changed.filter((t) => isChatTab(t) && !this.known.has(t.label)));
    this.known = new Set(chatTabs().map((t) => t.label));
    const candidates = [...opened, ...renamed];
    if (closed.length && cfg().get('keepOnClose') && isTrusted()) this.onChatClosed(closed);
    if (candidates.length && cfg().get('autoHandoff')) this.onChatOpened(candidates, renamed);
    else if (candidates.length || closed.length) tick();
  }
}

module.exports = { Tabs };
