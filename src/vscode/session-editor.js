'use strict';
// A session row dragged to the editor area of another window. The rows carry a URI (session-uri.js), and VS Code puts it in the data of a
// drag: in the row's own window a drop there does nothing, but another window opens the URI, and would show an error tab because nothing can
// read it. This read-only custom editor is what it finds instead: it opens the session as a click on the row does, and its own tab goes.
const vscode = require('vscode');
const { sessionIdOf } = require('./session-uri');
const notify = require('./notify');

/** The editor's id; package.json (`customEditors`) names it for the URIs of session rows. */
const VIEW_TYPE = 'familiar.sessionRow';

/** VS Code's name for the text editor, whatever editor the user's associations give a file. */
const DEFAULT_EDITOR = 'default';

const NOT_FOUND = 'This session is not on the machine this window works on, so Familiar cannot open it here.';

class SessionEditor {
  /**
   * `data` (the views' data: the rows this window lists), `saved()` (the saved conversations of every folder, `{ sessionId, label, cwd }`) and
   * `open(session)` (what a click on the row runs).
   */
  constructor({ data, saved, open }) {
    this.data = data;
    this.saved = saved;
    this.open = open;
  }

  register() {
    return vscode.window.registerCustomEditorProvider(VIEW_TYPE, this);
  }

  openCustomDocument(uri) {
    return { uri, dispose() {} };
  }

  /** The session `id`: a row of this window, else a saved conversation of another folder or one this window has not listed yet; none for no id (a new session's row has none either). O(sessions). */
  async find(id) {
    if (!id) return undefined;
    const listed = [...this.data.visible(), ...this.data.projects].find((s) => s.sessionId === id);
    if (listed) return listed;
    const entry = (await this.saved()).find((e) => e.sessionId === id);
    return entry && { sessionId: id, name: entry.label, cwd: entry.cwd };
  }

  /**
   * The session opens first, so that it takes the place of this tab, also in a group the drop made; one that is nowhere is said, not dropped in
   * silence. An address that is no session row's is a file the user's `workbench.editorAssociations` sent here: it opens in the text editor.
   */
  async resolveCustomEditor(document, panel) {
    try {
      const id = sessionIdOf(document.uri);
      if (id === undefined) await vscode.commands.executeCommand('vscode.openWith', document.uri, DEFAULT_EDITOR, panel.viewColumn);
      else await this.openSession(id);
    } finally {
      panel.dispose();
    }
  }

  async openSession(id) {
    const session = await this.find(id);
    if (session) await this.open(session);
    else notify.info(NOT_FOUND);
  }
}

module.exports = { SessionEditor, VIEW_TYPE };
