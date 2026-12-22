'use strict';
// The separate image viewer (an editor tab beside the chat), the same kind of panel as the diagram viewer: one tab is reused for every picture
// (its content and title are replaced and it is revealed in the column it already has). Why a tab and not a modal in the chat: the chat
// panel is a narrow side bar (320 px and up), where a picture cannot be zoomed or panned in any useful size, and a modal would cover the
// transcript and the box; a tab has the editor's room, keeps its zoom while hidden, and is the one pattern the diagram viewer already set.
// The chat page names a picture by numbers (item and position) or by an attachment id; THIS host reads the bytes (`load(n)`, any size),
// builds the `data:` address and sends it, so the page never needs a path and no `blob:` or remote address is involved. Previous and Next
// ask the host for another position of the same message. Esc closes the tab and the host gives the focus back to the chat panel.
const crypto = require('crypto');
const path = require('path');
const vscode = require('vscode');
const panelCopy = require('../core/panel-copy');
const { viewerHtml } = require('../core/diagram-viewer');
const { pictureUrl, isPosition } = require('../core/image-viewer');

const VIEW_TYPE = 'familiar.image';
const NONCE_BYTES = 18;
const MEDIA_DIR = ['media', 'panel'];
const WEBVIEW_DIR = ['dist', 'webview'];
const NOOP = () => {};

class ImageViewer {
  /** `extensionPath` is the folder of the extension. */
  constructor({ extensionPath }) {
    this.extensionPath = extensionPath;
    this.panel = undefined;
    this.ready = false;
    this.current = undefined;
    this.listeners = [];
    this.seq = 0;
  }

  /**
   * Show picture `n` (1-based) of a message of `count` pictures. `load(n)` resolves `{ mime, data }` (base64) or undefined when the picture is gone;
   * `back()` gives the focus back to the chat. Resolves false, and opens nothing, for a bad position.
   */
  open({ n, count, load, back = NOOP, owner }) {
    if (!isPosition(n, count) || typeof load !== 'function') return false;
    this.current = { n, count, load, back, owner };
    const title = this.title();
    if (this.panel) {
      this.panel.title = title;
      this.panel.reveal(undefined, false);
      this.show().catch(NOOP);
      return true;
    }
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, title, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [MEDIA_DIR, WEBVIEW_DIR].map((dir) => vscode.Uri.file(path.join(this.extensionPath, ...dir))),
    });
    this.panel = panel;
    this.ready = false;
    this.listeners.push(panel.webview.onDidReceiveMessage((msg) => this.onMessage(msg)), panel.onDidDispose(() => this.closed()));
    try {
      panel.webview.html = this.html(panel, title);
    } catch (e) {
      console.error('Familiar image panel could not load:', e && e.message);
      panel.dispose();
      return false;
    }
    return true;
  }

  /** Close the viewer when what it shows belongs to session `sessionId`. */
  closeOf(sessionId) {
    if (this.current && this.current.owner === sessionId) this.dispose();
  }

  title() {
    const { n, count } = this.current;
    return count > 1 ? panelCopy.copy('imv.title', { n, count }) : panelCopy.copy('imv.title.one');
  }

  html(panel, title) {
    const uri = (dir, file) => panel.webview.asWebviewUri(vscode.Uri.file(path.join(this.extensionPath, ...dir, file))).toString();
    return viewerHtml({
      cspSource: panel.webview.cspSource, nonce: crypto.randomBytes(NONCE_BYTES).toString('hex'),
      scriptUri: uri(WEBVIEW_DIR, 'image-viewer.js'), styleUri: uri(MEDIA_DIR, 'diagram-viewer.css'), title, copy: panelCopy.imageViewerCopy(),
    });
  }

  /** `ready` from the page, `go` to another position of the same message, `close` for Esc; anything else is dropped. */
  onMessage(msg) {
    if (!msg || typeof msg !== 'object' || !this.current) return;
    if (msg.type === 'ready') {
      this.ready = true;
      this.show().catch(NOOP);
    } else if (msg.type === 'go' && isPosition(msg.n, this.current.count)) {
      this.current.n = msg.n;
      if (this.panel) this.panel.title = this.title();
      this.show().catch(NOOP);
    } else if (msg.type === 'close') {
      const { back } = this.current;
      this.dispose();
      Promise.resolve(back()).catch(NOOP);
    }
  }

  /** Read the picture on show and send it, or `missing` when it is gone; an answer that arrives after another position was asked for is dropped. */
  async show() {
    if (!this.panel || !this.ready || !this.current) return;
    this.seq += 1;
    const mine = this.seq;
    const { n, count, load } = this.current;
    await this.post({ type: 'loading', n, count });
    const found = await Promise.resolve(load(n)).catch(() => undefined);
    if (mine !== this.seq || !this.panel) return;
    const url = found ? pictureUrl(found.mime, found.data) : undefined;
    await this.post(url ? { type: 'show', n, count, url } : { type: 'show', n, count, missing: true });
  }

  post(message) {
    return Promise.resolve(this.panel && this.panel.webview.postMessage(message)).catch(NOOP);
  }

  closed() {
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

module.exports = { ImageViewer, VIEW_TYPE };
