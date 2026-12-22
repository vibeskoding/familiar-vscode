'use strict';
// A launcher to be killed by instance-guard.test.js: starts one instance, writes its profile folder and pid to FAMILIAR_REPORT and waits.
// `browser` starts a headless browser as the page tests do; `window` starts a stand-in that names its profile the way VS Code does and
// has a child that does not. Under `node --test` this file is a test file's process.
const { spawn } = require('child_process');
const fs = require('fs');
const { tempDir } = require('../../core/helpers');
const { guardInstance } = require('../../support/instance-guard');

const HOLD_MS = 60000;
const CHILD = `setTimeout(() => {}, ${HOLD_MS})`;
const WINDOW = `const c = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(CHILD)}]); process.on('SIGTERM', () => {}); require('fs').writeFileSync(process.env.FAMILIAR_REPORT + '.child', String(c.pid)); ${CHILD}`;

async function start(kind) {
  if (kind === 'browser') {
    const browser = require('../../page/browser');
    return (await browser.launchBrowser(browser.findBrowser())).profile;
  }
  const profile = tempDir('test-window-');
  guardInstance(profile);
  spawn(process.execPath, ['-e', WINDOW, '--', `--user-data-dir=${profile}`], { stdio: 'ignore' });
  return profile;
}

start(process.env.FAMILIAR_KIND).then((profile) => {
  fs.writeFileSync(`${process.env.FAMILIAR_REPORT}.tmp`, `${profile}\n${process.pid}`);
  fs.renameSync(`${process.env.FAMILIAR_REPORT}.tmp`, process.env.FAMILIAR_REPORT);
  setTimeout(() => process.exit(0), HOLD_MS);
});
