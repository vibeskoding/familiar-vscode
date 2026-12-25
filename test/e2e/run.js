'use strict';
// Launcher of the end-to-end tests: builds a fake machine (fake HOME, fake claude CLI, two project folders), downloads
// a pinned VS Code once into .vscode-test/, runs test/e2e/suite inside an Extension Development Host with Familiar loaded,
// and then checks Reload Window in a second window (reload-check.js), one window at a time.
// Usage: node test/e2e/run.js            (the npm script builds dist/extension.js first)
// Env: FAMILIAR_E2E_VSCODE  VS Code version to download (default: the pinned one in ./version.js; `stable` is accepted)
//      FAMILIAR_E2E_ONLY    run only the test files whose name contains this text, or one of several separated by commas (for example `states` or `panel-diffs,panel-flags`); the reload
//                           check and the dialog suite then run only when `reload` or `dialog` is one of them
//      FAMILIAR_E2E_FEATURES  chat panel suites: `all` runs every epic-tagged suite (the final run), `none` skips them, `e3,e4` runs those;
//                           unset, a suite runs when its epic is in the build and is skipped with the reason when not (lib/features.js)
//      FAMILIAR_E2E_HEADED  set to 1 to draw on the X display instead of Chromium's headless platform (Linux; CI uses it under xvfb-run)
// The run folder `.cache/e2e/run-*` holds the fake machine, the VS Code logs and failure screenshots; it is removed when
// every test passes and kept when one fails. Every window is guarded (../support/instance-guard.js): a killed run leaves none behind.
const cp = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { downloadAndUnzipVSCode, runTests } = require('@vscode/test-electron');
const { buildFixture } = require('./fixtures/build');
const { Cdp } = require('./lib/cdp');
const { bounded } = require('./lib/wait');
const { reloadCheck } = require('./reload-check');
const { trace } = require('./lib/trace');
const { spawnTerminalProcess } = require('./lib/terminal-process');
const { PINNED_VSCODE } = require('./version');
const { removeTreeBestEffort } = require('../support/remove-tree');
const { guardInstance } = require('../support/instance-guard');

