'use strict';
// Regenerates the README screenshots in docs/assets/screenshots/ from the synthetic data of the end-to-end tests: it opens the
// same kind of VS Code window as test/e2e/run.js (fake HOME, fake claude CLI, chat panel stand-in), then tools/screenshots/suite.js
// drives the sidebar over DevTools and saves one PNG per scene.
// Usage: node tools/screenshots/capture.js [output folder]     (default: docs/assets/screenshots; run `npm run build` first)
// The window is headless and gets no display variables, so nothing opens on a desktop. Needs the VS Code build of the end-to-end
// tests (test/e2e/version.js, downloaded into .vscode-test/ on the first run). Nothing real is read: no `~/.claude`, no `claude` process.
const fs = require('fs');
const path = require('path');
const { downloadAndUnzipVSCode, runTests } = require('@vscode/test-electron');
const { buildFixture } = require('../../test/e2e/fixtures/build');
const { launchArgs, windowEnv, freePort, CHAT_PANEL_STUB, REPO } = require('../../test/e2e/run');
const { bounded } = require('../../test/e2e/lib/wait');
const { PINNED_VSCODE } = require('../../test/e2e/version');

const SCRATCH = path.join(REPO, '.cache', 'screenshots');
const DEFAULT_OUT = path.join(REPO, 'docs', 'assets', 'screenshots');
const DOWNLOAD_WATCHDOG_MS = 8 * 60 * 1000;
const RUN_WATCHDOG_MS = 3 * 60 * 1000;
// The fixture lives inside this repository's .cache/: without `git.enabled: false` the Source Control icon would show the changes of
// the checkout. Newer VS Code builds also open a chat side bar and show its status bar entry: not part of Familiar's pictures.
const PICTURE_SETTINGS = { 'git.enabled': false, 'chat.disableAIFeatures': true, 'workbench.secondarySideBar.defaultVisibility': 'hidden' };
const DISPLAY_VARIABLES = ['DISPLAY', 'WAYLAND_DISPLAY', 'XDG_SESSION_TYPE'];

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
  const settings = JSON.parse(fs.readFileSync(fixture.settingsFile, 'utf8'));
  fs.writeFileSync(fixture.settingsFile, JSON.stringify({ ...settings, ...PICTURE_SETTINGS }, null, 2));
  const port = await freePort();
  const logsPath = path.join(fixture.userData, 'logs');
  await bounded(`the capture did not finish within ${RUN_WATCHDOG_MS / 1000} s`, runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: [REPO, CHAT_PANEL_STUB],
    extensionTestsPath: path.join(__dirname, 'suite.js'),
    launchArgs: launchArgs(fixture, port, logsPath),
    extensionTestsEnv: {
      ...windowEnv(fixture),
      FAMILIAR_E2E_FIXTURE: JSON.stringify({ ...fixture, debugPort: port, logsPath }),
      FAMILIAR_SCREENSHOTS_OUT: out,
    },
  }), RUN_WATCHDOG_MS);
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`Screenshots written to ${path.relative(REPO, out)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
