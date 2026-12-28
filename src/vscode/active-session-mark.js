'use strict';
// Selects the row of the active session in one section of the sidebar, as the Explorer does for the active file. The API has one way to select
// a row, `TreeView.reveal`, and it shows the view and opens every folder above the row, so it is called only while the section is on screen, for
// a row that is drawn; otherwise the mark waits until the section is shown, the folder opened or the row listed. It takes no focus.
// VS Code keeps the selection by row id over a redraw, so a session is marked once: what the user selects after that stays until another
// session is active. The API cannot clear a selection: with no active session, or none with a drawn row, the last selected row stays.

/** Lets the click that opened a folder select it first, and takes the lists of one redraw together. */
const SETTLE_MS = 50;

class ActiveSessionMark {
  /** `view` (the section's TreeView), `rows` (its DrawnRows) and `active` (ActiveSession). */
  constructor({ view, rows, active }) {
    this.view = view;
    this.rows = rows;
    this.active = active;
    /** True until the active session is marked here, or the user selected something else. */
    this.waiting = true;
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
    this.waiting = true;
    this.schedule();
  }

  /** True when the active session is to be marked and the section is on screen: a hidden one arms no timer. */
  isDue() {
    return Boolean(this.waiting && this.active.current && this.view.visible);
  }

  schedule() {
    clearTimeout(this.timer);
    if (this.isDue()) this.timer = setTimeout(() => this.mark(), SETTLE_MS);
  }

  /** True when the one selected row is of the active session: marked already, by the click that opened it or before a redraw. */
  isMarked() {
    const [row, ...others] = this.view.selection;
    return Boolean(row && !others.length && row.session && row.session.sessionId === this.active.current);
  }

  mark() {
    if (!this.isDue()) return;
    if (this.isMarked()) {
      this.waiting = false;
      return;
    }
    const row = this.rows.rowOf(this.active.current);
    if (!row) return;
    this.waiting = false;
    this.asked = row.id;
    // Refused when a redraw took the row meanwhile: the next list tries again.
    this.view.reveal(row, { select: true, focus: false }).then(undefined, () => { this.waiting = true; });
  }

  /**
   * The selection changed. The user's own choice ends the wait. VS Code drops a row that went away from the selection, or selects the one next
   * to it: that is nobody's choice, so the mark is made again. O(selected + rows drawn).
   */
  onSelection(selection) {
    const before = this.selected;
    this.selected = selection.map((row) => row.id);
    // The answer to a `reveal`, which can come after another session became active.
    if (this.selected.length === 1 && this.selected[0] === this.asked) return;
    if (before.length && !this.rows.hasAny(before)) this.again();
    else this.waiting = false;
  }
}

module.exports = { ActiveSessionMark };