const REPO = path.resolve(__dirname, '..', '..');
// Test double with the chat panel extension's public id: Familiar offers its "open in the chat panel" routes only when it exists.
const CHAT_PANEL_STUB = path.join(__dirname, 'fixtures', 'chat-panel-stub');
// Runs test/e2e/dialog-suite in a window without --extensionTestsPath: VS Code refuses modal dialogs in a window that has it (skipDialogs).
const DIALOG_RUNNER = path.join(__dirname, 'fixtures', 'dialog-runner');
const RESTORE_WINDOW_MS = 3000;
const E2E_CACHE = path.join(REPO, '.cache', 'e2e');
// Linux: software rendering and no sandbox (the sandbox helper needs root-owned permissions the unpacked build lacks).
// Chromium's headless Ozone platform then draws without a display server, so no X server (xvfb) is needed locally; CI
// sets FAMILIAR_E2E_HEADED=1 and runs under xvfb-run, as the VS Code documentation shows for extension tests.
// `--password-store=basic`: Familiar keeps the key that signs approval decisions in the editor's secret storage (feat/e5b-keys); the fake home has no OS
// keyring, and without this flag the storage never answers and the panel of a new session stays at "Still starting" (as on macOS below).
const LINUX_ARGS = ['--disable-gpu', '--no-sandbox', '--password-store=basic'];
// Electron 30 (VS Code 1.94) crashes with SIGSEGV on this platform when it creates a window, before any extension loads (verified
// 2026-12-21 with `--disable-extensions`): run such a build under an X server with FAMILIAR_E2E_HEADED=1, as CI does (docs/testing-e2e.md, "The floor").
const HEADLESS_ARG = '--ozone-platform=headless';
// macOS: the fake home folder has no login keychain, and a runner has no one to answer a keychain prompt ("Code Safe Storage"),
// so the mock keychain and the basic password store are used; no GPU, and no throttling of a window nobody looks at.
const MACOS_ARGS = ['--use-mock-keychain', '--password-store=basic', '--disable-gpu', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
// Bounds, so that a hang fails in minutes with its logs instead of ending in the CI job timeout. A normal run takes about
// 7 min in all with the chat panel suites (the suite about 6 min, 2026-12-23).
// FAMILIAR_E2E_SUITE_WATCHDOG_MS shortens the suite bound, to see the hung-window report without a real hang.
const SUITE_WATCHDOG_MS = Number(process.env.FAMILIAR_E2E_SUITE_WATCHDOG_MS) || 10 * 60 * 1000;
const RELOAD_WATCHDOG_MS = 3 * 60 * 1000;
const DIALOG_WATCHDOG_MS = Number(process.env.FAMILIAR_E2E_DIALOG_WATCHDOG_MS) || 4 * 60 * 1000;
const DIALOG_POLL_MS = 500;
const DIALOG_EXIT_MS = 10000;
const RUN_WATCHDOG_MS = 20 * 60 * 1000;
const DOWNLOAD_WATCHDOG_MS = 8 * 60 * 1000;
const ABORT_STEP_MS = 10000;

/** A free TCP port on the loopback interface (the Chrome DevTools port of the window under test). */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** The VS Code arguments of one run; every folder VS Code writes to lies inside the run folder. */
function launchArgs(fixture, port, logsPath) {
  const linux = process.platform === 'linux';
  const headless = linux && process.env.FAMILIAR_E2E_HEADED !== '1';
  return [
    fixture.workspace,
    `--user-data-dir=${fixture.userData}`,
    `--extensions-dir=${fixture.extensions}`,
    `--logsPath=${logsPath}`,
    `--remote-debugging-port=${port}`,
    '--disable-extensions',
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-telemetry',
    ...(linux ? LINUX_ARGS : []),
    ...(process.platform === 'darwin' ? MACOS_ARGS : []),
    ...(headless ? [HEADLESS_ARG] : []),
  ];
}

/**
 * The environment of a window: the fake machine on every OS, the fake CLI and the test hooks. The home folder is set for
 * every OS (os.homedir() reads HOME on macOS and Linux, USERPROFILE on Windows) and the Claude config folder is named
 * outright, so nothing can reach the runner's or the developer's real home.
 */
function windowEnv(fixture) {
  return {
    HOME: fixture.home,
    USERPROFILE: fixture.home,
    CLAUDE_CONFIG_DIR: fixture.configDir,
    FAKE_CLAUDE_STATE: fixture.stateFile,
    FAKE_CLAUDE_LOG: fixture.logFile,
    FAMILIAR_E2E_PANEL_LOG: fixture.panelLog,
    // Shortens the window in which Dismiss can still be undone (default 60 s; Familiar accepts only a shorter one).
    FAMILIAR_RESTORE_WINDOW_MS: String(RESTORE_WINDOW_MS),
  };
}

/**
 * Best effort when a window hangs: print the progress log, take a screenshot of the window over DevTools and ask the browser to
 * quit, each step bounded, so the run folder (kept for the CI artifact) says where it stopped.
 */
async function abortWindow(root, port, why) {
  console.error(`not ok ${why}`);
  try {
    console.error(`progress.log:\n${fs.readFileSync(path.join(root, 'progress.log'), 'utf8')}`);
  } catch {
    console.error('progress.log: none (the suite entry never ran)');
  }
  try {
    const cdp = await bounded('connecting for the screenshot', Cdp.connect(port, ABORT_STEP_MS), ABORT_STEP_MS);
    const { data } = await bounded('the screenshot', cdp.send('Page.captureScreenshot', { format: 'png' }), ABORT_STEP_MS);
    fs.writeFileSync(path.join(root, 'hung-window.png'), Buffer.from(data, 'base64'));
    await bounded('closing the browser', cdp.send('Browser.close'), ABORT_STEP_MS).catch(() => undefined);
    cdp.close();
  } catch (e) {
    console.error(`no screenshot of the hung window: ${e.message}`);
  }
}

/** The suite, inside one window: resolves true when every test passed, false when one failed, 'hung' when the window stopped answering. */
async function runSuite(vscodeExecutablePath, root) {
  // The fixture's running jobs: a process on a terminal (Windows reads no size, so the launcher itself stands in).
  const jobs = process.platform === 'win32' ? undefined : spawnTerminalProcess(path.dirname(root));
  const fixture = buildFixture(root, jobs ? { livePid: jobs.pid } : undefined);
  const port = await freePort();
  const logsPath = path.join(fixture.userData, 'logs');
  trace(root, 'launcher: starting the suite window');
  const guard = guardInstance(fixture.userData, { keepOnExit: true });
  try {
    await bounded(`the suite did not finish within ${SUITE_WATCHDOG_MS / 1000} s`, runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: [REPO, CHAT_PANEL_STUB],
      extensionTestsPath: path.join(__dirname, 'suite', 'index.js'),
      launchArgs: launchArgs(fixture, port, logsPath),
      extensionTestsEnv: {
        ...windowEnv(fixture),
        FAMILIAR_E2E_ONLY: process.env.FAMILIAR_E2E_ONLY || '',
        FAMILIAR_E2E_FEATURES: process.env.FAMILIAR_E2E_FEATURES || '',
        FAMILIAR_E2E_FIXTURE: JSON.stringify({ ...fixture, debugPort: port, logsPath }),
      },
    }), SUITE_WATCHDOG_MS);
    return true;
  } catch (e) {
    console.error(`The suite failed: ${e.message}`);
    if (/did not finish|timed out/.test(e.message)) {
      await abortWindow(root, port, e.message);
      return 'hung';
    }
    return false;
  } finally {
    if (jobs) jobs.kill();
    await guard.release({ keep: true });
  }
}

