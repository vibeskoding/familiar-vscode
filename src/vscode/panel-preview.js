'use strict';
// The preview panel (an editor tab beside the chat): a fenced block of a reply (`preview.open` from the chat page's Full view, then
// `preview.update` when its source changes) or a file a transcript names, drawn by the chat page's own formats with zoom, pan, fit, Show
// source and Copy. One tab is reused. A file is read here (the page never names a path) and watched while it is on show, so the preview
// follows it. A format that is source only, a binary file and anything no format claims is not previewed. Content is untrusted: the page
// runs the policy of the chat page (core/render-csp.js) and this host takes only `ready`, `copy` and `edit` from it.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const panelCopy = require('../core/panel-copy');
const { renderCsp } = require('../core/render-csp');
const { viewerHtml } = require('../core/diagram-viewer');
const { isSourceOnly, restoredState, blockTitle } = require('../core/preview-viewer');
const { cleanTitle } = require('../core/panel-protocol');
const { formatFor } = require('../webview/renderers/registry');
const { HEAD_CHARS } = require('../webview/renderers/detect');

const VIEW_TYPE = 'familiar.preview';
const NONCE_BYTES = 18;
const MEDIA_DIR = ['media', 'panel'];
const WEBVIEW_DIR = ['dist', 'webview'];
/** A save is often several file events; the file is read once after they stop. */
const RELOAD_MS = 100;
const NOOP = () => {};

/** True when a format of the chat page draws this input. O(formats). */
const drawable = (input) => {
  const found = formatFor(input);
  return Boolean(found && found.format.preview && found.format.trust !== 'never');
};

