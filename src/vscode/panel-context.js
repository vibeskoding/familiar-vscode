'use strict';
// The editor the user was last in, for the context chips of the composer (FC-CMP-05, P2-075, P2-076). While the Familiar panel has focus
// the active text editor is undefined, so the last file editor that is still visible stands in for it. Only local files count.
const vscode = require('vscode');

const COALESCE_MS = 80;
/** How many files used in an editor are remembered for `@`, the last first: a list of habits, not of content. */
const RECENT_FILES = 200;

/** The setting `familiar.composer.<name>`, read on every use; on unless it is the boolean `false`. */
const enabled = (name) => vscode.workspace.getConfiguration('familiar').get(`composer.${name}`) !== false;

/** `{ path, start, end }` of `editor` (1-based lines; `start` and `end` undefined for an empty selection), or undefined for anything but a local file. O(1). */
function readEditor(editor) {
  if (!editor || !editor.document || editor.document.uri.scheme !== 'file') return undefined;
  const found = { path: editor.document.uri.fsPath };
  const sel = editor.selection;
  if (sel && !sel.isEmpty) {
    // A selection that ends at column 0 of a line does not hold a character of that line.
    const endLine = sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line - 1 : sel.end.line;
    found.start = sel.start.line + 1;
    found.end = endLine + 1;
  }
  return found;
}

class EditorContext {
  /** `listener()` is called, at most once per COALESCE_MS, when the file, the selection or one of the two settings changes. */
  constructor(listener) {
    this.listener = listener;
    this.last = undefined;
    this.recent = [];
    this.timer = undefined;
    this.subscriptions = [];
    const { window, workspace } = vscode;
    if (typeof window.onDidChangeActiveTextEditor === 'function') this.subscriptions.push(window.onDidChangeActiveTextEditor((e) => this.seen(e)));
    if (typeof window.onDidChangeTextEditorSelection === 'function') this.subscriptions.push(window.onDidChangeTextEditorSelection((e) => this.seen(e.textEditor)));
    if (typeof window.onDidChangeVisibleTextEditors === 'function') this.subscriptions.push(window.onDidChangeVisibleTextEditors(() => this.changed()));
    if (typeof workspace.onDidChangeConfiguration === 'function') {
      this.subscriptions.push(workspace.onDidChangeConfiguration((e) => (e.affectsConfiguration('familiar.composer') ? this.changed() : undefined)));
    }
    this.seen(window.activeTextEditor, false);
  }

  seen(editor, notify = true) {
    if (editor && editor.document && editor.document.uri.scheme === 'file') {
      this.last = editor;
      const file = editor.document.uri.fsPath;
      this.recent = [file, ...this.recent.filter((other) => other !== file)].slice(0, RECENT_FILES);
    }
    if (notify) this.changed();
  }

  /** The files `@` offers first: those used in an editor, the last first, then the other open tabs. O(files + tabs). */
  recentFiles() {
    const groups = (vscode.window.tabGroups && vscode.window.tabGroups.all) || [];
    const open = groups.flatMap((group) => group.tabs.map((tab) => tab.input && tab.input.uri)).filter((uri) => uri && uri.scheme === 'file').map((uri) => uri.fsPath);
    return [...new Set([...this.recent, ...open])];
  }

  changed() {
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.listener();
    }, COALESCE_MS);
  }

  /** The editor to describe, as `readEditor` gives it, or undefined when no file editor is visible. */
  current() {
    const visible = vscode.window.visibleTextEditors || [];
    const active = vscode.window.activeTextEditor;
    const editor = active && active.document && active.document.uri.scheme === 'file' ? active : this.last;
    return editor && (editor === active || visible.includes(editor)) ? readEditor(editor) : undefined;
  }

  /** `{ file, selection }`: which chips the settings allow. */
  allowed() {
    return { file: enabled('attachOpenFile'), selection: enabled('attachSelection') };
  }

  dispose() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    for (const s of this.subscriptions) s.dispose();
    this.subscriptions = [];
  }
}

module.exports = { EditorContext, readEditor };
