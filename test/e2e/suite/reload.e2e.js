'use strict';
// After Reload Window every expandable node of Projects, Background and Archived is collapsed (needs the background-ux
// change). Reload Window restarts the extension host, which is where the tests run, so this test runs in two phases:
//  1. in the window as the other tests left it: open a node in each of the three sections, leave a marker file, and run
//     the command Reload Window. The extension host ends here and the window starts a new one.
//  2. suite/index.js sees the marker and runs only this file in the new extension host (the launcher's test run starts
//     again with every reload): it reads the three sections and checks that no node is open.
// The file is registered once (no repetition), and index.js runs it last.
const assert = require('node:assert/strict');
const fs = require('fs');
const { describe, it, before, afterEach, after } = require('node:test');
const vscode = require('vscode');
const session = require('../lib/session');
const { waitFor } = require('../lib/wait');

const SECTIONS = [['Projects', 'docs'], ['Background', 'beta'], ['Archived', 'beta']];
const RELOAD_TIMEOUT_MS = 30000;
const expandable = async (title) => ((await session.rows(title)) || []).filter((r) => r.expanded !== null);

describe('Reload Window', () => {
  const reloaded = fs.existsSync(session.fixture.reloadMarker);
  before(() => session.open());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('collapses every expandable node of Projects, Background and Archived', async () => {
    if (!reloaded) {
      await session.reset();
      for (const [title, folder] of SECTIONS) await session.expand(title, folder);
      for (const [title] of SECTIONS) {
        assert.ok((await expandable(title)).some((r) => r.expanded === 'true'), `${title} has an open node before the reload`);
      }
      fs.writeFileSync(session.fixture.reloadMarker, 'reloading');
      vscode.commands.executeCommand('workbench.action.reloadWindow');
      await waitFor('the window to reload (this extension host ends with it)', () => false, { timeoutMs: RELOAD_TIMEOUT_MS });
      return;
    }
    for (const [title] of SECTIONS) {
      await waitFor(`${title} drawn with an expandable node`, async () => (await expandable(title)).length > 0);
      const open = (await expandable(title)).filter((r) => r.expanded !== 'false').map((r) => r.text);
      assert.deepEqual(open, [], `${title}: no node is open after the reload`);
    }
  });
});
