'use strict';
// The diffs of the files a session edited (epic E6): a click on an Edit, MultiEdit or Write row opens Visual Studio Code's own diff
// editor, and a list of the session's edited files opens the diff of each file. Both sides are read-only virtual documents of the
// `familiar-diff:` scheme that this module serves from memory; a document is never read from a path in its address and never written.
// What the sides hold is rebuilt from the transcript's tool calls (core/diffrebuild). The page sends only a tool call id: the host owns
// the transcript path, the session folder and the roots a file may be read from.
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { ids, host } = require('../core');
const diffrebuild = require('../core/diffrebuild');
const panelCopy = require('../core/panel-copy');
const panelTrust = require('../core/panel-trust');
const sources = require('../core/sources');
const { forNotice, sanitizeError } = require('../core/text');
const notify = require('./notify');

const SCHEME = 'familiar-diff';
const DIFF_COMMAND = 'vscode.diff';
const LABEL_ESCAPE = /\$\(/g;

/**
 * Serves the text of virtual documents held in memory, by a random key in the address. Read-only: it has no write path. A document stays
 * until its editor closes (`release`), so an open diff never loses its text; the text is the user's own file content, held once per side.
 */
class DiffStore {
  constructor() {
    this.docs = new Map();
    this.counter = 0;
  }

  /** Keep `text`; resolves its key. O(1). */
  put(text) {
    this.counter += 1;
    const key = `${Date.now().toString(36)}-${this.counter.toString(36)}`;
    this.docs.set(key, text);
    return key;
  }

  keyOf(uri) {
    return new URLSearchParams(uri.query).get('k');
  }

  /** The text for an address made by `uriOf`; an address with an unknown key is empty. */
  provideTextDocumentContent(uri) {
    const key = this.keyOf(uri);
    return key !== null && this.docs.has(key) ? this.docs.get(key) : '';
  }

  /** Forget the document of `uri` (its editor closed). */
  release(uri) {
    const key = this.keyOf(uri);
    if (key !== null) this.docs.delete(key);
  }

  uriOf(key, file) {
    return vscode.Uri.file(file).with({ scheme: SCHEME, query: new URLSearchParams({ k: key }).toString() });
  }

  clear() {
    this.docs.clear();
  }
}

const plainLabel = (label) => label.replace(LABEL_ESCAPE, '\\$(');

class PanelDiffs {
  /**
   * `trustOf(cwd)` (panel-trust verdict). Test seams: `transcriptFile(entry)` (default: the session's file under the Claude config folder),
   * `addedDirs(entry)` (folders added to the session, default none), `readDisk` (`diffrebuild.readInside`), `store`.
   */
  constructor({
    trustOf, configDir = () => host.configDir(), transcriptFile, addedDirs = () => [], readDisk = diffrebuild.readInside, store = new DiffStore(),
  }) {
    this.trustOf = trustOf;
    this.transcriptFile = transcriptFile || ((entry) => sources.transcriptOf(entry.state.sessionId, entry.state.cwd, configDir()));
    this.addedDirs = addedDirs;
    this.readDisk = readDisk;
    this.store = store;
    // The plan of an entry's transcript with the file's size and time it was read at: read again only when the file changed.
    this.plans = new WeakMap();
    this.busy = new WeakSet();
  }

  /** The disposables to subscribe: the provider of the `familiar-diff:` scheme. */
  register() {
    return [
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, this.store),
      vscode.workspace.onDidCloseTextDocument((doc) => { if (doc.uri.scheme === SCHEME) this.store.release(doc.uri); }),
      { dispose: () => this.store.clear() },
    ];
  }

  /** Add the page's two messages to `router`. */
  handlers(router) {
    return router
      .on('transcript.openDiff', (entry, msg) => this.guarded(entry, () => this.openCall(entry, msg.id)))
      .on('changes.files', (entry) => this.guarded(entry, () => this.pickFile(entry)));
  }

  /** One action at a time per panel (a double click opens one diff); a failure shows one fixed notice. */
  async guarded(entry, action) {
    if (this.busy.has(entry)) return;
    this.busy.add(entry);
    try {
      await action();
    } catch (error) {
      notify.error(panelCopy.copy('diff.error', { reason: forNotice(sanitizeError(error)) || (error && error.name) || 'Error' }));
    } finally {
      this.busy.delete(entry);
    }
  }

  /** The folders a file of this session may be read from: its own folder and the folders added to it. */
  rootsOf(entry) {
    const cwd = entry.state.cwd;
    return [cwd, ...this.addedDirs(entry)].filter((d) => ids.isAbsolutePath(d));
  }

  /** The plan of the session's changes, read again when the transcript's size or time changed. Undefined when there is no transcript. */
  async planOf(entry) {
    const file = this.transcriptFile(entry);
    if (!file) return undefined;
    const st = await fs.promises.lstat(file).catch(() => undefined);
    if (!st || !st.isFile()) return undefined;
    const sig = `${st.size}:${st.mtimeMs}`;
    const known = this.plans.get(entry);
    if (known && known.sig === sig) return known.planned;
    const scan = await diffrebuild.scanTranscript(file);
    const planned = diffrebuild.plan(scan, { cwd: entry.state.cwd, roots: this.rootsOf(entry) });
    this.plans.set(entry, { sig, planned });
    return planned;
  }

  /** The disk reader for an entry: only inside its roots, and not in Restricted Mode or outside the open folders. */
  diskFor(entry) {
    const trusted = this.trustOf(entry.state.cwd) === panelTrust.TRUSTED;
    return trusted ? (file) => this.readDisk(file, this.rootsOf(entry)) : () => undefined;
  }

  /** Open the diff of the tool call `id`. */
  async openCall(entry, id) {
    const planned = await this.planOf(entry);
    const diff = planned ? await diffrebuild.diffOfCall(planned, id, { readDisk: this.diskFor(entry) }) : undefined;
    if (!diff) {
      notify.info(panelCopy.copy('diff.none'));
      return;
    }
    await this.show(diff, diff.mode === 'full' ? 'diff.tab.edit' : 'diff.tab.snippet');
  }

  /** A quick pick of the files the session edited; the choice opens the diff of the whole session for that file. */
  async pickFile(entry) {
    const planned = await this.planOf(entry);
    const files = planned ? diffrebuild.listFiles(planned) : [];
    if (files.length === 0) {
      notify.info(panelCopy.copy('diff.files.none'));
      return;
    }
    const cwd = entry.state.cwd;
    const items = files.map((f) => ({
      label: plainLabel(f.name),
      description: `${f.status} \u00b7 ${plainLabel(ids.isAbsolutePath(cwd) && ids.isInside(path.dirname(f.path), cwd) ? path.relative(cwd, path.dirname(f.path)) || '.' : path.dirname(f.path))}`,
      file: f,
    }));
    const picked = await vscode.window.showQuickPick(items, { title: panelCopy.copy('diff.files.title', { n: files.length }), matchOnDescription: true });
    if (!picked) return;
    const group = planned.files.get(picked.file.path);
    if (!group) return;
    const diff = await diffrebuild.diffOfFile(planned, group, { readDisk: this.diskFor(entry) });
    if (!diff) {
      notify.info(panelCopy.copy('diff.none'));
      return;
    }
    await this.show(diff, diff.mode === 'full' ? 'diff.tab.file' : 'diff.tab.snippet');
  }

  /** Put both sides in the store and open the editor; a failure to open frees both. */
  async show(diff, titleKey) {
    const keys = [this.store.put(diff.before), this.store.put(diff.after)];
    const [left, right] = keys.map((k) => this.store.uriOf(k, diff.file));
    const title = panelCopy.copy(titleKey, { file: path.basename(diff.file) });
    try {
      await vscode.commands.executeCommand(DIFF_COMMAND, left, right, title, { preview: true });
    } catch (error) {
      this.store.release(left);
      this.store.release(right);
      throw error;
    }
  }
}

module.exports = { SCHEME, DIFF_COMMAND, DiffStore, PanelDiffs };
