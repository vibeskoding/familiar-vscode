'use strict';
// Selects the row of the active session in one section of the sidebar, as the Explorer does for the active file, or the closed folder it is in.
// The API has one way to select a row, `TreeView.reveal`, and it shows the view and opens every folder above the row, so it is called only while
// the section is on screen, for a row that is drawn; otherwise the mark waits until the section is shown or the row listed. It takes no focus.
// VS Code keeps the selection by row id over a redraw, so a row is selected once. The mark moves with the row (its folder opens or closes) until
// the user selects something else; that stays until another session is active. The API cannot clear a selection: with no active session, or none
// that is listed, the last selected row stays.

/** Lets the click that opened a folder select it first, and takes the lists of one redraw together. */
const SETTLE_MS = 50;
/** How long after a redraw took the selected row a new selection counts as VS Code's own (it tells its choice when the redraw is done); a later one is the user's. */
const TREE_CHOICE_MS = 1000;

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
    /** When a redraw took the selected rows, while VS Code has not told a new selection. */
    this.lostAt = undefined;
    /** The folder opened or closed last, and when: a click on its label tells that and the selection, in either order. */
    this.toggled = { id: undefined, at: 0 };
    this.timer = undefined;
  }

  register() {
    const { view, rows, active } = this;
    const schedule = () => this.schedule();
    const toggled = (closed) => ({ element }) => {
      rows.setClosed(element, closed);
      this.toggled = { id: element.id, at: Date.now() };
      if (this.selected.length === 1 && this.selected[0] === element.id && this.isHolder(element)) this.following = true;
      schedule();
    };
    this.schedule();
    return [
      active.onDidChange(() => this.again()),
      rows.onDidDraw(() => this.onDraw()),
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

  /** VS Code got a list. When it took the selected rows away, VS Code may tell another selection for it, or none. O(rows drawn). */
  onDraw() {
    if (!this.selected.length || this.rows.hasAny(this.selected)) this.lostAt = undefined;
    else if (this.lostAt === undefined) this.lostAt = Date.now();
    this.schedule();
  }

  /** True for a folder that holds the active session. O(sessions below it). */
  isHolder(row) {
    return Boolean(row.sessionIds && row.sessionIds.includes(this.active.current));
  }

  /** True when `selection` came with the click that opened or closed the folder of the active session: the mark is in that folder or is that folder. */
  isToggleClick([row, ...others]) {
    return Boolean(row && !others.length && row.id === this.toggled.id && Date.now() - this.toggled.at <= SETTLE_MS && this.isHolder(row));
  }

  /** True when VS Code changed the selection itself, because a redraw took all rows of `before`. */
  isTreeChoice(before) {
    if (!before.length || this.rows.hasAny(before)) return false;
    return this.lostAt === undefined || Date.now() - this.lostAt <= TREE_CHOICE_MS;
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
   * The selection changed. The user's own choice ends the following, unless it is the mark itself or a click on the folder of the active session.
   * VS Code drops a row that went away from the selection, or selects the one next to it: that is nobody's choice, so the mark is made again. O(selected + rows drawn + sessions).
   */
  onSelection(selection) {
    const byTree = this.isTreeChoice(this.selected);
    this.selected = selection.map((row) => row.id);
    this.lostAt = undefined;
    if (this.active.current && (this.isMark(selection, this.rows.markOf(this.active.current)) || this.isToggleClick(selection))) this.again();
    // The answer to a `reveal`, which can come after another session became active.
    else if (this.selected.length === 1 && this.selected[0] === this.asked) return;
    else if (byTree) this.again();
    else this.following = false;
  }
}

module.exports = { ActiveSessionMark };
