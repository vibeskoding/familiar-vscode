'use strict';
// The approval cards of the Familiar chat panel (epic E5; contract CRD, FC-CRD-01, 07, 09): a session the panel started runs the approval
// hook, which leaves a request file in the shared spool folder and waits for a decision file. The test plays the hook: it writes the
// request the hook would write (the raw stdin of a PermissionRequest hook) into the spool folder the session's settings name, and reads the
// decision file the extension writes back. Since feat/e5b-keys (4a45dbc) the folder is ONE shared folder (`<storage>/hook/spool/shared`) and a
// decision file is `signature, line break, decision JSON`, signed by the host over the request id, the SHA-256 of the request bytes and the
// decision: the test checks that signature with the public key the hook is given (src/core/spool-auth.js), so a decision that is not
// signed for these exact bytes fails here. Nothing real runs: no `claude`, no hook program.
// Skipped with its reason until epic E5 is in the build (lib/features.js). The spool layout is the one of that epic's `hook-protocol.js`
// (lease, req/<id>.json, dec/<id>); the card texts are its `card-copy.js` (contract copy catalogue 0.3). Both are the place to fix when the
// epic names something differently.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const session = require('../lib/session');
const { PanelPage, panelTabs, cwdOf } = require('../lib/panel');
const { LOGIN } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');
const spoolAuth = require('../../../src/core/spool-auth');

const PICK_FOLDER = 'Choose the folder for the new session';
const HOOK_PID = 4242;
const NS_PER_MS = 1000000n;

/**
 * The spool folder and the public key of the session the panel just started: the job was started with `--settings <file>`, whose
 * PermissionRequest hook is `/usr/bin/env ELECTRON_RUN_AS_NODE=1 <editor> <hook file> PermissionRequest <spool folder> <public key> <wait>`
 * (hook-settings.js buildHooks). Resolves `{ dir, publicKey }` once the folder has its `req` and `dec` folders.
 */
function hookOfLastStart() {
  const start = session.actionCallsSinceReset().filter((c) => c.args[0] === '--bg').pop();
  const at = start ? start.args.indexOf('--settings') : -1;
  if (at < 0 || !fs.existsSync(start.args[at + 1])) return undefined;
  const { args } = JSON.parse(fs.readFileSync(start.args[at + 1], 'utf8')).hooks.PermissionRequest[0].hooks[0];
  const from = args.indexOf('PermissionRequest') + 1;
  const [dir, publicKey] = [args[from], args[from + 1]];
  return ['req', 'dec'].every((n) => fs.existsSync(path.join(dir, n))) ? { dir, publicKey } : undefined;
}

const newestSession = () => JSON.parse(fs.readFileSync(session.fixture.stateFile, 'utf8')).sessions.filter((r) => r.state === 'blocked').pop();
// The cards are drawn in their own region (`#crd`, card-html.js), above the composer; it is hidden while there is none.
const cardText = (page) => page.inner((d) => d.getElementById('crd').innerText);
/** The answered requests: lines in the popup of the composer's approvals button, never above the composer. */
const historyText = (page) => page.inner((d) => (d.getElementById('crd').hidden ? d.getElementById('crd-history').textContent : ''));

/** Windows builds no approval hook, so a started session gets no settings file (src/core/hook-settings.js). */
const options = process.platform === 'win32' ? { skip: 'the approval hook is not available on Windows' } : needs('e2', 'e3', 'e4', 'e5', 'e7');

