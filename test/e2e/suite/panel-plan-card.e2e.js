'use strict';
// The plan card of the Familiar chat panel in a real window: a session the panel started asks to leave plan mode, with its plan file in the
// fake config folder. The test plays the approval hook (the request file in, the decision file out, as panel-cards.e2e.js does), and plays
// the person who changes the plan file. Nothing real runs: no `claude`, no hook program.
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
const HOOK_PID = 4243;
const NS_PER_MS = 1000000n;
const PLAN = '# Rename the login\n\n1. Read `src/login.js`.\n2. Rename `signIn` to `login`.';
const CHANGED = '# Rename the login\n\n1. Read `src/login.js`.\n2. Keep the old name as an alias.';

/** The spool folder and the public key of the session the panel just started, from the `--settings` file of its job. */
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
const cardText = (page) => page.inner((d) => d.getElementById('crd').innerText);
const press = (page, label) => page.inner((d, w, wanted) => {
  const button = [...d.querySelectorAll('#crd button')].find((b) => !b.disabled && b.textContent.startsWith(wanted));
  if (button) button.click();
  return Boolean(button);
}, label);

const options = process.platform === 'win32' ? { skip: 'the approval hook is not available on Windows' } : needs('e2', 'e3', 'e4', 'e5', 'e7');

describe('Chat panel: the plan card', options, () => {
  let page;
  let spool;
  let publicKey;
  let planFile;
  let requestId;
  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    const plans = path.join(session.fixture.configDir, 'plans');
    fs.mkdirSync(plans, { recursive: true });
    planFile = path.join(plans, 'e2e-rename-the-login.md');
    fs.writeFileSync(planFile, PLAN);
    const opened = await PanelPage.open(LOGIN);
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
    const body = JSON.stringify({
      session_id: newestSession().sessionId, cwd: cwdOf(LOGIN), permission_mode: 'plan', tool_name: 'ExitPlanMode',
      tool_input: { plan: PLAN, planFilePath: planFile },
    });
    fs.writeFileSync(path.join(spool, 'req', `${requestId}.tmp`), body, { mode: 0o600 });
    fs.renameSync(path.join(spool, 'req', `${requestId}.tmp`), path.join(spool, 'req', `${requestId}.json`));
    await waitFor('the plan card', async () => /Rename the login/.test(await cardText(page)));
  });
  afterEach(async (t) => {
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
    fs.rmSync(planFile, { force: true });
  });
  after(() => session.close());

  /** The decision the host wrote for the request, after its signature was checked; undefined while there is none. */
  const decision = () => {
    const decFile = path.join(spool, 'dec', requestId);
    if (!fs.existsSync(decFile)) return undefined;
    const { signature, text } = spoolAuth.decodeDecisionFile(fs.readFileSync(decFile, 'utf8')) || {};
    const digest = spoolAuth.digestOf(fs.readFileSync(path.join(spool, 'req', `${requestId}.json`)));
    assert.equal(spoolAuth.verify(publicKey, requestId, digest, text, signature), true, 'the decision is signed for this request id and these request bytes');
    return JSON.parse(text).hookSpecificOutput.decision;
  };

  it('draws the plan as Markdown, shows a change of its file, and approves the text on screen', async () => {
    assert.equal(await page.inner((d) => d.querySelector('#crd .crd-plan-doc li code').textContent), 'src/login.js', 'Markdown, not raw text');
    const text = await cardText(page);
    for (const label of ['Edit plan', 'Open in a tab', 'Approve, ask before edits', 'Keep planning']) assert.ok(text.includes(label), `${label} in the card`);
    fs.writeFileSync(planFile, CHANGED);
    await waitFor('the changed plan on the card', async () => /Keep the old name as an alias/.test(await cardText(page)));
    assert.match(await cardText(page), /The plan file changed on disk/);
    assert.equal(decision(), undefined, 'nothing is decided before the user chooses');
    assert.equal(await press(page, 'Approve, ask before edits'), true);
    const written = await waitFor('the decision file', decision);
    assert.equal(written.behavior, 'allow');
    assert.equal(written.updatedInput.plan, CHANGED, 'the text that was on screen goes to the CLI');
    assert.deepEqual(written.updatedPermissions, [{ type: 'setMode', mode: 'default', destination: 'session' }]);
  });

  it('sends what should change with Enter and keeps planning', async () => {
    await page.inner((d, w) => {
      const note = d.querySelector('#crd .crd-change textarea');
      note.focus();
      note.value = 'Keep the old name too.';
      note.dispatchEvent(new w.Event('input', { bubbles: true }));
      note.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    const written = await waitFor('the decision file', decision);
    assert.equal(written.behavior, 'deny');
    assert.match(written.message, /Keep the old name too\./);
  });
});
