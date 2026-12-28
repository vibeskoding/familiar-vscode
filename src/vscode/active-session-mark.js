'use strict';
// Selects the row of the active session in one section of the sidebar, as the Explorer does for the active file, or the closed folder it is in.
// The API has one way to select a row, `TreeView.reveal`, and it shows the view and opens every folder above the row, so it is called only while
// the section is on screen, for a row that is drawn; otherwise the mark waits until the section is shown or the row listed. It takes no focus.
// VS Code keeps the selection by row id over a redraw, so a row is selected once. The mark moves with the row (its folder opens or closes) until
// the user selects something else; that stays until another session is active. The API cannot clear a selection: with no active session, or none
// that is listed, the last selected row stays.

/** Lets the click that opened a folder select it first, and takes the lists of one redraw together. */
const SETTLE_MS = 50;

class ActiveSessionMark {
  /** `view` (the section's TreeView), `rows` (its DrawnRows) and `active` (ActiveSession). */
  constructor({ view, rows, active }) {
    this.view = view;
    this.rows = rows;
    this.active = active;
    /** False from the moment the user selects something else, until another session is active. */
    this.following = true;
    /** The ids of the selected rows as last told, and of the row this class selected last. */
    this.selected = [];
    this.asked = undefined;
    this.timer = undefined;
  }

  register() {
    const { view, rows, active } = this;
    const schedule = () => this.schedule();
    const toggled = (closed) => ({ element }) => {
      rows.setClosed(element, closed);
      schedule();
    };
    this.schedule();
    return [
      active.onDidChange(() => this.again()),
      rows.onDidDraw(schedule),
      view.onDidChangeVisibility(schedule),
      view.onDidExpandElement(toggled(false)),
      view.onDidCollapseElement(toggled(true)),
      view.onDidChangeSelection((e) => this.onSelection(e.selection)),
      { dispose: () => clearTimeout(this.timer) },
    ];
  }

  again() {
    this.following = true;
    this.schedule();
  }

  /** True when the active session may be marked and the section is on screen: a hidden one arms no timer. */
  isDue() {
    return Boolean(this.following && this.active.current && this.view.visible);
  }

  schedule() {
    clearTimeout(this.timer);
    if (this.isDue()) this.timer = setTimeout(() => this.mark(), SETTLE_MS);
  }

  /** True when `selection` is the mark `target`: that row alone, or another row of the session it shows (a search hit). */
  isMark([row, ...others], target) {
    if (!row || others.length || !target) return false;
    return row.id === target.id || Boolean(row.session && target.session && row.session.sessionId === target.session.sessionId);
  }

  mark() {
    if (!this.isDue()) return;
    const target = this.rows.markOf(this.active.current);
    if (!target || this.isMark(this.view.selection, target)) return;
    this.asked = target.id;
    // Refused when a redraw took the row meanwhile: the next list tries again.
    this.view.reveal(target, { select: true, focus: false }).then(undefined, () => undefined);
  }

  /**
   * The selection changed. The user's own choice ends the following, unless it is the mark itself. VS Code drops a row that went away from the
   * selection, or selects the one next to it: that is nobody's choice, so the mark is made again. O(selected + rows drawn + sessions).
   */
  onSelection(selection) {
    const before = this.selected;
    this.selected = selection.map((row) => row.id);
    if (this.active.current && this.isMark(selection, this.rows.markOf(this.active.current))) this.following = true;
    // The answer to a `reveal`, which can come after another session became active.
    else if (this.selected.length === 1 && this.selected[0] === this.asked) return;
    else if (before.length && !this.rows.hasAny(before)) this.again();
    else this.following = false;
  }
}

module.exports = { ActiveSessionMark };
