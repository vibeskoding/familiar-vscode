'use strict';
// The plugin panel in a real window: what plugins of the CLI draw above its input box is read once when a tab of a session at rest opens, and
// shown in a tray behind the message box; the button of the box hides it, a drawn button is pressed in the session, and a panel the CLI hides
// is shown by the button. None of it opens a terminal for the user. Where no screen can be read (Windows) there is no tray.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const session = require('../lib/session');
const { PanelPage } = require('../lib/panel');
const { seed, basicConversation, listedIdle, inputActivity } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');

const ROW = { id: '0d0de010', sessionId: '77777777-7777-4777-8777-777777777710', name: 'A session with a plugin', state: 'done', status: 'idle', alive: true, ageMs: 60000, detail: 'Waiting for you', reply: 'Done.' };
const BAND = ['Build of main', '✓ lint      12s', '✓ unit      1m 04s', 'Focus ████████░░░░ 14:32', '[ open ]'];
const itReadable = process.platform !== 'win32' ? it : () => undefined;

describe('Chat panel: the plugin panel', needs('e2', 'e3', 'e4'), () => {
  let page;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  itReadable('a tab of a session at rest shows what its plugins draw, as text, hides it, presses a button and shows a panel the CLI hides, with no terminal', async () => {
    session.addBackground(ROW);
    session.setAgent(ROW.id, { mode: 'default', band: BAND });
    seed(ROW, basicConversation);
    await listedIdle(ROW);
    page = await PanelPage.open(ROW);
    await page.wait('the plugin panel', (d) => !d.getElementById('plugin-panel').hidden);
    const shown = await page.inner((d) => ({
      tiles: [...d.querySelectorAll('#plugin-panel .plg-tiles li')].map((tile) => [tile.firstChild.getAttribute('aria-label'), ...[...tile.children].slice(1).map((part) => part.textContent)]),
      bar: d.querySelector('#plugin-panel progress').value,
      buttons: [...d.querySelectorAll('#plugin-panel button')].map((button) => button.getAttribute('aria-label')),
    }));
    assert.deepEqual(shown, { tiles: [['✓', 'lint', '12s'], ['✓', 'unit', '1m 04s']], bar: 8 / 12, buttons: ['open'] });
    await page.click('#plg-toggle');
    await page.wait('the hidden tray', (d) => d.getElementById('plugin-panel').hidden && d.getElementById('plg-toggle').title === 'Show plugin panel, 67%');
    await page.click('#plg-toggle');
    await page.wait('the tray again', (d) => !d.getElementById('plugin-panel').hidden);
    const active = vscode.window.activeTerminal;
    await page.click('#plugin-panel .plg-btn');
    await page.wait('the button as the plugin left it', (d) => d.querySelector('#plugin-panel .plg-btn').textContent === 'pressed');
    // The user hides the panel in the CLI, in a terminal or on the phone.
    session.setAgent(ROW.id, { bandHidden: true });
    await page.click('#plg-toggle');
    await page.wait('the hidden tray', (d) => d.getElementById('plugin-panel').hidden);
    await page.click('#plg-toggle');
    await page.wait('the panel the CLI hid', (d) => !d.getElementById('plugin-panel').hidden && d.getElementById('plg-toggle').getAttribute('aria-busy') === 'false' && d.querySelector('#plugin-panel .plg-btn') !== null && d.querySelector('#plg-toggle').title === 'Hide plugin panel');
    await waitFor('the keys', () => inputActivity().some((entry) => entry.frame === 'pluginPanel'));
    assert.deepEqual(inputActivity().filter((entry) => entry.kind === 'frame').map((entry) => entry.frame), ['click', 'pluginPanel'], 'one click and the two keys, nothing else');
    assert.equal(vscode.window.activeTerminal, active, 'no terminal was shown to the user');
  });
});
