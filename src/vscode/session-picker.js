'use strict';
// "Familiar: Switch Session…": a quick pick of every session Familiar knows (the chat header's popover lists the messages of one chat now, so
// switching sessions lives here and in the sidebar), newest activity first. Enter opens the session in a Familiar chat tab (an open one is
// revealed); each row has end buttons for Rename, Archive (background sessions) and Delete, which run the same commands as the sidebar's
// menu on the session behind the row, after which the pick opens again with the changed list. Rows appear at once; the filter matches the
// title, the folder and the time.
const vscode = require('vscode');
const path = require('path');
const panelCopy = require('../core/panel-copy');
const { NOOP } = require('./lifecycle');

const LABEL_ESCAPE = /\$\(/g;
const plain = (text) => text.replace(LABEL_ESCAPE, '\\$(');

class SessionPicker {
  /**
   * `list()` resolves the entries of `panel-history.historyEntries`, `rowOf(entry)` the model row behind an entry (a synthetic one when the host
   * holds none), `open(entry)` opens or reveals its tab, `run(command, row)` runs a session command on a row, `iconOf(row)` gives the row's status bullet.
   */
  constructor({ list, rowOf, open, run, iconOf = () => undefined }) {
    this.list = list;
    this.rowOf = rowOf;
    this.open = open;
    this.run = run;
    this.iconOf = iconOf;
    this.current = undefined;
  }

  /** The end buttons of `row`: Rename for every session, Archive for a background one, Delete for one no chat tab holds. */
  static buttons(row) {
    const button = (icon, key, command) => ({ iconPath: new vscode.ThemeIcon(icon), tooltip: panelCopy.copy(key), command });
    return [
      button('edit', 'ses.rename', 'familiar.rename'),
      ...(row.kind === 'background' ? [button('archive', 'ses.archive', 'familiar.archive')] : []),
      ...(!row.inPanel && !row.inOtherWindow ? [button('trash', 'ses.delete', 'familiar.deletePermanently')] : []),
    ];
  }

  /** Show the picker (a call while one is open does nothing). Resolves when it is closed for good. */
  async show() {
    if (this.current) return;
    const pick = vscode.window.createQuickPick();
    pick.title = panelCopy.copy('ses.pick.title');
    pick.placeholder = panelCopy.copy('ses.pick.placeholder');
    pick.matchOnDescription = true;
    pick.busy = true;
    this.current = pick;
    let again;
    const finished = new Promise((resolve) => {
      pick.onDidAccept(() => {
        const item = pick.selectedItems[0];
        pick.hide();
        if (item) Promise.resolve(this.open(item.entry)).catch(NOOP);
      });
      pick.onDidTriggerItemButton((event) => {
        again = event.button.command ? { command: event.button.command, row: event.item.row } : undefined;
        pick.hide();
      });
      pick.onDidHide(() => {
        pick.dispose();
        this.current = undefined;
        resolve();
      });
    });
    pick.show();
    this.list().then((entries) => {
      pick.items = entries.map((entry) => {
        const row = this.rowOf(entry);
        return { label: plain(entry.label), iconPath: this.iconOf(row), description: plain([entry.cwd ? path.basename(entry.cwd) : '', entry.time].filter(Boolean).join(' · ')), entry, row, buttons: SessionPicker.buttons(row) };
      });
      pick.busy = false;
    }).catch(() => {
      pick.busy = false;
    });
    await finished;
    if (again) {
      await Promise.resolve(this.run(again.command, again.row)).catch(NOOP);
      await this.show();
    }
  }
}

module.exports = { SessionPicker };