/** Reload Window in a second window without a test runner (see reload-check.js): resolves true when it holds. */
async function runReloadCheck(vscodeExecutablePath, root) {
  fs.mkdirSync(root, { recursive: true });
  const fixture = buildFixture(root);
  const port = await freePort();
  const args = [
    ...launchArgs(fixture, port, path.join(fixture.userData, 'logs')),
    `--extensionDevelopmentPath=${REPO}`,
    `--extensionDevelopmentPath=${CHAT_PANEL_STUB}`,
  ];
  trace(path.dirname(root), 'launcher: starting the reload-check window');
  const guard = guardInstance(fixture.userData, { keepOnExit: true });
  try {
    const run = reloadCheck({ executable: vscodeExecutablePath, args, env: windowEnv(fixture), port, note: (m) => trace(path.dirname(root), m) });
    for (const line of await bounded(`the reload check did not finish within ${RELOAD_WATCHDOG_MS / 1000} s`, run, RELOAD_WATCHDOG_MS)) console.log(line);
    return true;
  } catch (e) {
    console.error(`not ok Reload Window: ${e.message}`);
    if (/did not finish/.test(e.message)) await abortWindow(path.dirname(root), port, e.message);
    return false;
  } finally {
    await guard.release({ keep: true });
  }
}

/**
 * The dialog suite, in a window started like a user's (no test runner flag, so VS Code shows real modal dialogs) with fixtures/dialog-runner,
 * which runs test/e2e/dialog-suite and writes dialog-done.json. Resolves true when every test passed; prints the suite's report lines.
 */
async function runDialogSuite(vscodeExecutablePath, root) {
  const dir = path.join(root, 'dialog');
  fs.mkdirSync(dir, { recursive: true });
  // As in the suite window: an attach is made only at the size of the job's terminal, so the running jobs need one.
  const jobs = process.platform === 'win32' ? undefined : spawnTerminalProcess(path.dirname(dir));
  const fixture = buildFixture(dir, jobs ? { livePid: jobs.pid } : undefined);
  const port = await freePort();
  const logsPath = path.join(fixture.userData, 'logs');
  const logFile = path.join(dir, 'dialog-report.txt');
  const args = [
    ...launchArgs(fixture, port, logsPath),
    `--extensionDevelopmentPath=${REPO}`,
    `--extensionDevelopmentPath=${CHAT_PANEL_STUB}`,
    `--extensionDevelopmentPath=${DIALOG_RUNNER}`,
  ];
  const env = {
    ...process.env,
    ...windowEnv(fixture),
    FAMILIAR_E2E_DIALOG_RUN: '1',
    FAMILIAR_E2E_SUITE_DIR: path.join(__dirname, 'dialog-suite'),
    FAMILIAR_E2E_REPORT: 'results-dialog.txt',
    FAMILIAR_E2E_LOG_FILE: logFile,
    FAMILIAR_E2E_ONLY: '',
    FAMILIAR_E2E_FEATURES: process.env.FAMILIAR_E2E_FEATURES || '',
    FAMILIAR_E2E_FIXTURE: JSON.stringify({ ...fixture, debugPort: port, logsPath }),
  };
  trace(root, 'launcher: starting the dialog-suite window');
  // The window's own output (renderer and main process errors) is kept next to its logs: a hung window says why there.
  const output = fs.openSync(path.join(dir, 'window-output.txt'), 'a');
  const guard = guardInstance(fixture.userData, { keepOnExit: true });
  const child = cp.spawn(vscodeExecutablePath, args, { env, stdio: ['ignore', output, output] });
  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const force = setTimeout(() => child.kill('SIGKILL'), DIALOG_EXIT_MS);
    child.once('exit', () => { clearTimeout(force); resolve(); });
    return child.kill('SIGTERM');
  });
  const marker = path.join(dir, 'dialog-done.json');
  try {
    const end = Date.now() + DIALOG_WATCHDOG_MS;
    while (!fs.existsSync(marker)) {
      if (Date.now() > end) throw new Error(`the dialog suite did not finish within ${DIALOG_WATCHDOG_MS / 1000} s`);
      if (child.exitCode !== null) throw new Error(`the dialog-suite window exited (${child.exitCode}) before the suite finished`);
      await new Promise((resolve) => setTimeout(resolve, DIALOG_POLL_MS));
    }
    const result = JSON.parse(fs.readFileSync(marker, 'utf8'));
    if (fs.existsSync(logFile)) console.log(fs.readFileSync(logFile, 'utf8').trimEnd());
    if (!result.ok) console.error(`The dialog suite failed: ${result.error}`);
    return result.ok;
  } catch (e) {
    console.error(`not ok dialog suite: ${e.message}`);
    // A hung window: its progress log and a screenshot over DevTools say where it stopped (as for the main suite window).
    if (/did not finish/.test(e.message)) await abortWindow(dir, port, e.message);
    return false;
  } finally {
    if (jobs) jobs.kill();
    await stop();
    await guard.release({ keep: true });
  }
}

