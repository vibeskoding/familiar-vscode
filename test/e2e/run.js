'use strict';
// Launcher of the end-to-end tests: builds a fake machine (fake HOME, fake claude CLI, two project folders), downloads
// a pinned VS Code once into .vscode-test/, runs test/e2e/suite inside an Extension Development Host with Familiar loaded,
// and then checks Reload Window in a second window (reload-check.js), one window at a time.
// Usage: node test/e2e/run.js            (the npm script builds dist/extension.js first)
// Env: FAMILIAR_E2E_VSCODE  VS Code version to download (default: the pinned one in ./version.js; `stable` is accepted)
//      FAMILIAR_E2E_ONLY    run only the test files whose name contains this text (for example `states`) and not the reload
//                           check; `reload` runs only the reload check
//      FAMILIAR_E2E_HEADED  set to 1 to draw on the X display instead of Chromium's headless platform (Linux; CI uses it under xvfb-run)
// The run folder `.cache/e2e/run-*` holds the fake machine, the VS Code logs and failure screenshots; it is removed when
// every test passes and kept when one fails.
const fs = require('fs');
const net = require('net');
const path = require('path');
const { downloadAndUnzipVSCode, runTests } = require('@vscode/test-electron');
const { buildFixture } = require('./fixtures/build');
const { reloadCheck } = require('./reload-check');
const { PINNED_VSCODE } = require('./version');

const REPO = path.resolve(__dirname, '..', '..');
// Test double with the chat panel extension's public id: Familiar offers its "open in the chat panel" routes only when it exists.
const CHAT_PANEL_STUB = path.join(__dirname, 'fixtures', 'chat-panel-stub');
const RESTORE_WINDOW_MS = 3000;
const E2E_CACHE = path.join(REPO, '.cache', 'e2e');
// Linux: software rendering and no sandbox (the sandbox helper needs root-owned permissions the unpacked build lacks).
// Chromium's headless Ozone platform then draws without a display server, so no X server (xvfb) is needed locally; CI
// sets FAMILIAR_E2E_HEADED=1 and runs under xvfb-run, as the VS Code documentation shows for extension tests.
const LINUX_ARGS = ['--disable-gpu', '--no-sandbox'];
const HEADLESS_ARG = '--ozone-platform=headless';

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
    // Shortens the window in which Remove from Background can still be undone (default 60 s; Familiar accepts only a shorter one).
    FAMILIAR_RESTORE_WINDOW_MS: String(RESTORE_WINDOW_MS),
  };
}

/** The suite, inside one window: resolves true when every test passed. */
async function runSuite(vscodeExecutablePath, root) {
  const fixture = buildFixture(root);
  const port = await freePort();
  const logsPath = path.join(fixture.userData, 'logs');
  try {
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: [REPO, CHAT_PANEL_STUB],
      extensionTestsPath: path.join(__dirname, 'suite', 'index.js'),
      launchArgs: launchArgs(fixture, port, logsPath),
      extensionTestsEnv: {
        ...windowEnv(fixture),
        FAMILIAR_E2E_ONLY: process.env.FAMILIAR_E2E_ONLY || '',
        FAMILIAR_E2E_FIXTURE: JSON.stringify({ ...fixture, debugPort: port, logsPath }),
      },
    });
    return true;
  } catch (e) {
    console.error(`The suite failed: ${e.message}`);
    return false;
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
  try {
    for (const line of await reloadCheck({ executable: vscodeExecutablePath, args, env: windowEnv(fixture), port })) console.log(line);
    return true;
  } catch (e) {
    console.error(`not ok Reload Window: ${e.message}`);
    return false;
  }
}

async function main() {
  if (!fs.existsSync(path.join(REPO, 'dist', 'extension.js'))) throw new Error('dist/extension.js is missing: run `npm run build` first');
  fs.mkdirSync(E2E_CACHE, { recursive: true });
  const root = fs.mkdtempSync(path.join(E2E_CACHE, 'run-'));
  const vscodeExecutablePath = await downloadAndUnzipVSCode({
    version: process.env.FAMILIAR_E2E_VSCODE || PINNED_VSCODE,
    cachePath: path.join(REPO, '.vscode-test'),
  });

  // One window at a time: the second one starts after the first has ended.
  const only = process.env.FAMILIAR_E2E_ONLY;
  const suitePassed = only === 'reload' ? true : await runSuite(vscodeExecutablePath, root);
  const reloadPassed = only && only !== 'reload' ? true : await runReloadCheck(vscodeExecutablePath, path.join(root, 'reload'));
  if (!suitePassed || !reloadPassed) {
    console.error(`End-to-end run failed; kept ${root} (results.txt, logs, screenshots).`);
    process.exit(1);
  }
  fs.rmSync(root, { recursive: true, force: true });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
