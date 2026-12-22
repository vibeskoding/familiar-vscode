'use strict';
// Smoke test of the Familiar chat panel in a real VS Code build: open a session in the panel (the fake machine's transcript, the
// fake CLI) and read the rendered page over DevTools. The header, the transcript and the composer must be drawn, and the page
// must not show "could not load".
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it, before, beforeEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND } = require('../fixtures/data');
const session = require('../lib/session');
const { Transcript } = require('../../core/transcript-fixture');
const { Cdp } = require('../lib/cdp');
const { waitFor } = require('../lib/wait');

const WebSocketClient = globalThis.WebSocket || require('../lib/websocket').WebSocket;
const SESSION = BACKGROUND[1];
const PROMPT = 'Please check the billing totals';
const REPLY = 'The totals are **correct**.';
const WEBVIEW_URL = /vscode-webview:\/\//;

/** The DevTools targets of the window that belong to a webview page (the inner frame holds Familiar's document). */
async function webviewTargets() {
  const targets = await (await fetch(`http://127.0.0.1:${session.fixture.debugPort}/json/list`)).json();
  return targets.filter((t) => WEBVIEW_URL.test(t.url));
}

/**
 * Runs `fn` against the document of the webview's content frame (`#active-frame` inside the webview host page), where `document` is
 * that frame's; returns its JSON-able result, or undefined while the frame is not there yet.
 */
async function inFrame(cdp, fn) {
  const expression = `(function (document) { return document ? (${fn.toString()})() : undefined; })((document.getElementById('active-frame') || {}).contentDocument)`;
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception ? exceptionDetails.exception.description : exceptionDetails.text);
  return result.value;
}

/** Connects to the webview host page whose content frame has the panel's `#panel` element. */
async function connectPanel() {
  for (const target of await webviewTargets()) {
    const socket = new WebSocketClient(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('cannot open the target socket')), { once: true });
    });
    const cdp = new Cdp(socket);
    const has = await inFrame(cdp, () => Boolean(document.getElementById('panel'))).catch(() => false);
    if (has) return cdp;
    cdp.close();
  }
  return undefined;
}

/** Replaces the fixture's minimal transcript of SESSION with records in the shape the CLI writes (uuid chain), so the panel can read it. */
function writeRealTranscript() {
  const t = new Transcript();
  t.user(PROMPT);
  const tool = t.tool('Read', { file_path: '/w/billing.js' });
  t.result(tool.id, 'module.exports = {};');
  t.text(REPLY);
  const projects = path.join(session.fixture.configDir, 'projects');
  const file = fs.readdirSync(projects).map((d) => path.join(projects, d, `${SESSION.sessionId}.jsonl`)).find((f) => fs.existsSync(f));
  assert.ok(file, 'the fixture transcript of the session exists');
  fs.writeFileSync(file, t.text_());
}

/** What a failed lookup saw: the debug targets and the open tabs. */
async function lookupDiagnostics() {
  const all = await (await fetch(`http://127.0.0.1:${session.fixture.debugPort}/json/list`)).json();
  return { targets: all.map((t) => `${t.type} ${t.url.slice(0, 90)}`), tabs: vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label)) };
}

/** What the page shows: the header title, the transcript rows, the composer box, and any load error text. */
function snapshot() {
  const text = (el) => (el ? el.textContent.trim() : '');
  const composer = document.getElementById('composer-region');
  return {
    title: text(document.getElementById('title')),
    transcriptPresent: Boolean(document.getElementById('transcript')),
    transcriptText: text(document.getElementById('transcript')).slice(0, 400),
    transcriptRows: document.querySelectorAll('#transcript [data-id], #transcript .item, #transcript .row, #transcript [role="listitem"]').length,
    composerPresent: Boolean(composer),
    composerEditable: Boolean(composer && composer.querySelector('textarea, [contenteditable], [role="textbox"]')),
    couldNotLoad: /could not load/i.test(document.body.innerText),
    transcriptHtml: (document.getElementById('transcript') || { innerHTML: '' }).innerHTML.replace(/<svg[\s\S]*?<\/svg>/g, '').slice(0, 1200),
    bodyText: document.body.innerText.slice(0, 1500),
  };
}

describe('Familiar chat panel renders its header, transcript and composer', () => {
  let panel;
  before(() => session.open());
  // Start from the same fake machine whatever ran before: tabs of an earlier file would hide this panel's page.
  beforeEach(() => session.reset());
  after(() => {
    if (panel) panel.close();
    session.close();
  });

  it('opens a session in the panel and draws all three regions without "could not load"', async () => {
    writeRealTranscript();
    const cwd = path.join(session.fixture.work, SESSION.folder);
    await vscode.commands.executeCommand('familiar.openPanel', { session: { sessionId: SESSION.sessionId, name: SESSION.name, cwd } });
    panel = await waitFor('the panel page', async () => (await connectPanel()) || (await lookupDiagnostics()).tabs.length < 0, { timeoutMs: 20000 }).catch(async (error) => {
      throw new Error(`${error.message}; ${JSON.stringify(await lookupDiagnostics())}`);
    });
    const seen = await waitFor('the three regions to be drawn', async () => {
      const s = await inFrame(panel, snapshot);
      return s.title && s.transcriptPresent && s.composerPresent && s.transcriptText && s.bodyText.includes(PROMPT) ? s : undefined;
    }, { timeoutMs: 30000 }).catch(async (error) => {
      throw new Error(`${error.message}; page: ${JSON.stringify(await inFrame(panel, snapshot))}`);
    });
    console.log(`panel snapshot: ${JSON.stringify(seen)}`);
    assert.equal(seen.couldNotLoad, false, seen.bodyText);
    assert.ok(seen.title.includes(SESSION.name), `the header shows the session name: ${seen.title}`);
    assert.ok(seen.composerEditable, 'the composer has a text box');
    assert.ok(seen.bodyText.includes(PROMPT), 'the transcript shows the prompt');
    assert.ok(seen.bodyText.includes('correct'), 'the transcript shows the reply');
    assert.doesNotMatch(seen.bodyText, /Unsupported item/, 'no entry is drawn as unsupported');
  });
});
