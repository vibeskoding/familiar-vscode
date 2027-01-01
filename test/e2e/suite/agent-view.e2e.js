'use strict';
// Agent view off in a real VS Code window (fake CLI with the real CLI's refusals, fixtures/fake-claude.js): the Background card for each state,
// a real click on its buttons (Turn On writes the user settings file, Keep It Off writes nothing and is remembered, Set Up undoes it), every
// change picked up by the next poll without a restart, the chat tab's line with Continue in Claude TUI and Set up, and no command that throws,
// spins or starts a background session while it is off. FAMILIAR_E2E_SHOTS names a folder that receives a screenshot of each state.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage } = require('../lib/panel');
const { SAVED } = require('../fixtures/data');
const { waitFor } = require('../lib/wait');

const USER_FILE = path.join(session.fixture.configDir, 'settings.json');
const LOCAL_FILE = path.join(session.fixture.configDir, 'settings.local.json');
// The workspace folder's own file: the CLI reads it only when it runs there, so the home folder listing never shows it.
const FOLDER_FILE = path.join(session.fixture.workspace, '.claude', 'settings.json');
const USER_TEXT = '{\n  "model": "opus",\n  "disableAgentView": true\n}\n';
const SHOTS = process.env.FAMILIAR_E2E_SHOTS;

/** The Background card as drawn: its paragraphs and its buttons, or null while the section shows rows instead. */
const card = () => session.cdp().evaluate(() => {
  const header = [...document.querySelectorAll('.part.sidebar .pane-header')].find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === 'Background');
  const content = header && header.closest('.pane').querySelector('.welcome-view-content');
  if (!content || !content.offsetParent) return null;
  return {
    text: [...content.querySelectorAll('p')].map((p) => p.innerText.trim()).filter(Boolean),
    buttons: [...content.querySelectorAll('.monaco-button')].map((b) => b.innerText.trim()),
    // A word that cannot wrap shows as a paragraph wider than the section (the 170 px sidebar of a small window).
    clipped: [...content.querySelectorAll('p, .monaco-button')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.innerText.trim()),
    width: content.clientWidth,
  };
});

/** A real mouse click on the card's button `label`. */
async function clickCardButton(label) {
  const point = await session.cdp().evaluate((wanted) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header')].find((h) => (h.querySelector('.title') || h).textContent.split('\n')[0].trim() === 'Background');
    const button = header && [...header.closest('.pane').querySelectorAll('.welcome-view-content .monaco-button')].find((b) => b.innerText.trim() === wanted);
    if (!button) return null;
    const r = button.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, label);
  assert.ok(point, `the card has a "${label}" button`);
  await session.cdp().click(point.x, point.y);
}

const cardSays = (what, test) => waitFor(what, async () => {
  const now = await card();
  if (now && test(now)) return now;
  throw new Error(`card: ${JSON.stringify(now)}`);
});

async function shot(name) {
  if (!SHOTS) return;
  await session.screenshot(`agent-view-${name}`);
  const from = path.join(session.fixture.root, `agent-view-${name}.png`);
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.copyFileSync(from, path.join(SHOTS, `vscode-${name}.png`));
}

function setForced(value) {
  const state = JSON.parse(fs.readFileSync(session.fixture.stateFile, 'utf8'));
  if (value) state.agentView = value;
  else delete state.agentView;
  fs.writeFileSync(`${session.fixture.stateFile}.tmp`, JSON.stringify(state, null, 2));
  fs.renameSync(`${session.fixture.stateFile}.tmp`, session.fixture.stateFile);
}

const backgroundCalls = () => session.callsSinceReset().map((c) => c.args).filter((a) => a.includes('--bg') || ['attach', 'stop', 'rm', 'respawn', 'logs'].includes(a[0]) || (a[0] === 'agents' && !a.includes('--json')));

