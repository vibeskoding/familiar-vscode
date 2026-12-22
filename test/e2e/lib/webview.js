'use strict';
// A webview of the window under test, read through DevTools: VS Code draws a webview in its own frame (a separate DevTools target), so the
// workbench connection of lib/cdp.js cannot see into it. `findWebview` lists the targets of the window, asks each whether it is a page
// that satisfies `test` (a function evaluated inside the target), and connects to the first that does. Only a real webview host gives
// a real `cspSource`, which is why this check exists at all: the unit tests build the page with a source of their own.
const { Cdp } = require('./cdp');
const { bounded, pause } = require('./wait');

const LIST_TIMEOUT_MS = 5000;
const OPEN_TIMEOUT_MS = 5000;
const POLL_MS = 300;
const WebSocketClient = globalThis.WebSocket || require('./websocket').WebSocket;

/** The DevTools targets of the window on `port`. */
async function targets(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
  return response.json();
}

/** A connection to one target. */
async function connect(webSocketDebuggerUrl) {
  const socket = new WebSocketClient(webSocketDebuggerUrl);
  await bounded('the webview DevTools socket to open', new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('cannot open the webview DevTools socket')), { once: true });
  }), OPEN_TIMEOUT_MS);
  return new Cdp(socket);
}

/**
 * The execution contexts of the frames of a target (VS Code draws the content of a webview in a frame inside the frame it lists, and a
 * context is the way to run code in that inner frame): enables `Runtime` and collects the contexts it announces.
 */
async function contextsOf(cdp) {
  const found = [];
  cdp.on('Runtime.executionContextCreated', (params) => found.push(params.context.id));
  await cdp.send('Runtime.enable');
  await pause(200);
  return found;
}

/** `fn(...args)` evaluated in context `contextId` of `cdp`; resolves its value, rejects on a page error. */
async function evaluateIn(cdp, contextId, fn, ...args) {
  const expression = `(${fn.toString()})(...${JSON.stringify(args)})`;
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, contextId, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(`page error: ${exceptionDetails.exception ? exceptionDetails.exception.description : exceptionDetails.text}`);
  return result.value;
}

/**
 * The webview page of the window on `port` for which `test()` (evaluated in it) is true; polls until `timeoutMs`. Resolves
 * `{ evaluate(fn, ...args), close() }` bound to that page's frame. Rejects with the targets it saw when none matched.
 */
async function findWebview(port, test, { timeoutMs = 30000 } = {}) {
  const end = Date.now() + timeoutMs;
  let seen = [];
  for (;;) {
    seen = [];
    for (const target of (await targets(port).catch(() => [])).filter((t) => t.webSocketDebuggerUrl && t.type !== 'service_worker' && /webview/.test(`${t.url} ${t.type}`))) {
      seen.push(`${target.type} ${String(target.url).slice(0, 60)}`);
      let cdp;
      try {
        cdp = await connect(target.webSocketDebuggerUrl);
        for (const contextId of await contextsOf(cdp)) {
          const matches = await evaluateIn(cdp, contextId, test).catch(() => false);
          if (matches) return { evaluate: (fn, ...args) => evaluateIn(cdp, contextId, fn, ...args), close: () => cdp.close() };
        }
      } catch {
        // A target that is gone, or not a page: not this one.
      }
      if (cdp) cdp.close();
    }
    if (Date.now() > end) throw new Error(`no webview matched; targets: ${seen.join(' | ')}`);
    await pause(POLL_MS);
  }
}

module.exports = { findWebview };
