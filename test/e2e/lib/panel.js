'use strict';
// The Familiar chat panel as the tests see it: a webview tab in the editor area, read and driven over DevTools. The workbench page cannot
// see inside a webview, but VS Code lists each webview frame as its own DevTools target (`type: iframe`, `vscode-webview://...`); its page
// holds one inner frame (`#active-frame`) with the panel's own document, which `inner()` runs a function in. Clicks and keys are events
// dispatched in that document (a script click, as the notice buttons of lib/workbench.js are pressed), not OS input, so a webview that is
// not focused still gets them; the real keyboard path of the composer is `keydown` on its text box, which is what `key()` sends.
const vscode = require('vscode');
const { Cdp, listTargets } = require('./cdp');
const { waitFor } = require('./wait');
const session = require('./session');

const VIEW_TYPE = 'familiar.panel';
const LOAD_MS = 30000;
/** How long the pointer follows an element that is still moving (a popover that fills) or is covered. */
const AIM_MS = 10000;

/** The panel tabs of the window (a tab of a session or a new session), `{ label, tab }`. */
function panelTabs() {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter((tab) => tab.input && typeof tab.input.viewType === 'string' && tab.input.viewType.endsWith(VIEW_TYPE))
    .map((tab) => ({ label: tab.label, tab }));
}

const cwdOf = (row) => `${session.fixture.work}/${row.folder || 'alpha'}`;

/** The session argument of `familiar.openPanel`: the same shape a tree row carries (`cwd` replaces the folder of the fixture row). */
const sessionArg = (row, cwd = cwdOf(row)) => ({ session: { sessionId: row.sessionId, name: row.name || row.title, cwd } });

class PanelPage {
  constructor(cdp, target) {
    this.cdp = cdp;
    this.target = target;
  }

  /**
   * Connects to the panel whose header title includes `title`, once its page has drawn its header, transcript and composer. Waits up to
   * LOAD_MS; every other webview target it looked at is closed again.
   */
  static async connect(title) {
    return waitFor(`the panel "${title}" to load`, async () => {
      const targets = (await listTargets(session.fixture.debugPort)).filter((t) => t.type === 'iframe' && /^vscode-webview:\/\/.+index\.html/.test(t.url));
      const seen = [];
      for (const target of targets) {
        const cdp = await Cdp.connectUrl(target.webSocketDebuggerUrl).catch(() => undefined);
        if (!cdp) continue;
        const page = new PanelPage(cdp, target);
        const head = await page.inner((d) => (d.getElementById('title') && d.getElementById('tx-rows') && d.getElementById('cmp-text') ? d.getElementById('title').textContent.trim() : null)).catch(() => null);
        seen.push(head);
        if (head !== null && head.includes(title)) return page;
        cdp.close();
      }
      throw new Error(`no loaded panel titled "${title}"; pages seen: ${JSON.stringify(seen)}`);
    }, { timeoutMs: LOAD_MS });
  }

  /** Opens the panel of `row` with the command and connects to it. `cwd` opens it for another folder than the fixture row's. */
  static async open(row, { title = row.name || row.title, cwd } = {}) {
    await vscode.commands.executeCommand('familiar.openPanel', sessionArg(row, cwd));
    return PanelPage.connect(title);
  }

  /** Runs `fn(document, window, ...args)` in the panel's own document; resolves its JSON-able result. */
  async inner(fn, ...args) {
    const expression = `(() => {
      const frame = document.getElementById('active-frame');
      const d = frame && frame.contentDocument;
      if (!d) return { __noFrame: true };
      return (${fn.toString()})(d, d.defaultView, ...${JSON.stringify(args)});
    })()`;
    const { result, exceptionDetails } = await this.cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(`panel page error: ${exceptionDetails.exception ? exceptionDetails.exception.description : exceptionDetails.text}`);
    if (result.value && result.value.__noFrame) throw new Error('the panel page has no inner frame yet');
    return result.value;
  }

  /** Waits until `fn(document, window, ...args)` returns something truthy, and resolves it. */
  wait(what, fn, ...args) {
    return waitFor(what, () => this.inner(fn, ...args));
  }

  /**
   * Waits until the composer takes keys: the page is revealed (`html[data-ready]`, set by core/panel-boot.js only once the document is parsed, so
   * every script at the end of the body has run and wired its listeners). The box exists as soon as the markup is parsed, before composer.js runs:
   * a key sent then reaches no listener and is lost (an `/exit` stayed in the box on try 41 of 50 on macOS).
   */
  composerReady(what = 'the composer') {
    return this.wait(what, (d) => Boolean(d.getElementById('cmp-text')) && d.documentElement.hasAttribute('data-ready'));
  }

