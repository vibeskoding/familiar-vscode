'use strict';
// A minimal Chrome DevTools Protocol client (Node's global fetch and WebSocket, no dependency; lib/websocket.js stands in for
// a Node without the global WebSocket) for the VS Code window under test. The extension API cannot read what a tree view shows, so the tests read the rendered workbench instead.
const { bounded, pause } = require('./wait');
// Node 22 and later have a global WebSocket; the extension host of VS Code 1.94 runs Node 20, which has none.
const WebSocketClient = globalThis.WebSocket || require('./websocket').WebSocket;

const CONNECT_TIMEOUT_MS = 30000;
const RETRY_MS = 250;
const CALL_TIMEOUT_MS = 15000;
const HTTP_TIMEOUT_MS = 5000;
const OPEN_TIMEOUT_MS = 10000;

/** The workbench page of the window listening on `port`, waited for until `timeoutMs`. */
async function findWorkbench(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) })).json();
      const page = targets.find((t) => t.type === 'page' && /workbench/.test(t.url));
      if (page) return page;
    } catch {
      // The debug port is not listening yet.
    }
    if (Date.now() > deadline) throw new Error(`no VS Code workbench page on debug port ${port}`);
    await pause(RETRY_MS);
  }
}

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    socket.addEventListener('message', (event) => this.onMessage(JSON.parse(event.data)));
    // Settles when the page goes away (a window reload closes its DevTools socket).
    this.closed = new Promise((resolve) => socket.addEventListener('close', resolve, { once: true }));
    socket.addEventListener('close', () => this.rejectAll(new Error('DevTools connection closed')));
  }

  /** Connects to the workbench page of the window on `port`. */
  static async connect(port, timeoutMs = CONNECT_TIMEOUT_MS) {
    const page = await findWorkbench(port, timeoutMs);
    return Cdp.connectUrl(page.webSocketDebuggerUrl);
  }

  /** Connects to any DevTools target by its WebSocket URL (a webview's frame, for example). */
  static async connectUrl(url) {
    const socket = new WebSocketClient(url);
    await bounded('the DevTools socket to open', new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('cannot open the DevTools socket')), { once: true });
    }), OPEN_TIMEOUT_MS);
    return new Cdp(socket);
  }

  /** Calls `fn(params)` for every protocol event `method` (after `Runtime.enable`, the contexts of the page's frames, for example). */
  on(method, fn) {
    if (!this.listeners) this.listeners = new Map();
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  onMessage(message) {
    if (message.method && this.listeners && this.listeners.has(message.method)) {
      for (const fn of this.listeners.get(message.method)) fn(message.params);
      return;
    }
    const call = this.pending.get(message.id);
    if (!call) return;
    this.pending.delete(message.id);
    clearTimeout(call.timer);
    if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`));
    else call.resolve(message.result);
  }

  rejectAll(error) {
    for (const call of this.pending.values()) {
      clearTimeout(call.timer);
      call.reject(error);
    }
    this.pending.clear();
  }

  /** One protocol call; rejects after 15 s. */
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Runs `fn(...args)` in the page and returns its JSON-able result. */
  async evaluate(fn, ...args) {
    const expression = `(${fn.toString()})(...${JSON.stringify(args)})`;
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(`page error: ${exceptionDetails.exception ? exceptionDetails.exception.description : exceptionDetails.text}`);
    return result.value;
  }

  /** Types `text` into the focused element, as a user would paste it. */
  insertText(text) {
    return this.send('Input.insertText', { text });
  }

  /**
   * Presses and releases one key (a `key` such as `Enter` or `ArrowDown`, with its Windows virtual key code). Both events are sent before
   * either is answered, so the key-up goes where the key-down went: Enter in a quick pick can move the focus into a webview, and DevTools
   * never answers a key event whose webview is hidden before it has handled it (CI 2026-12-23, "Input.dispatchKeyEvent timed out").
   */
  async press(key, code) {
    const base = { key, code: key, windowsVirtualKeyCode: code };
    await Promise.all(['rawKeyDown', 'keyUp'].map((type) => this.send('Input.dispatchKeyEvent', { type, ...base })));
  }

  /** One left click at viewport point (`x`, `y`), as a mouse does: move, press, release. */
  async click(x, y) {
    const at = { x, y, button: 'left', clickCount: 1 };
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
  }

  close() {
    this.socket.close();
  }
}

/** The DevTools targets of the window on `port`: `{ type, url, title, webSocketDebuggerUrl }`. */
async function listTargets(port) {
  return (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) })).json();
}

module.exports = { Cdp, listTargets };