/** Which windows a `FAMILIAR_E2E_ONLY` value opens: parts name suite files, `reload` the reload check, `dialog` the dialog suite. */
function windowsOf(only) {
  if (!only) return { suite: true, reload: true, dialog: true };
  const parts = only.split(',');
  return { suite: parts.some((p) => p !== 'reload' && p !== 'dialog'), reload: parts.includes('reload'), dialog: parts.includes('dialog') };
}

async function main() {
  if (!fs.existsSync(path.join(REPO, 'dist', 'extension.js'))) throw new Error('dist/extension.js is missing: run `npm run build` first');
  fs.mkdirSync(E2E_CACHE, { recursive: true });
  const root = fs.mkdtempSync(path.join(E2E_CACHE, 'run-'));
  // Last resort: nothing below may keep the run alive past this bound; the CI step has its own, a little longer.
  setTimeout(() => {
    console.error(`not ok the whole run did not finish within ${RUN_WATCHDOG_MS / 1000} s; kept ${root}`);
    process.exit(1);
  }, RUN_WATCHDOG_MS).unref();
  trace(root, 'launcher: getting VS Code');
  const vscodeExecutablePath = await bounded('downloading VS Code', downloadAndUnzipVSCode({
    version: process.env.FAMILIAR_E2E_VSCODE || PINNED_VSCODE,
    cachePath: path.join(REPO, '.vscode-test'),
  }), DOWNLOAD_WATCHDOG_MS);

  // One window at a time: the second one starts after the first has ended.
  const windows = windowsOf(process.env.FAMILIAR_E2E_ONLY);
  const suitePassed = windows.suite ? await runSuite(vscodeExecutablePath, root) : true;
  if (suitePassed === 'hung') {
    // The window may still be open: no second window until someone has looked at the logs.
    console.error(`End-to-end run failed (hung window); kept ${root} (progress.log, hung-window.png, logs).`);
    process.exit(1);
  }
  const reloadPassed = windows.reload ? await runReloadCheck(vscodeExecutablePath, path.join(root, 'reload')) : true;
  // The dialog suite runs on a full run, or when `dialog` is named in FAMILIAR_E2E_ONLY.
  const dialogPassed = windows.dialog ? await runDialogSuite(vscodeExecutablePath, root) : true;
  if (!suitePassed || !reloadPassed || !dialogPassed) {
    console.error(`End-to-end run failed; kept ${root} (results.txt, logs, screenshots).`);
    process.exit(1);
  }
  // VS Code may still hold a log file for a moment on Windows; a passed run must not fail on its own cleanup.
  removeTreeBestEffort(root);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

// For tools/screenshots/capture.js, which opens the same kind of window and stops it with `abortWindow` when it hangs.
module.exports = { windowsOf, launchArgs, windowEnv, freePort, abortWindow, CHAT_PANEL_STUB, REPO };
