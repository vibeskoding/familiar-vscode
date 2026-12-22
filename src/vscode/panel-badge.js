'use strict';
// The "needs you" badge of a chat panel tab. Visual Studio Code gives a webview tab no badge, so it is built from what the API allows: the tab's
// icon (the mascot with a blue dot: the only blue status mark of the extension, owner 2026-12-22; a needs-input row is yellow) and its title (a leading dot and the
// state in words, since the title is also the tab's accessible name and a glyph alone is not announced reliably). Three sources can need the user:
//   cards   a request is open (a permission, question or plan card, the key route, the read-only terminal card),
//   waiting the session's agents row says it waits for an answer (`waitingFor`, `status: "waiting"`, or the blocked kind),
//   digest  a digest question waits for an answer.
// The badge is the union of the three and follows the events that already drive them: `mark` is called when one of them changes, nothing polls
// and nothing is timed. The badge never animates, and the title the page and the saved state use stays the clean one (only the tab shows the marker).
// No `vscode` import: the caller gives the two icons. Complexity: O(1) per `mark`; `waitingNeed` is O(rows).
const hint = require('../core/waiting-hint');
const panelCopy = require('../core/panel-copy');
const { jobRow } = require('./panel-waiting');

/** The dot that leads the tab title of a session that needs you (U+25CF). */
const DOT = '●';

/** True when the agents rows of a session say it waits for the user: a kind the panel knows, on a job that runs (or the blocked kind, which has no process by definition). O(rows). */
function waitingNeed(rows) {
  const job = jobRow(rows);
  if (!job) return false;
  const situation = hint.classify(job);
  return situation !== 'none' && (situation === 'blocked' || Boolean(job.pid));
}

class PanelBadge {
  /** `icons` is `{ plain, badged }`: the tab icon values (`{ light, dark }` of Uris) without and with the dot. */
  constructor({ icons }) {
    this.icons = icons;
  }

  /** The icon a tab of `entry` shows now. */
  iconOf(entry) {
    return entry.needs.size ? this.icons.badged : this.icons.plain;
  }

  /** The tab title of `entry` now: the clean title, or the dot, the title and the state in words. */
  titleOf(entry) {
    return entry.needs.size ? panelCopy.copy('plc.tab.needs', { dot: DOT, title: entry.state.title }) : entry.state.title;
  }

  /** Put the icon and the title of `entry` on its tab; a write the tab already shows is skipped. */
  apply(entry) {
    if (entry.disposed) return;
    const panel = entry.panel;
    const icon = this.iconOf(entry);
    if (panel.iconPath !== icon) panel.iconPath = icon;
    const title = this.titleOf(entry);
    if (panel.title !== title) panel.title = title;
  }

  /** Source `source` of `entry` needs the user (`on`) or no longer does; the tab follows at once. O(1). */
  mark(entry, source, on) {
    if (entry.disposed || entry.needs.has(source) === Boolean(on)) return;
    if (on) entry.needs.add(source);
    else entry.needs.delete(source);
    this.apply(entry);
  }
}

module.exports = { PanelBadge, waitingNeed, DOT };
