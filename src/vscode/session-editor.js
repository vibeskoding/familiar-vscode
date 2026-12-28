'use strict';
// A session row dragged to the editor area of another window. The rows carry a URI (active-session.js), and VS Code puts it in the data of a
// drag: in the row's own window a drop there does nothing, but another window opens the URI, and would show an error tab because nothing can
// read it. This read-only custom editor is what it finds instead: it opens the session as a click on the row does, and its own tab goes.
const vscode = require('vscode');
const { sessionIdOf } = require('./active-session');

/** The editor's id; package.json (`customEditors`) names it for the URIs of session rows. */
const VIEW_TYPE = 'familiar.sessionRow';

class SessionEditor {
  /** `data` (the views' data: the rows a drag can start from) and `open(session)` (what a click on the row runs). */
  constructor({ data, open }) {
    this.data = data;
    this.open = open;
  }

  register() {
    return vscode.window.registerCustomEditorProvider(VIEW_TYPE, this);
  }

  openCustomDocument(uri) {
    return { uri, dispose() {} };
  }

  /** The session opens first, so that it takes the place of this tab, also in a group the drop made. O(rows). */
  async resolveCustomEditor(document, panel) {
    const id = sessionIdOf(document.uri);
    const session = id && [...this.data.visible(), ...this.data.projects].find((s) => s.sessionId === id);
    try {
      if (session) await this.open(session);
    } finally {
      panel.dispose();
    }
  }
}

module.exports = { SessionEditor, VIEW_TYPE };
