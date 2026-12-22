'use strict';
// The shared start and stop of the media page tests.
const browser = require('./browser');
const { cleanup } = require('../core/helpers');

function setup(test) {
  const executable = browser.findBrowser();
  const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
  browser.requireBrowser(test, executable);
  const context = { skip };
  test.before(async () => {
    if (skip) return;
    browser.ensureBuilt();
    context.server = await browser.startServer();
    context.chrome = await browser.launchBrowser(executable);
  });
  test.after(async () => {
    if (context.chrome) await context.chrome.close();
    if (context.server) await context.server.close();
    cleanup();
  });
  return context;
}

module.exports = { setup };