describe('Chat panel: approval cards (E5)', options, () => {
  let page;
  let spool;
  let publicKey;
  let file;
  let requestId;
  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    file = path.join(cwdOf(LOGIN), 'src', 'b.js');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'const a = 2;\n');
    // A session the panel starts: New session in `alpha` (the fake `claude --bg` lists it), whose tab becomes that session.
    const opened = await PanelPage.open(LOGIN);
    // A click before the session is known to be live does nothing: wait for the button.
    await opened.wait('the New session button to be enabled', (d) => d.getElementById('new-chat').getAttribute('aria-disabled') === 'false');
    await opened.click('#new-chat');
    await session.choose('alpha', 'alpha', { prompt: PICK_FOLDER });
    opened.close();
    await waitFor('the new session and its tab', () => newestSession() && panelTabs().length === 2);
    await vscode.window.tabGroups.close(panelTabs().find((t) => t.label === LOGIN.name).tab);
    await waitFor('only the new tab to remain', () => panelTabs().length === 1);
    page = await PanelPage.connect('');
    ({ dir: spool, publicKey } = await waitFor('the approval spool folder of the new session', hookOfLastStart));
    requestId = `${BigInt(Date.now()) * NS_PER_MS}-${HOOK_PID}`;
  });
  afterEach(async (t) => {
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  /** Writes the request of an Edit the agent wants to make, as the hook does (whole file at once). */
  const request = () => {
    const body = JSON.stringify({
      session_id: newestSession().sessionId, cwd: cwdOf(LOGIN), permission_mode: 'default', tool_name: 'Edit',
      tool_input: { file_path: file, old_string: 'const a = 2;', new_string: 'const a = 3;' },
    });
    fs.writeFileSync(path.join(spool, 'req', `${requestId}.tmp`), body, { mode: 0o600 }); // as the real hook does: the host refuses a request file that group or others can write
    fs.renameSync(path.join(spool, 'req', `${requestId}.tmp`), path.join(spool, 'req', `${requestId}.json`));
  };
  /**
   * The hook (media/hook/familiar-hook.sh) reads the decision, removes it, prints it and removes its request file. A request that is gone
   * while the decision is still there reads "Expired", so both go, in that order.
   */
  const hookTakesDecision = () => {
    fs.unlinkSync(path.join(spool, 'dec', requestId));
    fs.unlinkSync(path.join(spool, 'req', `${requestId}.json`));
  };
  /** The decision JSON the host wrote for the current request, after its signature was checked (a missing or wrong signature throws). */
  const decision = () => {
    const decFile = path.join(spool, 'dec', requestId);
    if (!fs.existsSync(decFile)) return undefined;
    const { signature, text } = spoolAuth.decodeDecisionFile(fs.readFileSync(decFile, 'utf8')) || {};
    const digest = spoolAuth.digestOf(fs.readFileSync(path.join(spool, 'req', `${requestId}.json`)));
    assert.equal(spoolAuth.verify(publicKey, requestId, digest, text, signature), true, 'the decision is signed for this request id and these request bytes');
    return text;
  };
  /** Presses the choice with `data-key` `key` (once, session, no, tell): each choice is a numbered button (card-html.js). */
  const optionButton = (key) => page.inner((d, w, wanted) => {
    const button = d.querySelector(`#crd .crd-option[data-key="${wanted}"]`);
    if (button) button.click();
    return Boolean(button);
  }, key);

  it('shows an edit request as a card with the file, the four choices and Esc; "Allow once" writes an allow decision and the card collapses to one line (FC-CRD-01, 09)', async () => {
    request();
    await waitFor('the card', async () => /Make this change to b\.js\?/.test(await cardText(page)));
    const text = await cardText(page);
    for (const label of ['Allow once', 'Allow and edit freely for this session', 'Deny', 'Deny and say what to do instead']) assert.ok(text.includes(label), `${label} in the card`);
    assert.equal(decision(), undefined, 'nothing is decided before the user chooses');
    assert.equal(await optionButton('once'), true);
    const written = await waitFor('the decision file', decision);
    assert.equal(JSON.parse(written).hookSpecificOutput.decision.behavior, 'allow');
    hookTakesDecision();
    await waitFor('the line in the popup, and no card above the composer', async () => /Allowed once/.test(await historyText(page)));
    assert.equal(fs.readFileSync(file, 'utf8'), 'const a = 2;\n', 'the panel never edits the file itself: the agent does, after the hook answers');
  });

  it('Esc on a pending card declines it: a deny decision is written and the card reads Denied (FC-CRD-01)', async () => {
    request();
    await waitFor('the card', async () => /Make this change to b\.js\?/.test(await cardText(page)));
    await page.inner((d, w) => {
      const cardEl = d.querySelector('#crd .crd-card');
      cardEl.focus();
      cardEl.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    const written = await waitFor('the decision file', decision);
    assert.equal(JSON.parse(written).hookSpecificOutput.decision.behavior, 'deny');
    hookTakesDecision();
    await waitFor('the line in the popup, and no card above the composer', async () => /Denied/.test(await historyText(page)));
  });
});