function clean() {
  for (const file of [USER_FILE, `${USER_FILE}.familiar-bak`, LOCAL_FILE, FOLDER_FILE]) fs.rmSync(file, { force: true });
  setForced(undefined);
}

describe('Agent view off: onboarding and graceful behaviour', () => {
  before(() => session.open());
  beforeEach(async () => {
    clean();
    await session.reset();
  });
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
    clean();
    // Undo Keep It Off, so the next test (and suite) starts from the default.
    await vscode.commands.executeCommand('familiar.agentViewSetUp');
    await vscode.commands.executeCommand('familiar.refresh');
  });
  after(() => session.close());

  it('turned off in the user settings: the card says why and what it gives; no poll writes the file; Turn On (a real click) writes only that key and the card goes away live', async () => {
    fs.writeFileSync(USER_FILE, USER_TEXT);
    await vscode.commands.executeCommand('familiar.refresh');
    const shown = await cardSays('the offUser card', (c) => c.buttons.includes('Turn On Agent View'));
    assert.deepEqual(shown.text, ['Agent view is off in your Claude Code user settings.', 'Turn it on to keep chats running after their tab closes.']);
    assert.deepEqual(shown.buttons, ['Turn On Agent View', 'Keep It Off']);
    await shot('off-user');
    await session.settle(3);
    assert.equal(fs.readFileSync(USER_FILE, 'utf8'), USER_TEXT, 'nothing written without a click');
    assert.deepEqual(await session.rows('Background'), [], 'no error row');
    await clickCardButton('Turn On Agent View');
    await waitFor('the user file to say false', () => JSON.parse(fs.readFileSync(USER_FILE, 'utf8')).disableAgentView === false || undefined);
    assert.deepEqual(JSON.parse(fs.readFileSync(USER_FILE, 'utf8')), { model: 'opus', disableAgentView: false });
    assert.equal(fs.readFileSync(`${USER_FILE}.familiar-bak`, 'utf8'), USER_TEXT);
    await waitFor('the Background rows again', async () => ((await session.rows('Background')) || []).length > 0 || undefined);
    await shot('on-again');
  });

  it('Keep It Off (a real click): writes nothing, the card shrinks to one line; Set Up brings it back; turning it off from outside is picked up live', async () => {
    await vscode.commands.executeCommand('familiar.refresh');
    await waitFor('the Background rows', async () => ((await session.rows('Background')) || []).length > 0 || undefined);
    fs.writeFileSync(USER_FILE, USER_TEXT);
    await vscode.commands.executeCommand('familiar.refresh');
    await cardSays('the offUser card', (c) => c.buttons.includes('Keep It Off'));
    await clickCardButton('Keep It Off');
    const quiet = await cardSays('the quiet card', (c) => c.buttons.length === 1 && c.buttons[0] === 'Set Up Agent View');
    assert.equal(quiet.text.length, 1);
    assert.equal(fs.readFileSync(USER_FILE, 'utf8'), USER_TEXT);
    await shot('kept-off');
    await clickCardButton('Set Up Agent View');
    await cardSays('the full card again', (c) => c.buttons.includes('Turn On Agent View'));
  });

  it('a state Familiar cannot change says who can, and offers no Turn On', async () => {
    const cases = [
      // A refusal no readable file explains (the fake CLI stands for an MDM profile): the source is unknown, never "your organization".
      ['off-unknown', () => setForced('setting'), /cannot find the setting/, ['Open User Settings', 'Refresh', 'Keep It Off']],
      ['off-env', () => setForced('env'), /DISABLE_.?AGENT_.?VIEW variable turns agent view off/, ['Keep It Off']],
      ['off-file', () => fs.writeFileSync(LOCAL_FILE, '{ "disableAgentView": true }\n'), /A Claude Code settings file turns agent view off/, ['Open That File', 'Keep It Off']],
      ['off-folder', () => { fs.mkdirSync(path.dirname(FOLDER_FILE), { recursive: true }); fs.writeFileSync(FOLDER_FILE, '{ "disableAgentView": true }\n'); }, /A Claude Code settings file turns agent view off/, ['Open That File', 'Keep It Off']],
      ['old-cli', () => setForced('old'), /older than agent view/, ['Refresh', 'Keep It Off']],
    ];
    for (const [name, make, first, buttons] of cases) {
      clean();
      make();
      await vscode.commands.executeCommand('familiar.refresh');
      const shown = await cardSays(`the ${name} card`, (c) => first.test(c.text[0] || ''));
      assert.deepEqual(shown.buttons, buttons, name);
      assert.deepEqual(shown.clipped, [], `${name}: nothing cut off at ${shown.width} px`);
      assert.ok(shown.text.length <= 2, `${name}: one line why, one line gain`);
      await shot(name);
      assert.equal(fs.existsSync(USER_FILE), false, `${name}: no user file was written`);
    }
  });

  it('with it off: the chat tab of a saved session says why with Continue in Claude TUI and Set up; no command throws or starts a background session', async () => {
    fs.writeFileSync(USER_FILE, USER_TEXT);
    await vscode.commands.executeCommand('familiar.refresh');
    await cardSays('the offUser card', (c) => c.buttons.length > 0);
    const [saved] = SAVED;
    const page = await PanelPage.open(saved);
    try {
      const line = await page.wait('the blocked line', (d) => {
        const slot = d.getElementById('ses-slot');
        return slot && !slot.hidden && slot.querySelector('.ses-slot-text') ? { text: slot.querySelector('.ses-slot-text').textContent, buttons: [...slot.querySelectorAll('.ses-button')].map((b) => b.textContent) } : null;
      });
      assert.equal(line.text, 'Agent view is off, so this chat cannot continue here.');
      assert.deepEqual(line.buttons, ['Continue in Claude TUI', 'Set up']);
      // A webview frame cannot be captured on its own: the whole window, with the tab in it.
      await shot('chat-tab');
      await page.click('#ses-slot .ses-button');
      await waitFor('the terminal of the saved session', () => vscode.window.terminals.find((t) => t.name.includes('claude')) || undefined);
      // Until the CLI in it has started: it is slow on Windows, and a call logged later would count against the next suite.
      await waitFor('the CLI to continue the conversation', () => session.callsSinceReset().some((c) => c.args[0] === '--resume' && c.args[1] === saved.sessionId) || undefined);
    } finally {
      page.close();
    }
    const ids = ['familiar.newSession', 'familiar.sendToBackground', 'familiar.moveHere', 'familiar.moveToFolder', 'familiar.stop', 'familiar.kill',
      'familiar.respawn', 'familiar.remove', 'familiar.logs', 'familiar.openAgentView', 'familiar.refresh', 'familiar.agentViewTurnOn', 'familiar.agentViewOpenFile'];
    const arg = { session: { sessionId: saved.sessionId, cwd: `${session.fixture.work}/${saved.folder}`, title: saved.title } };
    for (const id of ids) {
      if (id === 'familiar.agentViewTurnOn') continue;
      await assert.doesNotReject(Promise.resolve(vscode.commands.executeCommand(id, arg)), id);
    }
    // New Session runs the plain CLI in a terminal while agent view is off. The same wait as above: on Windows it started 43 ms after this suite had ended
    // and counted against the next one (CI of PR #30).
    await waitFor('the CLI of the new session', () => session.callsSinceReset().some((c) => c.args.length === 0) || undefined);
    assert.deepEqual(backgroundCalls(), [], 'no --bg, attach, stop, rm, respawn, logs or agent view call');
    assert.equal(fs.readFileSync(USER_FILE, 'utf8'), USER_TEXT, 'still nothing written without the Turn On click');
    const errors = (await session.ownNotices()).filter((n) => /error|failed/i.test(n.text));
    assert.deepEqual(errors, [], 'no error notice');
  });
});