/** The first HEAD_CHARS bytes of `file`, one character each. */
async function headOf(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_CHARS), 0, HEAD_CHARS, 0);
    return buffer.toString('latin1', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Throws unless `file` is a regular file: a pipe or a device put where the file was would never end. */
async function assertFile(file) {
  if (!(await fs.promises.stat(file)).isFile()) throw new Error('not a file');
}

/** The text of a file without a byte order mark. O(size). */
async function textOf(file) {
  await assertFile(file);
  return (await fs.promises.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
}

class PreviewPanel {
  /** `extensionPath` is the folder of the extension; `openEditor(file)` opens a file in the editor; `copy` and `watch` are test seams. */
  constructor({ extensionPath, openEditor, copy = (text) => vscode.env.clipboard.writeText(text), watch = fs.watch, reloadMs = RELOAD_MS }) {
    this.extensionPath = extensionPath;
    this.openEditor = openEditor;
    this.copy = copy;
    this.watch = watch;
    this.reloadMs = reloadMs;
    this.panel = undefined;
    this.ready = false;
    this.current = undefined;
    this.listeners = [];
    this.watcher = undefined;
    this.timer = undefined;
  }

  /** Handle the chat page's `preview.*`. A block is named by its chat tab and its place there. */
  register(router) {
    router.on('preview.open', (entry, msg) => this.showBlock(`${entry.key}|${msg.key}`, msg));
    router.on('preview.update', (entry, msg) => this.updateBlock(`${entry.key}|${msg.key}`, msg.source));
    return this;
  }

  /** The serializer that brings a restored tab back. */
  serialize() {
    return vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, { deserializeWebviewPanel: (panel, state) => this.revive(panel, state) });
  }

  /** Show a block. False, and nothing opens or changes, when no format draws it. */
  showBlock(id, { lang, source, title }) {
    if (!drawable({ lang, head: source })) return false;
    return this.show({ id, lang, source, name: '', title: title || blockTitle(lang, source, panelCopy.copy) });
  }

  updateBlock(id, source) {
    if (!this.current || this.current.id !== id || !drawable({ lang: this.current.lang, head: source })) return false;
    this.current.source = source;
    this.send();
    return true;
  }

  /** Show `file` (an absolute path that was checked to be a file). Resolves false when it is not one to draw: the caller opens it in the editor. */
  async openFile(file) {
    const content = await this.read(file);
    return content !== undefined && this.show(content);
  }

  async read(file) {
    const name = path.basename(file);
    if (isSourceOnly(name)) return undefined;
    try {
      await assertFile(file);
      const head = await headOf(file);
      if (head.includes('\0') || !drawable({ name, head })) return undefined;
      return { id: file, file, name, lang: '', source: await textOf(file), title: cleanTitle(name, name) };
    } catch {
      return undefined;
    }
  }

  /** Put `content` on show, in the tab there is or in a new one (`panel` is a restored tab). */
  show(content, panel) {
    this.current = content;
    this.follow(content.file);
    if (this.panel && !panel) {
      this.panel.title = content.title;
      this.panel.reveal(undefined, false);
      this.send();
      return true;
    }
    return this.attach(panel || this.create(content.title), content.title);
  }

  options() {
    return { enableScripts: true, localResourceRoots: [MEDIA_DIR, WEBVIEW_DIR].map((dir) => vscode.Uri.file(path.join(this.extensionPath, ...dir))) };
  }

  create(title) {
    // The drawing of a large source is expensive to rebuild: it keeps its zoom and position while its tab is in the background.
    return vscode.window.createWebviewPanel(VIEW_TYPE, title, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, { ...this.options(), retainContextWhenHidden: true });
  }

  attach(panel, title) {
    this.panel = panel;
    this.ready = false;
    panel.title = title;
    this.listeners.push(panel.webview.onDidReceiveMessage((msg) => this.onMessage(msg)), panel.onDidDispose(() => this.closed()));
    try {
      panel.webview.options = this.options();
      panel.webview.html = this.html(panel, title);
    } catch (e) {
      console.error('Familiar preview panel could not load:', e && e.message);
      panel.dispose();
      return false;
    }
    return true;
  }

  html(panel, title) {
    const uri = (dir, file) => panel.webview.asWebviewUri(vscode.Uri.file(path.join(this.extensionPath, ...dir, file))).toString();
    return viewerHtml({
      cspSource: panel.webview.cspSource, nonce: crypto.randomBytes(NONCE_BYTES).toString('hex'), title, copy: panelCopy.previewCopy(), csp: renderCsp(),
      scriptUri: uri(WEBVIEW_DIR, 'preview.js'), styleUri: uri(MEDIA_DIR, 'diagram-viewer.css'), extraStyleUris: [uri(WEBVIEW_DIR, 'renderers.css')],
      assetBase: uri(WEBVIEW_DIR, ''),
    });
  }

  /** A restored tab: its state is checked again and a file is read again. */
  async revive(panel, state) {
    const saved = restoredState(state);
    if (this.panel || !saved) {
      panel.dispose();
      return;
    }
    const content = saved.file ? await this.read(saved.file) : drawable({ lang: saved.lang, head: saved.source }) && { id: 'restored', name: '', ...saved };
    if (!content || this.panel) panel.dispose();
    else this.show(content, panel);
  }

  /** `ready` from the page, `copy` and `edit`; anything else is dropped. */
  onMessage(msg) {
    if (!msg || typeof msg !== 'object' || !this.current) return;
    if (msg.type === 'ready') {
      this.ready = true;
      this.send();
    } else if (msg.type === 'copy') {
      Promise.resolve(this.copy(this.current.source)).catch(NOOP);
    } else if (msg.type === 'edit' && this.current.file) {
      Promise.resolve(this.openEditor(this.current.file)).catch(NOOP);
    }
  }

  send() {
    if (!this.current) return;
    const { id, lang, name, source, file, title } = this.current;
    this.post({ type: 'show', id, lang, name, source, title, ...(file ? { file } : {}) });
  }

  /** A page that is not ready yet gets the content on its `ready`. */
  post(message) {
    if (this.panel && this.ready) Promise.resolve(this.panel.webview.postMessage(message)).catch(NOOP);
  }

  /** Watch the folder of `file` (a save that renames a new file over the old one keeps being seen), or nothing for a block. */
  follow(file) {
    this.unfollow();
    if (!file) return;
    const name = path.basename(file);
    try {
      this.watcher = this.watch(path.dirname(file), { persistent: false }, (_event, changed) => {
        if (changed && changed.toString() !== name) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.reload(file).catch(NOOP), this.reloadMs);
      });
      this.watcher.on('error', NOOP);
    } catch {
      // A folder that cannot be watched: the preview shows the file as it was opened.
    }
  }

  unfollow() {
    clearTimeout(this.timer);
    if (this.watcher) this.watcher.close();
    this.watcher = undefined;
  }

  /** Read the file on show again and send it (the page redraws only a changed text); a file that cannot be read is said to be gone. */
  async reload(file) {
    let source;
    try {
      source = await textOf(file);
    } catch {
      if (this.current && this.current.file === file) this.post({ type: 'gone' });
      return;
    }
    if (!this.current || this.current.file !== file) return;
    this.current.source = source;
    this.send();
  }

  closed() {
    this.unfollow();
    for (const listener of this.listeners) listener.dispose();
    this.listeners = [];
    this.panel = undefined;
    this.ready = false;
    this.current = undefined;
  }

  dispose() {
    const panel = this.panel;
    this.closed();
    if (panel) panel.dispose();
  }
}

module.exports = { PreviewPanel, VIEW_TYPE };