  /**
   * Waits until no message of this tab waits for its transcript record (no pending bubble). A message still on its way when the test ends is
   * kept in Familiar's saved state, which reset() cannot clear: the next tab of the same session shows it again, and its queue may write it there
   * (a 130,000-character bubble from panel-idle covered the conversation of a panel-lifecycle test on Windows CI, 2026-12-25).
   */
  delivered(what = 'every message of the tab in its transcript') {
    return this.wait(what, (d) => !d.querySelector('.tx-item.pending'));
  }

  /** A script click on the first element matching `selector` (resolves false when there is none). */
  click(selector) {
    return this.inner((d, w, sel) => {
      const el = d.querySelector(sel);
      if (!el) return false;
      el.click();
      return true;
    }, selector);
  }

  /** Puts `text` in the composer's box as typing or pasting would (the `input` event the box listens to). */
  setText(text) {
    return this.inner((d, w, value) => {
      const el = d.getElementById('cmp-text');
      el.focus();
      Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(el, value);
      el.setSelectionRange(value.length, value.length);
      el.dispatchEvent(new w.Event('input', { bubbles: true }));
    }, text);
  }

  /**
   * A real pointer on the element: move onto it, look again where it is drawn, then press and release there once, so whatever covers it takes the click.
   * An element that moved before the pointer was on it is followed, as an eye does; nothing is pressed until the pointer is on it. Resolves whether it was
   * on top there (false, and no click, when it never was).
   */
  async pointer(selector) {
    // Until the boot layer is gone the page takes no pointer (core/panel-boot.js), although its scripts already answer: a person cannot click yet either.
    await this.wait('the page to be revealed', (d) => d.documentElement.hasAttribute('data-ready'));
    const at = await waitFor(`the pointer on ${selector}`, () => this.moveOnto(selector), { timeoutMs: AIM_MS }).catch(() => undefined);
    if (!at) return false;
    const click = { ...at, button: 'left', clickCount: 1 };
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...click });
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...click });
    return true;
  }

  /** Moves the pointer to the middle of the element; resolves the point when the element (or a child) is on top there afterwards, else undefined. */
  async moveOnto(selector) {
    const centre = await this.inner((d, w, sel) => {
      const el = d.querySelector(sel);
      if (!el) return null;
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, selector);
    if (!centre) return undefined;
    // The panel's document is a frame inside the webview's own page: its offset is added for the input event.
    const offset = await this.cdp.send('Runtime.evaluate', { expression: "(() => { const r = document.getElementById('active-frame').getBoundingClientRect(); return { x: r.left, y: r.top }; })()", returnByValue: true });
    const at = { x: centre.x + offset.result.value.x, y: centre.y + offset.result.value.y };
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    const top = await this.inner((d, w, sel, px, py) => {
      const hit = d.elementFromPoint(px, py);
      return Boolean(hit) && Boolean(hit.closest(sel));
    }, selector, centre.x, centre.y);
    return top ? at : undefined;
  }

  /** A `keydown` on the composer's box (`key` as `KeyboardEvent.key`). Resolves whether the page left it alone (not default-prevented). */
  key(key, { shift = false } = {}) {
    return this.inner((d, w, name, shiftKey) => {
      const el = d.getElementById('cmp-text');
      el.focus();
      const event = new w.KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, cancelable: true });
      return el.dispatchEvent(event);
    }, key, shift);
  }

  /**
   * A real key press in the composer's box (a trusted `Input.dispatchKeyEvent`, so the browser's own default action runs: a Backspace
   * deletes the character before the caret). `key()` sends only the `keydown` event, which has no default action.
   */
  async press(key, { code = key, keyCode } = {}) {
    await this.inner((d) => d.getElementById('cmp-text').focus());
    const event = { key, code, windowsVirtualKeyCode: keyCode };
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event });
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  }

  /** The drawn transcript items: `{ k, i, text }` in order. */
  items() {
    return this.inner((d) => [...d.querySelectorAll('#tx-rows .tx-item')].map((el) => ({ k: el.dataset.k, i: el.dataset.i, text: el.innerText.trim() })));
  }

  /** Visible text of the whole page (for absence checks such as "could not load"). */
  pageText() {
    return this.inner((d) => d.body.innerText);
  }

  /** Screenshot of the webview target, saved in the run folder under `name`. */
  async screenshot(name) {
    const fs = require('fs');
    const path = require('path');
    const { data } = await this.cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(session.fixture.root, `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`), Buffer.from(data, 'base64'));
  }

  close() {
    this.cdp.close();
  }
}

/** The panel tabs of the window as their labels. */
const tabLabels = () => panelTabs().map((t) => t.label);

/** Closes every panel tab (the session behind each keeps running: a panel never owns it). */
async function closePanels() {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

module.exports = { PanelPage, panelTabs, tabLabels, closePanels, sessionArg, cwdOf, VIEW_TYPE };
