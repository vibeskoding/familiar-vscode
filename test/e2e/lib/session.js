'use strict';
// The window under test as the tests see it: the activated extension, the fake machine (fixture), the rendered
// workbench (through DevTools), and a reset that gives every test the same starting state.
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { Cdp } = require('./cdp');
const { waitFor } = require('./wait');
const workbench = require('./workbench');
const { BACKGROUND } = require('../fixtures/data');

const EXTENSION_ID = 'vibeskoding.familiar';
const MANIFEST = require(path.resolve(__dirname, '..', '..', '..', 'package.json'));
// Settings the launcher sets on purpose (the fake CLI and a short poll); a reset leaves them alone.
const LAUNCHER_SETTINGS = new Set(['claudePath', 'pollSeconds']);

const fixture = JSON.parse(process.env.FAMILIAR_E2E_FIXTURE);
const initialState = fs.readFileSync(fixture.stateFile, 'utf8');
let cdp;

const familiar = () => vscode.workspace.getConfiguration('familiar');
const settingKeys = () => Object.keys(MANIFEST.contributes.configuration.properties).map((k) => k.replace(/^familiar\./, ''));

/** Activates Familiar, opens its sidebar and connects to the rendered workbench. Called once, before the first test. */
async function open() {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  if (!extension) throw new Error(`${EXTENSION_ID} is not loaded in the window under test`);
  await extension.activate();
  await vscode.commands.executeCommand('workbench.view.extension.familiar');
  cdp = await Cdp.connect(fixture.debugPort);
  await workbench.prepare(cdp);
}

function close() {
  if (cdp) cdp.close();
  cdp = undefined;
}

const titles = () => workbench.paneTitles(cdp);

/** What Background shows, as the text of its rows. */
const backgroundTexts = async () => (await workbench.paneRows(cdp, 'Background') || []).map((r) => r.text);

/** Replaces the fake CLI's state file through a rename, so a poll that runs the fake CLI right now never reads half a file. */
function writeState(text) {
  fs.writeFileSync(`${fixture.stateFile}.tmp`, text);
  fs.renameSync(`${fixture.stateFile}.tmp`, fixture.stateFile);
}

/** Replaces the fake CLI's session list through `change(sessions)` (which returns the new list). */
function changeSessions(change) {
  const state = JSON.parse(fs.readFileSync(fixture.stateFile, 'utf8'));
  state.sessions = change(state.sessions);
  writeState(JSON.stringify(state, null, 2));
}

/** The calls the fake CLI has logged so far, each `{ at, args }`. */
function cliCalls() {
  try {
    return fs.readFileSync(fixture.logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

/** Saves a screenshot of the window as `<run folder>/<name>.png`, the first thing to look at when a test fails. */
async function screenshot(name) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(fixture.root, `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`), Buffer.from(data, 'base64'));
}

const [LOGIN, BILLING, NOTES] = BACKGROUND;
// Background as the default settings draw it in a window with one folder (0.1.2): that folder's sessions at the top
// without a folder row, by name, then the other folders. Group rows read `<label><count> ...`, session rows hold the
// session name.
const DEFAULT_BACKGROUND = [LOGIN.name, BILLING.name, /^beta\s*· \d+$/, NOTES.name];
const DEFAULT_SECTIONS = ['Projects', 'Background', 'Archived'];

/** True when `texts` are exactly the rows of the default Background, in order. */
const isDefaultBackground = (texts) => texts.length === DEFAULT_BACKGROUND.length
  && texts.every((t, i) => (typeof DEFAULT_BACKGROUND[i] === 'string' ? t.includes(DEFAULT_BACKGROUND[i]) : DEFAULT_BACKGROUND[i].test(t)));

/**
 * Gives a test the starting state: fixture sessions, default settings, no search, no open quick input, no notice, and
 * a refresh that has reached the screen.
 */
async function reset() {
  await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
  await vscode.commands.executeCommand('notifications.clearAll');
  writeState(initialState);
  for (const key of settingKeys().filter((k) => !LAUNCHER_SETTINGS.has(k))) await familiar().update(key, undefined, vscode.ConfigurationTarget.Global);
  await vscode.commands.executeCommand('familiar.clearSearch');
  await vscode.commands.executeCommand('workbench.view.extension.familiar');
  await vscode.commands.executeCommand('familiar.refresh');
  await waitFor('the default sections and Background', async () => {
    const [texts, sections] = [await backgroundTexts(), await titles()];
    if (isDefaultBackground(texts) && JSON.stringify(sections) === JSON.stringify(DEFAULT_SECTIONS)) return true;
    throw new Error(`sections ${JSON.stringify(sections)}, Background rows ${JSON.stringify(texts)}`);
  });
}

module.exports = {
  fixture, MANIFEST, familiar, open, close, reset, screenshot, changeSessions, cliCalls, backgroundTexts,
  cdp: () => cdp,
  rows: (title) => workbench.paneRows(cdp, title),
  titles,
  toasts: () => workbench.toasts(cdp),
  quickRows: () => workbench.quickRows(cdp),
  /** Types into the quick input once it has the keyboard focus (a keystroke sent earlier would go to the sidebar). */
  async type(text) {
    await waitFor('the quick input to take the focus', () => workbench.quickInputFocused(cdp));
    await cdp.insertText(text);
  },
  press: (key) => workbench.press(cdp, key),
};
