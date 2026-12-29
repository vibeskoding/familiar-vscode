'use strict';
// The row of the session the user is in is the selected row of every section that draws it, in the drawn window
// (src/vscode/active-session-mark.js). It follows the active editor tab, waits for a closed folder or section instead of opening it, takes no
// focus, and leaves what the user selects alone until another session is active.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND, SAVED } = require('../fixtures/data');
const session = require('../lib/session');
const { sessionArg } = require('../lib/panel');
const { needs } = require('../lib/features');
const { bounded, waitFor } = require('../lib/wait');
const { openPane, rowPoint } = require('../lib/workbench');
const { VIEW_TYPE } = require('../../../src/vscode/session-editor');

const DRAG_MS = 5000;
const CTRL = process.platform === 'darwin' ? 4 : 2;
const [LOGIN, BILLING, NOTES] = BACKGROUND;
const [, NESTED] = SAVED;

/** The selected rows as `<section>: <text>`, the folders that are open, the sections that are closed, and whether the sidebar has the focus. */
const drawn = () => session.cdp().evaluate(() => {
  const panes = [...document.querySelectorAll('.part.sidebar .pane')].map((pane) => ({
    title: pane.querySelector('.pane-header .title').textContent.trim(), header: pane.querySelector('.pane-header'), rows: [...pane.querySelectorAll('.monaco-list-row')],
  }));
  const named = (wanted) => panes.flatMap(({ title, rows }) => rows.filter(wanted).map((row) => `${title}: ${row.querySelector('.label-name').textContent}`)).sort();
  return {
    selected: named((row) => row.classList.contains('selected')), open: named((row) => row.getAttribute('aria-expanded') === 'true'),
    closed: panes.filter(({ header }) => header.getAttribute('aria-expanded') === 'false').map(({ title }) => title),
    focused: Boolean(document.activeElement && document.activeElement.closest('.part.sidebar')),
  };
});

/** Waits until the selected rows are exactly `expected`; `sections` limits the check to these. */
const selected = (expected, sections = ['Background', 'Projects']) => waitFor(`the selection on ${JSON.stringify(expected)}`, async () => {
  const now = await drawn();
  const rows = now.selected.filter((at) => sections.some((title) => at.startsWith(`${title}: `)));
  if (JSON.stringify(rows) === JSON.stringify([...expected].sort())) return now;
  throw new Error(`drawn: ${JSON.stringify(now)}`);
});
/** The orange of `familiar.activeSession` in a dark and in a light theme, as the page computes it. */
const ORANGE = ['rgb(255, 154, 31)', 'rgb(160, 74, 0)'];
/** The rows of the sidebar with an orange text, as `<section>: <text>`. */
const orange = () => session.cdp().evaluate((colours) => [...document.querySelectorAll('.part.sidebar .pane')].flatMap((pane) =>
  [...pane.querySelectorAll('.monaco-list-row .label-name')].filter((name) => colours.includes(getComputedStyle(name).color))
    .map((name) => `${pane.querySelector('.pane-header .title').textContent.trim()}: ${name.textContent}`)).sort(), ORANGE);
const coloured = (expected) => waitFor(`the orange text on ${JSON.stringify(expected)}`, async () => {
  const now = await orange();
  if (JSON.stringify(now) === JSON.stringify([...expected].sort())) return true;
  throw new Error(`orange: ${JSON.stringify(now)}`);
});
const everywhere = ({ name }) => [`Background: ${name}`, `Projects: ${name}`];
const openPanel = (row) => vscode.commands.executeCommand('familiar.openPanel', sessionArg(row));
const collapseFolders = async () => {
  for (const view of ['projects', 'background']) await vscode.commands.executeCommand(`familiar.collapseAll.${view}`);
};
/** Clicks the header of section `title`, which opens or closes it. */
const clickHeader = async (title) => {
  const at = await session.cdp().evaluate((wanted) => {
    const header = [...document.querySelectorAll('.part.sidebar .pane-header .title')].find((h) => h.textContent.trim() === wanted);
    const box = header.getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  }, title);
  await session.cdp().click(at.x, at.y);
};
const labels = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((tab) => tab.label));

