'use strict';
// The window under test as the tests see it: the activated extension, the fake machine (fixture), the rendered
// workbench (through DevTools), and a reset that gives every test the same starting state.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const vscode = require('vscode');
const { INERT_ARGS } = require('../../../src/core/cli-capabilities');
const { Cdp } = require('./cdp');
const { bounded, waitFor } = require('./wait');
const { pastTreeRace } = require('./host-noise');
const { trace } = require('./trace');
const { spawnTerminalProcess } = require('./terminal-process');
const workbench = require('./workbench');
const { removeTreeAsync, emptyTreeAsync } = require('../../support/remove-tree');
const { BACKGROUND } = require('../fixtures/data');
const { agentRow, writeJob, writeTranscript } = require('../fixtures/build');
const { replaceFile } = require('../fixtures/replace-file');

const EXTENSION_ID = 'vibeskoding.familiar';
const MANIFEST = require(path.resolve(__dirname, '..', '..', '..', 'package.json'));
// Settings the launcher sets on purpose (the fake CLI and a short poll); a reset leaves them alone.
const OPEN_STEP_MS = 60000;
// Notices of VS Code itself in the window under test, not of Familiar (docs/testing-e2e.md, observation O2).
const VSCODE_NOTICES = /All installed extensions are temporarily disabled/;
const LAUNCHER_SETTINGS = new Set(['claudePath', 'pollSeconds', 'cards.terminalSessions', 'cards.keyAnswers']);

const fixture = JSON.parse(process.env.FAMILIAR_E2E_FIXTURE);
const initialState = fs.readFileSync(fixture.stateFile, 'utf8');
// The synthetic Claude folder as the fixture built it. A test that moves a session (the fake CLI's /cd moves a transcript) or
// adds one changes the folder; reset() puts this copy back, with the original modification times (they decide what is archived).
const CLAUDE_BACKUP = path.join(fixture.root, 'claude-initial');
// Familiar's queue of requests for another window's folder (globalStorage of the extension, inside the run folder).
// What the fake `claude attach` recorded (fixtures/fake-attach.js).
const ATTACH_LOG = `${fixture.stateFile}.attach.jsonl`;
const PENDING_FILE = path.join(fixture.userData, 'User', 'globalStorage', EXTENSION_ID, 'pending.json');
let cdp;
let resetCalls = 0;
const children = new Set();

const familiar = () => vscode.workspace.getConfiguration('familiar');
const settingKeys = () => Object.keys(MANIFEST.contributes.configuration.properties).map((k) => k.replace(/^familiar\./, ''));

/** Activates Familiar, opens its sidebar and connects to the rendered workbench. Called once, before the first test. */
async function open() {
  const note = (message) => trace(fixture.root, `suite: ${message}`);
  note('open: looking for the extension');
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  if (!extension) throw new Error(`${EXTENSION_ID} is not loaded in the window under test`);
  await bounded('Familiar to activate', extension.activate(), OPEN_STEP_MS);
  note('open: Familiar activated');
  if (!fs.existsSync(CLAUDE_BACKUP)) fs.cpSync(fixture.configDir, CLAUDE_BACKUP, { recursive: true, preserveTimestamps: true });
  await bounded('the Familiar sidebar to open', vscode.commands.executeCommand('workbench.view.extension.familiar'), OPEN_STEP_MS);
  note('open: sidebar shown, connecting to DevTools');
  cdp = await bounded('the DevTools connection', Cdp.connect(fixture.debugPort), OPEN_STEP_MS);
  await workbench.prepare(cdp);
  note('open: connected');
}

function close() {
  for (const child of children) child.kill();
  if (cdp) cdp.close();
  cdp = undefined;
}

const titles = () => workbench.paneTitles(cdp);

/** What Background shows, as the text of its rows. */
const backgroundTexts = async () => (await workbench.paneRows(cdp, 'Background') || []).map((r) => r.text);

