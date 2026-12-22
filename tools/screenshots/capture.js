'use strict';
// Regenerates the README screenshots in docs/assets/screenshots/ from the synthetic data of the end-to-end tests: it opens the
// same kind of VS Code window as test/e2e/run.js (fake HOME, fake claude CLI, chat panel stand-in), then tools/screenshots/suite.js
// drives the sidebar over DevTools and saves one PNG per scene.
// Usage: node tools/screenshots/capture.js [output folder]     (default: docs/assets/screenshots; run `npm run build` first)
// The window is headless and gets no display variables, so nothing opens on a desktop. Needs the VS Code build of the end-to-end
// tests (test/e2e/version.js, downloaded into .vscode-test/ on the first run). Nothing real is read: no `~/.claude`, no `claude` process.
const fs = require('fs');
const { execFileSync } = require('child_process');
const net = require('net');
const path = require('path');
const { downloadAndUnzipVSCode, runTests } = require('@vscode/test-electron');
const { buildFixture } = require('../../test/e2e/fixtures/build');
const { launchArgs, windowEnv, freePort, abortWindow, CHAT_PANEL_STUB, REPO } = require('../../test/e2e/run');
const { bounded } = require('../../test/e2e/lib/wait');
const { guardInstance } = require('../../test/support/instance-guard');
const { PINNED_VSCODE } = require('../../test/e2e/version');

const SCRATCH = path.join(REPO, '.cache', 'screenshots');
const DEFAULT_OUT = path.join(REPO, 'docs', 'assets', 'screenshots');
const DOWNLOAD_WATCHDOG_MS = 8 * 60 * 1000;
const RUN_WATCHDOG_MS = 3 * 60 * 1000;
// The fixture lives inside this repository's .cache/: without `git.enabled: false` the Source Control icon would show the changes of
// the checkout. Newer VS Code builds also open a chat side bar and show its status bar entry: not part of Familiar's pictures.
const PICTURE_SETTINGS = {
  'git.enabled': false, 'chat.disableAIFeatures': true, 'workbench.secondarySideBar.defaultVisibility': 'hidden',
  'workbench.colorTheme': 'Default Dark Modern', 'window.autoDetectColorScheme': false,
  // The pictures show the shipped defaults; the end-to-end fixture turns both approval settings off.
  'familiar.cards.keyAnswers': true, 'familiar.cards.terminalSessions': true,
};
const DISPLAY_VARIABLES = ['DISPLAY', 'WAYLAND_DISPLAY', 'XDG_SESSION_TYPE'];
const WINDOW_GONE_WAIT_MS = 10 * 1000;
const PORT_POLL_MS = 250;
const GIT_TIMEOUT_MS = 10 * 1000;

/** Resolves true when nothing listens on `port` of this machine any more, false once `waitMs` has passed. */
async function portClosed(port, waitMs) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const open = await new Promise((resolve) => {
      const socket = net.connect({ port, host: '127.0.0.1' });
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', () => resolve(false));
    });
    if (!open) return true;
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, PORT_POLL_MS));
  }
}

/** Makes the demo folder a repository of its own, so the panel's header names it and not the branch of this checkout. */
function ownRepository(folder) {
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { stdio: 'ignore', timeout: GIT_TIMEOUT_MS });
  git('init', '--initial-branch=main');
  git('-c', 'user.name=demo', '-c', 'user.email=demo@example.com', 'commit', '--allow-empty', '-m', 'Demo');
}

/**
 * Waits for `run`, the promise of the window's test run, for at most `watchdogMs`. When it does not settle in time, `stopWindow`
 * is called with the reason before the rejection goes on: the watchdog must not leave the window it started running. A run that
 * settled by itself (passed or failed) has ended its window, so `stopWindow` is not called for it. O(1).
 */
async function runWindowBounded(run, { what, watchdogMs, stopWindow }) {
  let ended = false;
  const mark = () => { ended = true; };
  run.then(mark, mark);
  try {
    return await bounded(what, run, watchdogMs);
  } catch (e) {
    if (!ended) {
      try {
        await stopWindow(e.message);
      } catch (stopError) {
        console.error(`could not stop the window: ${stopError.message}`);
      }
    }
    throw e;
  }
}

async function main() {
  const out = path.resolve(process.argv[2] || DEFAULT_OUT);
  if (!fs.existsSync(path.join(REPO, 'dist', 'extension.js'))) throw new Error('dist/extension.js is missing: run `npm run build` first');
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(SCRATCH, { recursive: true });
  const root = fs.mkdtempSync(path.join(SCRATCH, 'run-'));
  for (const name of DISPLAY_VARIABLES) delete process.env[name];
  const vscodeExecutablePath = await bounded('downloading VS Code', downloadAndUnzipVSCode({
    version: process.env.FAMILIAR_E2E_VSCODE || PINNED_VSCODE,
    cachePath: path.join(REPO, '.vscode-test'),
  }), DOWNLOAD_WATCHDOG_MS);
  const fixture = buildFixture(root);
  ownRepository(fixture.workspace);
  const settings = JSON.parse(fs.readFileSync(fixture.settingsFile, 'utf8'));
  fs.writeFileSync(fixture.settingsFile, JSON.stringify({ ...settings, ...PICTURE_SETTINGS }, null, 2));
  const port = await freePort();
  const logsPath = path.join(fixture.userData, 'logs');
  const stopWindow = async (why) => {
    await abortWindow(root, port, why);
    if (!(await portClosed(port, WINDOW_GONE_WAIT_MS))) console.error(`the VS Code window still answers on port ${port}: stop it by hand (kept ${root})`);
  };
  const guard = guardInstance(fixture.userData, { keepOnExit: true });
  await runWindowBounded(runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: [REPO, CHAT_PANEL_STUB],
    extensionTestsPath: path.join(__dirname, 'suite.js'),
    launchArgs: launchArgs(fixture, port, logsPath),
    extensionTestsEnv: {
      ...windowEnv(fixture),
      // The panel shortens paths under the home folder to `~`: with the run folder as home, the demo folders read `~/work/alpha`.
      HOME: fixture.root,
      USERPROFILE: fixture.root,
      FAMILIAR_E2E_FIXTURE: JSON.stringify({ ...fixture, debugPort: port, logsPath }),
      FAMILIAR_SCREENSHOTS_OUT: out,
    },
  }), { what: `the capture did not finish within ${RUN_WATCHDOG_MS / 1000} s`, watchdogMs: RUN_WATCHDOG_MS, stopWindow });
  await guard.release();
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`Screenshots written to ${path.relative(REPO, out)}`);
}

module.exports = { runWindowBounded, portClosed };

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
