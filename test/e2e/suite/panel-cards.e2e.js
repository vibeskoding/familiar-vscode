'use strict';
// The approval cards of the Familiar chat panel (epic E5; contract CRD, FC-CRD-01, 07, 09): a session the panel started runs the approval
// hook, which leaves a request file in the session's spool folder and waits for a decision file. The test plays the hook: it writes the
// request the hook would write (the raw stdin of a PermissionRequest hook) into the spool folder the extension made, and reads the decision
// file the extension writes back. Nothing real runs: no `claude`, no hook program.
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

const PICK_FOLDER = 'Choose the folder for the new session';
const MAX_DEPTH = 5;
const HOOK_PID = 4242;
const NS_PER_MS = 1000000n;

/** The spool folder of the extension's storage: the folder that holds `req`, `dec` and `lease`. */
function findSpool(root, depth = 0) {
  if (depth > MAX_DEPTH || !fs.existsSync(root)) return undefined;
  const names = fs.readdirSync(root, { withFileTypes: true });
  if (['req', 'dec'].every((n) => names.some((e) => e.isDirectory() && e.name === n)) && names.some((e) => e.name === 'lease')) return root;
  for (const entry of names.filter((e) => e.isDirectory())) {
    const found = findSpool(path.join(root, entry.name), depth + 1);
    if (found) return found;
  }
  return undefined;
}

const newestSession = () => JSON.parse(fs.readFileSync(session.fixture.stateFile, 'utf8')).sessions.filter((r) => r.state === 'blocked').pop();
const cardText = (page) => page.inner((d) => d.getElementById('column').innerText);

describe('Chat panel: approval cards (E5)', needs('e2', 'e3', 'e4', 'e5', 'e7'), () => {
  let page;
  let spool;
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
    await opened.click('#new-chat');
    await session.choose('alpha', 'alpha', { prompt: PICK_FOLDER });
    opened.close();
    await waitFor('the new session and its tab', () => newestSession() && panelTabs().length === 2);
    await vscode.window.tabGroups.close(panelTabs().find((t) => t.label === LOGIN.name).tab);
    await waitFor('only the new tab to remain', () => panelTabs().length === 1);
    page = await PanelPage.connect('');
    spool = await waitFor('the approval spool folder', () => findSpool(path.join(session.fixture.userData, 'User', 'globalStorage')));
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
    fs.writeFileSync(path.join(spool, 'req', `${requestId}.tmp`), body);
    fs.renameSync(path.join(spool, 'req', `${requestId}.tmp`), path.join(spool, 'req', `${requestId}.json`));
  };
  const decision = () => {
    const decFile = path.join(spool, 'dec', requestId);
    return fs.existsSync(decFile) ? fs.readFileSync(decFile, 'utf8') : undefined;
  };
  const optionButton = (label) => page.inner((d, w, wanted) => {
    const button = [...d.querySelectorAll('#column button')].find((b) => b.innerText.trim().startsWith(wanted));
    if (button) button.click();
    return Boolean(button);
  }, label);

  it('shows an edit request as a card with the file, the four choices and Esc; "Allow once" writes an allow decision and the card collapses to one line (FC-CRD-01, 09)', async () => {
    request();
    await waitFor('the card', async () => /Make this change to b\.js\?/.test(await cardText(page)));
    const text = await cardText(page);
    for (const label of ['Allow once', 'Allow and edit freely for this session', 'Deny', 'Deny and say what to do instead']) assert.ok(text.includes(label), `${label} in the card`);
    assert.equal(decision(), undefined, 'nothing is decided before the user chooses');
    assert.equal(await optionButton('Allow once'), true);
    const written = await waitFor('the decision file', decision);
    assert.equal(JSON.parse(written).hookSpecificOutput.decision.behavior, 'allow');
    await waitFor('the collapsed line', async () => /Allowed once/.test(await cardText(page)));
    assert.equal(fs.readFileSync(file, 'utf8'), 'const a = 2;\n', 'the panel never edits the file itself: the agent does, after the hook answers');
  });

  it('Esc on a pending card declines it: a deny decision is written and the card reads Denied (FC-CRD-01)', async () => {
    request();
    await waitFor('the card', async () => /Make this change to b\.js\?/.test(await cardText(page)));
    await page.inner((d, w) => d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    const written = await waitFor('the decision file', decision);
    assert.equal(JSON.parse(written).hookSpecificOutput.decision.behavior, 'deny');
    await waitFor('the collapsed line', async () => /Denied/.test(await cardText(page)));
  });
});