/** Replaces the fake CLI's state file through a rename, so a poll that runs the fake CLI right now never reads half a file. */
function writeState(text) {
  fs.writeFileSync(`${fixture.stateFile}.tmp`, text);
  replaceFile(`${fixture.stateFile}.tmp`, fixture.stateFile);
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

/**
 * Familiar's read of the CLI's models and commands: inert (safe mode, no tools, no session kept, no prompt), made in the background at
 * activation and again while it has no answer, which the fake CLI never gives. Only that exact command line is meant.
 */
const isDiscovery = (call) => call.args.length === INERT_ARGS.length && INERT_ARGS.every((arg, i) => call.args[i] === arg);

/** The calls the fake CLI has received since the last reset(): what the current test caused (the background discovery apart). */
const callsSinceReset = () => cliCalls().slice(resetCalls).filter((call) => !isDiscovery(call));

/**
 * Starts an idle process that is a child of this extension host and returns its pid (reset() ends it). It stands in for the
 * process of a background job or of a chat panel session: Familiar finds a chat panel's process as a child of its own host.
 */
function startProcess() {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child.pid;
}

/**
 * The process of a background job, on a terminal of its own as the CLI's session process is (Familiar reads that terminal's size before
 * it attaches). Returns its pid; reset() ends it. Windows: a plain `startProcess`, since no size is read there.
 */
function startTerminalProcess() {
  if (process.platform === 'win32') return startProcess();
  const { pid, kill, child } = spawnTerminalProcess(fixture.root);
  const owner = { kill };
  children.add(owner);
  child.once('exit', () => children.delete(owner));
  return pid;
}

/** The URIs the chat panel stand-in received so far, one per entry (each is a request to open a session in the panel). */
function panelRequests() {
  try {
    return fs.readFileSync(fixture.panelLog, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * The query parameters of a URI recorded by the chat panel stand-in. VS Code's `Uri.toString()` escapes `=` and `&` of the query,
 * so the recorded text is decoded once before it is read as `name=value&name=value`; only valid for a value without `&`, `=` or `%`.
 */
function panelQuery(uri) {
  return new URL(decodeURIComponent(uri)).searchParams;
}

/** The requests Familiar queued for another window's folder (what Open Its Project leaves behind); empty when none. */
function windowRequests() {
  try {
    const queue = JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8'));
    return Array.isArray(queue) ? queue : Object.values(queue).flat();
  } catch {
    return [];
  }
}

/**
 * Lists one more background session in the fake CLI and writes its transcript (`options.extra`: extra records) and job state.
 * `row` has the fields of fixtures/data.js BACKGROUND (`status`, a listing field, is also accepted); a live row gets its own process. The session lives in the
 * workspace folder unless `row.folder` says otherwise. Returns the listing row.
 */
function addBackground(row, { extra = [], now = Date.now() } = {}) {
  const cwd = path.join(fixture.work, row.folder || 'alpha');
  writeTranscript(fixture.configDir, { ...row, cwd, extra }, now);
  writeJob(fixture.configDir, row, now);
  // A live row gets a process of its own that the fake `claude stop` ends (`endsOnStop` is read by the fake CLI only).
  const live = row.alive ? { pid: startTerminalProcess(), endsOnStop: true } : {};
  const listed = { ...agentRow(row, cwd, now, process.pid), ...live, ...(row.status ? { status: row.status } : {}) };
  changeSessions((all) => [...all, listed]);
  return listed;
}

/** The lines the fake `claude attach` logged since the last reset(): `{ at, job, kind: 'attach' | 'bytes' | 'frame' | 'detach', ... }`. */
function attachLog() {
  try {
    return fs.readFileSync(ATTACH_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

/** Changes the fake CLI's row of `id` (a job id or a session id): `patch` is an object assigned to it, or a function that edits it. */
function setAgent(id, patch) {
  changeSessions((all) => all.map((row) => {
    if (row.id !== id && row.sessionId !== id) return row;
    return typeof patch === 'function' ? patch(row) || row : { ...row, ...patch };
  }));
}

/**
 * The calls to the fake CLI since reset() that DO something: not the listing, and not the read-only `claude -p /context` the panel makes for
 * its context ring (no session is touched: `--no-session-persistence`). `{ at, args }` each.
 */
const actionCallsSinceReset = () => callsSinceReset().filter((c) => c.args[0] !== 'agents' && !(c.args[0] === '-p' && c.args[1] === '/context'));

/** How many times Familiar has asked the fake CLI for the session list (every poll and refresh does). */
const agentsCalls = () => cliCalls().filter((c) => c.args[0] === 'agents').length;

/** Waits for `polls` more listings: whatever a click or command was going to do has had its chances to show. */
async function settle(polls = 2) {
  const seen = agentsCalls();
  await vscode.commands.executeCommand('familiar.refresh');
  await waitFor(`${polls} more listings`, () => agentsCalls() >= seen + polls);
}

/** Opens the folder row of `title` whose text includes `text` when it is closed, and waits until its sessions are drawn. */
const expand = (title, text) => workbench.expandRow(cdp, title, text);

// A click on a row or on one of its inline buttons can be lost, and on VS Code 1.94 under Xvfb it often is (5 of 6 CI runs of the 1.94.0 leg
// failed on it, and one macOS run on 1.151.1 on an inline Delete; 2026-12-21; found with the 1.94.0 Xvfb runs, `familiar.open` traced in
// the extension host). Both ways come from the view redrawing (every poll redraws, and so does each setting reset() restores) while the
// window is slow to draw:
//  1. The click lands on a row the view has already replaced. The extension host registered a delegating command for that row and
//     dropped it, so VS Code answers `Actual command not found, wanted to execute familiar.open /N` (a notice; also in exthost.log).
//  2. The row is replaced between the mouse press and the mouse release: the press selects and focuses it, but no `click` reaches
//     the list, so nothing is opened and nothing is said (the extension host never receives the command).
// In both the command did not run, so clicking again is safe. A click that did reach the row and had no effect is a product failure,
// which a retry must not hide (it could be the kind of defect that only works on the second click): it is repeated only with evidence
// that it was lost, and fails otherwise.
const STALE_ROW_NOTICE = 'Actual command not found';
const MAX_CLICKS = 5;
// Longer than the first observable effect of a click takes on a slow runner (about 0.3 s measured, a second on a loaded Xvfb); only a
// click without any effect waits it out. The probe names the FIRST effect (a notice, a call to the CLI), never the end of a long chain.
const CLICK_EFFECT_MS = 5000;
const STALE = Symbol('the stale-row notice appeared');
const NO_ROW = Symbol('the command ran without its row');
// A command that reaches Familiar without the row it was invoked on asks which session it is about: the quick pick of `pick` in
// src/vscode/extension.js, placeholder "Session". VS Code passes an inline button's or a row's command the row by a handle that the
// extension host drops when the view refreshes, while the window keeps the same row element and fills it again a moment later (the
// row is NOT replaced, so the tracking below cannot see it). Seen on the hosted 1.94.0 leg (screenshot of run 50698190686: the quick pick
// "Session" instead of the Delete question). The command did what it does for no row, nothing destructive, so clicking again is safe.
const NO_ROW_PICKER = 'Session';
const NO_EFFECT = Symbol('no effect within the bound');

/** One line per repeated click, in the progress log and on stderr (CI shows how often it happens, and why). */
const noteRetry = (what, attempt, reason) => {
  const line = `click retry ${attempt} of ${MAX_CLICKS - 1} for ${what}: ${reason}`;
  trace(fixture.root, `suite: ${line}`);
  console.error(`# e2e ${line}`);
};

/**
 * Makes `click()` until `until()` (a probe for its FIRST observable effect, `what` names it) holds, and resolves what `until` returned.
 * `click` must call `workbench.trackRow` for its target before it presses. A click is repeated, at most MAX_CLICKS times in all, only
 * with evidence that it was lost: the notice above, the command running without its row (the "Session" quick pick), or no effect
 * within CLICK_EFFECT_MS while the clicked row has been replaced by the view by the time the mouse was released. A click with no effect whose row was still the one clicked at release reached it and
 * failed: that throws. Every repeat is noted.
 */
async function clickUntilEffect(click, { until, what, diagnose }) {
  for (let attempt = 1; ; attempt += 1) {
    await click();
    // Read at mouse release, not after the wait: a poll redraw during the wait replaces the row too, and must not excuse a click
    // that reached it and did nothing (review of w2-testfix, round 2).
    const replacedAtRelease = await workbench.trackedRowReplaced(cdp);
    const outcome = await waitFor(what, async () => {
      const effect = await until();
      if (effect) return effect;
      if ((await workbench.notices(cdp, STALE_ROW_NOTICE)).length > 0) return STALE;
      return (await workbench.quickPlaceholder(cdp)) === NO_ROW_PICKER ? NO_ROW : undefined;
    }, { timeoutMs: CLICK_EFFECT_MS }).catch((e) => { if (/^timed out after/.test(e.message)) return NO_EFFECT; throw e; });
    if (outcome !== STALE && outcome !== NO_EFFECT && outcome !== NO_ROW) return outcome;
    if (outcome === NO_EFFECT && !replacedAtRelease) {
      const seen = diagnose ? JSON.stringify(await diagnose().catch((e) => ({ diagnosticsFailed: e.message }))) : 'no diagnostics';
      trace(fixture.root, `suite: ${what}: no effect, row not replaced; page: ${seen}`);
      throw new Error(`${what}: the click reached its row (the row was not replaced) but had no effect within ${CLICK_EFFECT_MS} ms; page: ${seen}`);
    }
    if (attempt === MAX_CLICKS) throw new Error(`${what}: ${MAX_CLICKS} clicks did not reach their target`);
    const reasons = {
      [STALE]: `the notice "${STALE_ROW_NOTICE}" appeared`,
      [NO_ROW]: `the command ran without its row (the quick pick "${NO_ROW_PICKER}" opened)`,
      [NO_EFFECT]: `no effect within ${CLICK_EFFECT_MS} ms and the clicked row was replaced`,
    };
    noteRetry(what, attempt, reasons[outcome]);
    await vscode.commands.executeCommand('notifications.clearAll');
    await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
  }
}

/**
 * Waits until the row of `title` whose text includes `text` is drawn, then clicks it. Without `until` the click is made once
 * (a click that is repeated could run a command twice). With `until` (a probe for the first observable effect, `what` names it) a lost
 * click is repeated (see clickUntilEffect). Resolves what `until` returned.
 */
async function openRow(title, text, { until, what = 'the effect of the click' } = {}) {
  const click = async () => {
    await waitFor(`the row "${text}" in ${title}`, async () => ((await workbench.paneRows(cdp, title)) || []).some((r) => r.text.includes(text)));
    if (until) await workbench.trackRow(cdp, title, text);
    if (!await workbench.clickRow(cdp, title, text)) throw new Error(`the row "${text}" of ${title} went away before the click`);
  };
  if (!until) return click();
  return clickUntilEffect(click, { until, what });
}

/**
 * Runs `action` while the views do not poll: any list change it shows came from the action itself (the launcher polls every
 * 2 s, which would hide a missing refresh).
 */
async function withoutPolling(action) {
  const quiet = 3600;
  // A new setting only counts when the poll is armed again, which a refresh does.
  const rearm = async () => {
    const seen = agentsCalls();
    await vscode.commands.executeCommand('familiar.refresh');
    await waitFor('the listing that re-arms the poll', () => agentsCalls() > seen);
  };
  await familiar().update('pollSeconds', quiet, vscode.ConfigurationTarget.Global);
  await rearm();
  try {
    return await action();
  } finally {
    await familiar().update('pollSeconds', fixture.pollSeconds, vscode.ConfigurationTarget.Global);
    await rearm();
  }
}

/** Saves a screenshot of the window as `<run folder>/<name>.png`, the first thing to look at when a test fails. */
async function screenshot(name) {
  const slug = name.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  // The next reset() removes the attach log and the calls of this test are lost among the others: keep both beside the picture (CI uploads them).
  const kept = { calls: callsSinceReset(), attachLog: attachLog() };
  fs.writeFileSync(path.join(fixture.root, `${slug}.failed.json`), JSON.stringify(kept, null, 1));
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(fixture.root, `${slug}.png`), Buffer.from(data, 'base64'));
}

const [LOGIN, BILLING, NOTES] = BACKGROUND;
// Background as the default settings draw it in a window with one folder (0.1.2): that folder's sessions at the top
// without a folder row, by name, then the other folders. Group rows read `<label>· <count>`, session rows hold the session
// name. A folder group is open or closed depending on the version, so the sessions inside `beta` are not part of the check.
const DEFAULT_BACKGROUND = [LOGIN.name, BILLING.name, /^beta\s*· \d+$/];
const DEFAULT_SECTIONS = ['Projects', 'Background', 'Archived'];

/** True when the top-level rows are exactly those of the default Background, in order (rows inside a folder group are ignored). */
const isDefaultBackground = (rows) => {
  const top = rows.filter((r) => r.level === 1).map((r) => r.text);
  return top.length === DEFAULT_BACKGROUND.length
    && top.every((t, i) => (typeof DEFAULT_BACKGROUND[i] === 'string' ? t.includes(DEFAULT_BACKGROUND[i]) : DEFAULT_BACKGROUND[i].test(t)));
};

/**
 * Moves the keyboard focus out of the sidebar. A VS Code tree view takes the focus back when a redraw ends while it still counts as
 * focused (TreeView.doRefresh), and it learns of a blur only through a zero-delay timer: a redraw that ends just as a quick input or
 * input box opens closes that box ("the focus is on DIV.monaco-list, the quick input shows ''", CI 2026-12-23).
 */
async function leaveSidebar() {
  await waitFor('the focus to leave the sidebar', () => cdp.evaluate(() => {
    // A DOM blur, not a focus command: "Focus Active Editor Group" can leave the focus where it is when the group has no editor to take it.
    const inSidebar = () => Boolean(document.activeElement && document.activeElement.closest('.part.sidebar'));
    if (inSidebar()) document.activeElement.blur();
    // Answered after the page's zero-delay timers, so the view has heard of the blur, or a redraw has taken the focus back.
    return new Promise((resolve) => setTimeout(() => resolve(!inSidebar()), 0));
  }));
}

/**
 * Gives a test the starting state: fixture sessions, default settings, no search, no open quick input, no notice, and
 * a refresh that has reached the screen, with the focus outside the sidebar (leaveSidebar).
 */
async function reset() {
  await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
  await vscode.commands.executeCommand('notifications.clearAll');
  // A test that hovered a row or pressed a button leaves the mouse there; the next test starts with it parked off the sidebar.
  await workbench.parkMouse(cdp);
  // A panel of an earlier test (a webview tab) would keep polling and writing into the next test's fake machine.
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  for (const terminal of vscode.window.terminals) terminal.dispose();
  for (const child of children) child.kill();
  // Empty the two folders, do not remove them: a watcher may hold them, and Windows then refuses the removal (ENOTEMPTY, CI run 50683807130).
  // Asynchronous: this runs inside the extension host, and a blocked thread cannot let go of a file that Familiar itself holds.
  for (const folder of ['projects', 'jobs']) await emptyTreeAsync(path.join(fixture.configDir, folder));
  fs.cpSync(CLAUDE_BACKUP, fixture.configDir, { recursive: true, preserveTimestamps: true });
  await removeTreeAsync(PENDING_FILE);
  await removeTreeAsync(fixture.panelLog);
  await removeTreeAsync(ATTACH_LOG);
  writeState(initialState);
  for (const key of settingKeys().filter((k) => !LAUNCHER_SETTINGS.has(k))) await familiar().update(key, undefined, vscode.ConfigurationTarget.Global);
  for (const command of ['familiar.clearSearch', 'workbench.view.extension.familiar', 'familiar.refresh']) {
    await pastTreeRace(command, () => vscode.commands.executeCommand(command));
  }
  resetCalls = cliCalls().length;
  await waitFor('the default sections and Background', async () => {
    const [rows, sections] = [(await workbench.paneRows(cdp, 'Background')) || [], await titles()];
    if (isDefaultBackground(rows) && JSON.stringify(sections) === JSON.stringify(DEFAULT_SECTIONS)) return true;
    throw new Error(`sections ${JSON.stringify(sections)}, Background rows ${JSON.stringify(rows.map((r) => r.text))}`);
  });
  await leaveSidebar();
}

module.exports = {
  leaveSidebar, attachLog, setAgent, fixture, MANIFEST, familiar, open, close, reset, screenshot, changeSessions, addBackground, startProcess, callsSinceReset, actionCallsSinceReset, expand, openRow, withoutPolling, agentsCalls, settle, cliCalls, panelRequests, panelQuery, windowRequests, backgroundTexts,
  cdp: () => cdp,
  rows: (title) => workbench.paneRows(cdp, title),
  titles,
  toasts: () => workbench.toasts(cdp),
  notices: (text) => workbench.notices(cdp, text),
  /**
   * The notices that contain `text`, without the ones VS Code raises by itself (the window runs with `--disable-extensions`, so it
   * says so; it can say it again at any moment, also after reset() cleared it). A test that counts notices counts these.
   */
  async ownNotices(text = '') {
    return (await workbench.notices(cdp, text)).filter((n) => !VSCODE_NOTICES.test(n.text));
  },
  clickNoticeButton: (text, label) => workbench.clickNoticeButton(cdp, text, label),
  clickRow: (title, text, options) => workbench.clickRow(cdp, title, text, options),
  /** Moves the mouse over the row of `title` whose text includes `text`; resolves the labels of the inline buttons it draws, in drawn order. */
  async hoverActions(title, text) {
    // A poll may redraw the row between the mouse move and the read, which drops the hover: read only while the row is hovered before and after.
    const read = await waitFor(`the row "${text}" in ${title} to be hovered`, async () => {
      if (!await workbench.hoverRow(cdp, title, text) || !await workbench.rowHovered(cdp, title, text)) return undefined;
      const drawn = (await workbench.rowActions(cdp, title, text) || []).map((a) => a.label);
      return await workbench.rowHovered(cdp, title, text) ? { drawn } : undefined;
    });
    return read.drawn;
  },
  /** The inline buttons the row shows now, `{ label, x, y, hit }` in drawn order (the mouse must be over the row). */
  async drawnActions(title, text) {
    return (await workbench.rowActions(cdp, title, text)) || [];
  },
  /**
   * Hovers the row, checks that its inline button `label` is drawn, then presses it with the mouse. With
   * `until` (a probe for the first observable effect, `what` names it) a press that did not reach the row's command is repeated (see clickUntilEffect).
   * A press with no effect on a row that was not replaced fails with what the page showed around the button (`actionDiagnostics`).
   */
  async clickAction(title, text, label, { until, what = 'the effect of the button' } = {}) {
    const press = async () => {
      const drawn = await module.exports.hoverActions(title, text);
      if (!drawn.includes(label)) throw new Error(`the row "${text}" draws ${JSON.stringify(drawn)}, not "${label}"`);
      // Pressed with the mouse, as a user does (press and release on the button's own centre), not with a script click on the element:
      // that skips the mouse events the page's own handlers see. The point is read and used at once; `hit` says nothing covers the button.
      const at = await waitFor(`the inline button "${label}" on "${text}" to be under the mouse point`, async () => {
        const button = ((await workbench.rowActions(cdp, title, text)) || []).find((a) => a.label === label);
        return button && button.hit ? button : undefined;
      });
      if (until) await workbench.trackRow(cdp, title, text, label);
      await cdp.click(at.x, at.y);
    };
    return until ? clickUntilEffect(press, { until, what, diagnose: () => workbench.actionDiagnostics(cdp, title, text, label) }) : press();
  },
  quickRows: () => workbench.quickRows(cdp),
  /** Types into the quick input once it has the keyboard focus (a keystroke sent earlier would go to the sidebar). */
  async type(text) {
    await waitFor('the quick input to take the focus', async () => {
      if (await workbench.quickInputFocused(cdp)) return true;
      throw new Error(`the focus is on ${await workbench.activeElementOf(cdp)}, the quick input shows ${JSON.stringify(await workbench.quickPlaceholder(cdp))}`);
    });
    await cdp.insertText(text);
  },
  press: (key) => workbench.press(cdp, key),
  quickPlaceholder: () => workbench.quickPlaceholder(cdp),
  NO_ROW_PICKER,
  /**
   * Types `text` in the open quick pick (once its placeholder is `prompt`, when given), waits until the box holds exactly that text
   * and the list is filtered to it (its first entry shows `shown`, the text itself by default), then takes the entry with Enter, and
   * waits until the pick has closed or changed (a second pick in a row reuses the same widget, so Enter must not reach it early).
   */
  async choose(text, shown = text, { prompt } = {}) {
    const state = async () => `placeholder ${JSON.stringify(await workbench.quickPlaceholder(cdp))}, text ${JSON.stringify(await workbench.quickValue(cdp))}, entries ${JSON.stringify((await workbench.quickRows(cdp)).slice(0, 5))}`;
    if (prompt) {
      await waitFor(`the quick pick "${prompt}"`, async () => {
        if ((await workbench.quickPlaceholder(cdp)) === prompt) return true;
        throw new Error(await state());
      });
    }
    await module.exports.type(text);
    await waitFor(`the quick pick to hold "${text}" and list "${shown}" first`, async () => {
      const [first] = await workbench.quickRows(cdp);
      if ((await workbench.quickValue(cdp)) === text && first && first.includes(shown)) return true;
      throw new Error(await state());
    });
    const before = await workbench.quickPlaceholder(cdp);
    await workbench.press(cdp, 'Enter');
    await waitFor(`the quick pick "${before}" to take "${shown}" and close or change`, async () => {
      if ((await workbench.quickPlaceholder(cdp)) !== before || (await workbench.quickRows(cdp)).length === 0) return true;
      throw new Error(await state());
    });
  },
};
