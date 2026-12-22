'use strict';
// The separate diagram panel (an editor tab beside the chat): the chat page's Expand button posts `diagram.open` with the drawing (a
// `data:` URL) and the source. One tab is reused for every diagram (its content and title are replaced and the tab is revealed in the
// column it already has); a first one opens beside the active tab. The page is `core/diagram-viewer.js`: the drawing is an `<img>`, so
// no script of a diagram runs, and its policy is the chat page's. The host keeps the source of the diagram on show, so the page's Copy
// asks for it with no text of its own to send. Everything that comes from the chat page is checked here again; a bad payload opens nothing.
const crypto = require('crypto');
const path = require('path');
const vscode = require('vscode');
const panelCopy = require('../core/panel-copy');
const { isDiagramUrl, diagramTitle, viewerHtml } = require('../core/diagram-viewer');

const VIEW_TYPE = 'familiar.diagram';
const NONCE_BYTES = 18;
const MEDIA_DIR = ['media', 'panel'];
const WEBVIEW_DIR = ['dist', 'webview'];
const NOOP = () => {};

class DiagramViewer {
  /** `extensionPath` is the folder of the extension. `copy(text)` is a test seam for the clipboard. */
  constructor({ extensionPath, copy = (text) => vscode.env.clipboard.writeText(text) }) {
    this.extensionPath = extensionPath;
    this.copy = copy;
    this.panel = undefined;
    this.ready = false;
    this.current = undefined;
    this.listeners = [];
  }

  /** Handle the chat page's `diagram.open`; the container disposes this object. */
  register(router) {
    router.on('diagram.open', (entry, msg) => this.show(msg, entry.state.sessionId));
    return this;
  }

  /** Show `{ url, source }`. False, and nothing opens or changes, when the drawing is not one the chat page makes. */
  show({ url, source }, owner) {
    if (!isDiagramUrl(url) || typeof source !== 'string') return false;
    this.current = { url, source, owner };
    const title = diagramTitle(source, (key) => panelCopy.copy(key));
    if (this.panel) {
      this.panel.title = title;
      this.panel.reveal(undefined, false);
      this.send();
      return true;
    }
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, title, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }, {
      enableScripts: true,
      // The page of a large diagram is expensive to rebuild: it keeps its zoom and position while its tab is in the background.
      retainContextWhenHidden: true,
      localResourceRoots: [MEDIA_DIR, WEBVIEW_DIR].map((dir) => vscode.Uri.file(path.join(this.extensionPath, ...dir))),
    });
    this.panel = panel;
    this.ready = false;
    this.listeners.push(
      panel.webview.onDidReceiveMessage((msg) => this.onMessage(msg)),
      panel.onDidDispose(() => this.closed()),
    );
    try {
      panel.webview.html = this.html(panel, title);
    } catch (e) {
      console.error('Familiar diagram panel could not load:', e && e.message);
      panel.dispose();
      return false;
    }
    return true;
  }

  /** Close the viewer when what it shows belongs to session `sessionId`. */
  closeOf(sessionId) {
    if (this.current && this.current.owner === sessionId) this.dispose();
  }

  html(panel, title) {
    const uri = (dir, file) => panel.webview.asWebviewUri(vscode.Uri.file(path.join(this.extensionPath, ...dir, file))).toString();
    return viewerHtml({
      cspSource: panel.webview.cspSource, nonce: crypto.randomBytes(NONCE_BYTES).toString('hex'),
      scriptUri: uri(WEBVIEW_DIR, 'diagram-viewer.js'), styleUri: uri(MEDIA_DIR, 'diagram-viewer.css'), title,
    });
  }

  /** The page asks for the diagram when it is ready (`ready`) and for the source on Copy (`copy`); anything else is dropped. */
  onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ready') {
      this.ready = true;
      this.send();
    } else if (msg.type === 'copy' && this.current) {
      Promise.resolve(this.copy(this.current.source)).catch(NOOP);
    }
  }

  /** Give the page the diagram on show (once the page is ready; a page that is not ready yet gets it on its `ready`). */
  send() {
    if (!this.panel || !this.ready || !this.current) return;
    Promise.resolve(this.panel.webview.postMessage({ type: 'show', url: this.current.url, source: this.current.source })).catch(NOOP);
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

module.exports = { DiagramViewer, VIEW_TYPE };
