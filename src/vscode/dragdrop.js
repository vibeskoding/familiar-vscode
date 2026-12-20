'use strict';
// Drag and drop in the session trees: drag session rows onto a folder (a Projects folder, a Background or Archived folder
// group) or onto a session row to move them to that folder, like /cd in Claude Code. In Background with custom groups a
// drop on a group assigns the group instead. The dragged payload is only a list of session ids: whatever arrives (it may
// come from another window or another program) is validated and looked up in this window's own lists.
const vscode = require('vscode');
const notify = require('./notify');
const { ids, model, text } = require('../core');
const { folders } = require('./editor');

const MIME = 'application/vnd.code.tree.familiar.session';
const MAX_DROPPED = 500;
// The context values of a custom group of Background: the group named by the user, and Ungrouped; `.running` marks a group with a running session.
const NAMED_GROUP = /^background\.group(\.running)?$/;
const UNGROUPED = /^background\.ungrouped(\.running)?$/;

/**
 * The drag and drop controller of one view (`deps.view`: `projects`, `background` or `archived`). `deps`: data (sessions and
 * projects of the window), moving (Moving), store (Store), groupBy() ('folder' or 'custom'), redraw().
 */
class SessionDrops {
  constructor(deps) {
    this.deps = deps;
    this.dragMimeTypes = [MIME];
    this.dropMimeTypes = [MIME];
  }

  /** Put the ids of the dragged session rows (not folders or groups) in the transfer. O(selected). */
  handleDrag(source, dataTransfer) {
    const dragged = source.map((n) => n && n.session && n.session.sessionId).filter(ids.isSessionId);
    if (dragged.length) dataTransfer.set(MIME, new vscode.DataTransferItem(JSON.stringify(dragged)));
  }

  /** The sessions behind `idList` in this window's lists: the live row over the saved one, as the Projects view merges them. O(n + k). */
  sessionsOf(idList) {
    const { data } = this.deps;
    const live = new Map(data.sessions.filter((s) => s.sessionId).map((s) => [s.sessionId, s]));
    const saved = new Map(data.projects.map((s) => [s.sessionId, s]));
    return idList.filter((id) => live.has(id) || saved.has(id)).map((id) => {
      const l = live.get(id);
      const p = saved.get(id);
      return { ...p, ...l, title: p ? p.title : l.title };
    });
  }

  /**
   * The folder a drop on `target` means: a folder node's path; for a session row, the root of the group the user sees (in
   * Background and Archived) or the row's own folder (in Projects, which shows the sub-folders); undefined for anything else.
   */
  folderOf(target) {
    if (target && target.folder && target.folder.path) return target.folder.path;
    if (target && target.groupRoot) return target.groupRoot;
    return target && target.session && ids.isAbsolutePath(target.session.cwd) ? target.session.cwd : undefined;
  }

  async handleDrop(target, dataTransfer) {
    const item = dataTransfer.get(MIME);
    if (!item) return;
    const sessions = this.sessionsOf(ids.parseSessionIds(await item.asString(), MAX_DROPPED));
    if (!sessions.length) return;
    if (this.deps.view === 'background' && this.deps.groupBy() === 'custom') {
      await this.assign(target, sessions);
      return;
    }
    const folder = this.folderOf(target);
    if (!folder) {
      notify.info('Drop sessions onto a folder, or onto a session of that folder, to move them there.');
      return;
    }
    const moving = sessions.filter((s) => !(ids.isAbsolutePath(s.cwd) && model.sameFolder(s.cwd, folder)));
    if (!moving.length) return;
    const here = folders().some((f) => model.sameFolder(f, folder));
    await this.deps.moving.moveMany(moving, folder, { ask: 'always', here });
  }

  /** Custom mode: a drop on a group (or on a row of one) puts the dragged Background sessions in it; Ungrouped takes them out. */
  async assign(target, sessions) {
    const { store } = this.deps;
    let group;
    if (target && NAMED_GROUP.test(target.contextValue)) group = text.cleanDisplay(target.label);
    else if (target && UNGROUPED.test(target.contextValue)) group = undefined;
    else if (target && target.session) group = store.get().assign[model.keyOf(target.session)];
    else return;
    const list = sessions.filter((s) => s.kind === 'background');
    if (!list.length) {
      notify.info('Only sessions of Background can be put in a group.');
      return;
    }
    await store.update((st) => {
      for (const s of list) {
        if (group && st.groups.includes(group)) st.assign[model.keyOf(s)] = group;
        else delete st.assign[model.keyOf(s)];
      }
    });
    this.deps.redraw();
  }
}

module.exports = { SessionDrops, MIME };