describe('The active session is the selected row of every section', needs('e2', 'e8'), () => {
  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
    await collapseFolders();
    await waitFor('both sessions in Projects', async () => {
      const texts = (await session.rows('Projects')).map((r) => r.text);
      return [LOGIN, BILLING].every((s) => texts.some((text) => text.includes(s.name)));
    });
  });
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(async () => {
    // The files after this one, in the same window, start with every folder closed.
    await collapseFolders();
    session.close();
  });

  it('selects its row in Projects and in Background at once, follows a tab switch, and takes no focus; an editor that is no session changes nothing', async () => {
    await openPanel(LOGIN);
    assert.equal((await selected(everywhere(LOGIN))).focused, false, 'the sidebar takes no focus');
    await coloured(everywhere(LOGIN));
    await openPanel(BILLING);
    await selected(everywhere(BILLING));
    await coloured(everywhere(BILLING));
    await vscode.commands.executeCommand('workbench.action.previousEditor');
    await selected(everywhere(LOGIN));
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: 'notes' }));
    await session.settle();
    assert.equal((await selected(everywhere(LOGIN))).focused, false);
    assert.equal(vscode.window.activeTextEditor.document.getText(), 'notes');
  });

  it('selects the closed folder the row is in without opening it, and the row once the user opens the folder; closed again, the folder', async () => {
    await openPanel(NESTED);
    await selected(['Projects: docs'], ['Projects']);
    await session.settle();
    assert.deepEqual((await selected(['Projects: docs'], ['Projects'])).open, []);
    await session.expand('Projects', 'docs');
    await selected([`Projects: ${NESTED.title}`], ['Projects']);
    await session.clickRow('Projects', 'docs', { twistie: true });
    await selected(['Projects: docs'], ['Projects']);
    await openPanel(NOTES);
    assert.deepEqual((await selected(['Background: beta'], ['Background'])).open, []);
    // By its label, which also selects the folder.
    for (const expected of [NOTES.name, 'beta', NOTES.name]) {
      await session.clickRow('Background', 'beta');
      await selected([`Background: ${expected}`], ['Background']);
      await session.settle();
      await selected([`Background: ${expected}`], ['Background']);
    }
  });

  it('opens no section and does not leave another view container: the row is selected when the section is shown', async () => {
    await clickHeader('Background');
    try {
      await waitFor('Background to be closed', async () => (await drawn()).closed.includes('Background'));
      await openPanel(LOGIN);
      await selected([`Projects: ${LOGIN.name}`], ['Projects']);
      await session.settle();
      assert.ok((await drawn()).closed.includes('Background'));
    } finally {
      await openPane(session.cdp(), 'Background');
    }
    await selected(everywhere(LOGIN));
    await vscode.commands.executeCommand('workbench.view.explorer');
    const familiarShown = async () => (await session.titles()).includes('Background');
    await waitFor('the Explorer', async () => !await familiarShown());
    await openPanel(BILLING);
    await session.settle();
    assert.equal(await familiarShown(), false);
    await vscode.commands.executeCommand('workbench.view.extension.familiar');
    await selected(everywhere(BILLING));
  });

  it('leaves what the user selects alone, one row or several, until another session is active', async () => {
    await openPanel(LOGIN);
    await selected(everywhere(LOGIN));
    await session.clickRow('Background', 'beta');
    const folder = ['Background: beta', `Projects: ${LOGIN.name}`];
    await selected(folder);
    await session.settle();
    await selected(folder);
    const cdp = session.cdp();
    const at = await rowPoint(cdp, 'Background', BILLING.name);
    for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1, modifiers: CTRL });
    const several = [...folder, `Background: ${BILLING.name}`];
    await selected(several);
    await session.settle();
    await selected(several);
    await openPanel(BILLING);
    await selected(everywhere(BILLING));
  });

  it('is selected again when its row went away and came back', async () => {
    await openPanel(LOGIN);
    await selected(everywhere(LOGIN));
    let row;
    session.changeSessions((all) => {
      row = all.find((s) => s.sessionId === LOGIN.sessionId);
      return all.filter((s) => s !== row);
    });
    await waitFor('the row to go', async () => !(await session.backgroundTexts()).some((text) => text.includes(LOGIN.name)));
    session.changeSessions((all) => [row, ...all]);
    await selected([`Background: ${LOGIN.name}`], ['Background']);
  });

  it('follows a terminal tab, and a terminal of the panel area that takes the focus leaves the selection where it is', async () => {
    await vscode.commands.executeCommand('familiar.attach', sessionArg(LOGIN));
    await selected(everywhere(LOGIN));
    const other = vscode.window.createTerminal({ name: 'other', location: vscode.TerminalLocation.Panel });
    other.show();
    await waitFor('the other terminal to be the active one', () => vscode.window.activeTerminal === other);
    await session.settle();
    await selected(everywhere(LOGIN));
    await vscode.commands.executeCommand('workbench.action.closePanel');
  });

  it('a row dropped on the editor area does nothing, as before; dropped on the one of another window it opens its session there: never an error tab', async () => {
    const cdp = session.cdp();
    const from = await rowPoint(cdp, 'Projects', LOGIN.name);
    const to = await cdp.evaluate(() => {
      const box = document.querySelector('.part.editor').getBoundingClientRect();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
    });
    // DevTools hands over the drag's data instead of starting a drag of the operating system, and plays it back on the target.
    const dragged = new Promise((resolve) => cdp.on('Input.dragIntercepted', resolve));
    const mouse = (type, at) => cdp.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', buttons: 1, clickCount: 1 });
    const drop = async (data) => {
      for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, ...to, data });
    };
    await cdp.send('Input.setInterceptDrags', { enabled: true });
    let data;
    try {
      await mouse('mousePressed', from);
      await mouse('mouseMoved', { x: from.x + 10, y: from.y + 10 });
      await mouse('mouseMoved', { x: from.x + 20, y: from.y + 20 });
      ({ data } = await bounded('the drag to start', dragged, DRAG_MS));
      await drop(data);
      await mouse('mouseReleased', to);
    } finally {
      await cdp.send('Input.setInterceptDrags', { enabled: false });
    }
    await session.settle();
    assert.deepEqual(labels(), [], 'VS Code knows the drag as one of a tree of this window, which has nothing for an editor');
    // The same data without that knowledge is what another window gets.
    await drop(data);
    await waitFor('only the tab of the session', () => {
      if (JSON.stringify(labels()) === JSON.stringify([LOGIN.name])) return true;
      throw new Error(`tabs: ${JSON.stringify(labels())}`);
    });
    await selected(everywhere(LOGIN));
  });

  it('a file that an editor association sends to the editor of session rows opens as text', async () => {
    const file = path.join(session.fixture.root, 'associated.md');
    fs.writeFileSync(file, 'plain');
    const workbench = vscode.workspace.getConfiguration('workbench');
    await workbench.update('editorAssociations', { '*.md': VIEW_TYPE }, vscode.ConfigurationTarget.Global);
    try {
      await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file));
      await waitFor('one text tab of the file', () => {
        const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs);
        if (tabs.length === 1 && tabs[0].input instanceof vscode.TabInputText && tabs[0].label === 'associated.md') return true;
        throw new Error(`tabs: ${JSON.stringify(labels())}`);
      });
    } finally {
      await workbench.update('editorAssociations', undefined, vscode.ConfigurationTarget.Global);
    }
  });
});
