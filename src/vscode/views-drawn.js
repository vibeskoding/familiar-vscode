'use strict';
// The rows of one tree view that VS Code holds: the lists it fetched, and which of its folders the user closed. `TreeView.reveal` opens every
// closed folder above the row it is given and builds rows that were never drawn, so only a row found here may be revealed
// (active-session-mark.js).
const vscode = require('vscode');
const { ROOTS } = require('./render-signature');

class DrawnRows {
  constructor() {
    /** The latest list VS Code fetched below each row, by row id (`ROOTS` for the top level). */
    this.lists = new Map();
    /** The ids of `lists` fetched since the last redraw: VS Code fetches only what is open, and holds nothing else. */
    this.fresh = new Set();
    this.closed = new Set();
    this.parents = new WeakMap();
    this.emitter = new vscode.EventEmitter();
    /** Fires after VS Code got a list. */
    this.onDidDraw = this.emitter.event;
  }

  /** The view asked VS Code for a redraw: it drops its rows and fetches the open ones again. */
  outdate() {
    this.fresh.clear();
  }

  /** VS Code fetched `rows` below `parent` (undefined: the top level). O(rows), at the top level O(rows drawn). */
  keep(parent, rows) {
    const id = parent ? parent.id : ROOTS;
    this.lists.set(id, rows);
    this.fresh.add(id);
    for (const row of rows) this.parents.set(row, parent);
    if (!parent) this.prune();
    this.emitter.fire();
  }

  /** Forget the folders that are gone, so ids do not pile up (Expand All and Collapse All give every folder a new one). */
  prune() {
    const present = new Set([ROOTS]);
    for (const row of this.walk(() => true)) present.add(row.id);
    for (const ids of [this.lists, this.closed]) for (const id of [...ids.keys()]) if (!present.has(id)) ids.delete(id);
  }

  setClosed(row, closed) {
    if (closed) this.closed.add(row.id);
    else this.closed.delete(row.id);
  }

  parentOf(row) {
    return this.parents.get(row);
  }

  /** The rows below `id` in the order of the view, entering the folders `opened(id)` accepts. */
  *walk(opened, id = ROOTS) {
    for (const row of this.lists.get(id) || []) {
      yield row;
      if (this.lists.has(row.id) && opened(row.id)) yield* this.walk(opened, row.id);
    }
  }

  /** The first row of session `sessionId` with every folder above it open; undefined when there is none, or a redraw is under way. O(rows drawn). */
  rowOf(sessionId) {
    if (!this.fresh.has(ROOTS)) return undefined;
    for (const row of this.walk((id) => this.fresh.has(id) && !this.closed.has(id))) if (row.session && row.session.sessionId === sessionId) return row;
    return undefined;
  }

  /** True for a folder the user sees closed. One that is open and waits for its list after a redraw is not. O(1). */
  isClosed(row) {
    return this.closed.has(row.id) || (!this.lists.has(row.id) && row.collapsibleState !== vscode.TreeItemCollapsibleState.Expanded);
  }

  /** What stands for session `sessionId` on screen: its row, else the closed folder it is in (`sessionIds`). O(rows drawn + sessions). */
  markOf(sessionId) {
    const shown = this.rowOf(sessionId);
    if (shown || !this.fresh.has(ROOTS)) return shown;
    for (const row of this.walk((id) => this.fresh.has(id) && !this.closed.has(id))) if (row.sessionIds && row.sessionIds.includes(sessionId) && this.isClosed(row)) return row;
    return undefined;
  }

  /** True while the tree has a row with one of `ids`, also below a closed folder; until a redraw brought the new rows, the old ones count. O(rows drawn). */
  hasAny(ids) {
    const wanted = new Set(ids);
    for (const row of this.walk((id) => this.fresh.has(id) || !this.closed.has(id))) if (wanted.has(row.id)) return true;
    return false;
  }

  dispose() {
    this.emitter.dispose();
  }
}

module.exports = { DrawnRows };
