'use strict';
// Launcher of the end-to-end tests: builds a fake machine (fake HOME, fake claude CLI, two project folders), downloads
// a pinned VS Code once into .vscode-test/, and runs test/e2e/suite inside an Extension Development Host with Familiar loaded.
// Usage: node test/e2e/run.js            (the npm script builds dist/extension.js first)
// Env: FAMILIAR_E2E_VSCODE  VS Code version to download (default: the pinned one below)
//      FAMILIAR_E2E_HEADED  set to 1 to show the window instead of running it headless (Linux)
// The run folder `.cache/e2e/run-*` holds the fake machine, the VS Code logs and failure screenshots; it is removed when
// every test passes and kept when one fails.
const fs = require('fs');
const net = require('net');
const path = require('path');
const { downloadAndUnzipVSCode, runTests } = require('@vscode/test-electron');
const { buildFixture } = require('./fixtures/build');

const REPO = path.resolve(__dirname, '..', '..');
const PINNED_VSCODE = '1.151.1';
const E2E_CACHE = path.join(REPO, '.cache', 'e2e');
// Chromium's headless Ozone platform draws without a display server, so no X server (xvfb) is needed on Linux.
const HEADLESS_ARGS = ['--ozone-platform=headless', '--disable-gpu', '--no-sandbox'];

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
  const headless = process.platform === 'linux' && process.env.FAMILIAR_E2E_HEADED !== '1';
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
    ...(headless ? HEADLESS_ARGS : []),
  ];
}

async function main() {
  if (!fs.existsSync(path.join(REPO, 'dist', 'extension.js'))) throw new Error('dist/extension.js is missing: run `npm run build` first');
  fs.mkdirSync(E2E_CACHE, { recursive: true });
  const root = fs.mkdtempSync(path.join(E2E_CACHE, 'run-'));
  const fixture = buildFixture(root);
  const port = await freePort();
  const logsPath = path.join(fixture.userData, 'logs');
  const vscodeExecutablePath = await downloadAndUnzipVSCode({
    version: process.env.FAMILIAR_E2E_VSCODE || PINNED_VSCODE,
    cachePath: path.join(REPO, '.vscode-test'),
  });

  try {
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: REPO,
      extensionTestsPath: path.join(__dirname, 'suite', 'index.js'),
      launchArgs: launchArgs(fixture, port, logsPath),
      extensionTestsEnv: {
        HOME: fixture.home,
        FAKE_CLAUDE_STATE: fixture.stateFile,
        FAKE_CLAUDE_LOG: fixture.logFile,
        FAMILIAR_E2E_FIXTURE: JSON.stringify({ ...fixture, debugPort: port, logsPath }),
      },
    });
  } catch (e) {
    console.error(`End-to-end run failed; kept ${root} (results.txt, logs, screenshots).`);
    throw e;
  }
  fs.rmSync(root, { recursive: true, force: true });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
