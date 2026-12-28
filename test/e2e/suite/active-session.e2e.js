'use strict';
// The session the user is in is highlighted on every row it has in the sidebar, in the drawn window: the text takes the theme's list
// highlight colour and a sign stands at the end of the row (src/vscode/active-session.js). It follows the active editor tab, leaves with an
// editor that is no session, and reaches the rows of a folder that is expanded later. The sidebar takes no focus and selects no row for it.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { BACKGROUND, SAVED } = require('../fixtures/data');
const session = require('../lib/session');
const { sessionArg } = require('../lib/panel');
const { needs } = require('../lib/features');
const { bounded, waitFor } = require('../lib/wait');
const { rowPoint } = require('../lib/workbench');

const DRAG_MS = 5000;
const [LOGIN, BILLING, NOTES] = BACKGROUND;
const [, NESTED] = SAVED;

/** The rows drawn highlighted, as `<section>: <text>`, and the ones the tree selected; a label's own decoration sets its colour. */
const drawn = () => session.cdp().evaluate(() => {
  const probe = document.querySelector('.monaco-workbench').appendChild(document.createElement('i'));
  probe.style.color = 'var(--vscode-list-highlightForeground)';
  const highlight = getComputedStyle(probe).color;
  probe.remove();
  const rows = [...document.querySelectorAll('.part.sidebar .pane')].flatMap((pane) => {
    const title = pane.querySelector('.pane-header .title').textContent.trim();
    return [...pane.querySelectorAll('.monaco-list-row')].map((row) => {
      const label = row.querySelector('.monaco-icon-label');
      const after = getComputedStyle(label, '::after').content;
      const badge = label.querySelector('.monaco-decoration-badge-content');
      return {
        at: `${title}: ${row.querySelector('.label-name').textContent}`, coloured: getComputedStyle(label).color === highlight,
        signed: Boolean(badge && badge.textContent.trim()) || !['none', 'normal', '""'].includes(after), selected: row.classList.contains('selected'),
      };
    });
  });
  return {
    marked: rows.filter((r) => r.coloured && r.signed).map((r) => r.at).sort(), half: rows.filter((r) => r.coloured !== r.signed).map((r) => r.at),
    selected: rows.filter((r) => r.selected).map((r) => r.at), focused: Boolean(document.activeElement && document.activeElement.closest('.part.sidebar')),
  };
});

/** Waits until exactly the rows `expected` are highlighted. */
const marked = (expected) => waitFor(`the highlight on ${JSON.stringify(expected)}`, async () => {
  const now = await drawn();
  if (JSON.stringify(now.marked) === JSON.stringify([...expected].sort()) && !now.half.length) return now;
  throw new Error(`drawn: ${JSON.stringify(now)}`);
});
const everywhere = ({ name }) => [`Background: ${name}`, `Projects: ${name}`];
const openPanel = (row) => vscode.commands.executeCommand('familiar.openPanel', sessionArg(row));

describe('The active session is highlighted on all its rows', needs('e2', 'e8'), () => {
  before(() => session.open());
  beforeEach(async () => {
    await session.reset();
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
    for (const view of ['projects', 'background']) await vscode.commands.executeCommand(`familiar.collapseAll.${view}`);
    session.close();
  });

  it('marks its row in Projects and in Background at once, follows a tab switch, and goes with an editor that is no session', async () => {
    await marked([]);
    await openPanel(LOGIN);
    const first = await marked(everywhere(LOGIN));
    assert.deepEqual([first.selected, first.focused], [[], false], 'no row is selected and the sidebar takes no focus');
    await openPanel(BILLING);
    await marked(everywhere(BILLING));
    await vscode.commands.executeCommand('workbench.action.previousEditor');
    await marked(everywhere(LOGIN));
    await session.settle();
    await marked(everywhere(LOGIN));
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: 'notes' }));
    await marked([]);
  });

  it('is there when a closed folder is expanded later, and a click in the sidebar keeps it', async () => {
    await openPanel(NESTED);
    await marked([]);
    await session.expand('Projects', 'docs');
    await marked([`Projects: ${NESTED.title}`]);
    await openPanel(NOTES);
    await marked([]);
    await session.expand('Background', 'beta');
    await marked([`Background: ${NOTES.name}`]);
  });

  it('follows a terminal tab, and a terminal of the panel area that takes the focus leaves the mark where it is', async () => {
    await vscode.commands.executeCommand('familiar.attach', sessionArg(LOGIN));
    await marked(everywhere(LOGIN));
    const other = vscode.window.createTerminal({ name: 'other', location: vscode.TerminalLocation.Panel });
    other.show();
    await waitFor('the other terminal to be the active one', () => vscode.window.activeTerminal === other);
    await session.settle();
    await marked(everywhere(LOGIN));
    await vscode.commands.executeCommand('workbench.action.closePanel');
  });

  it('a row dropped on the editor area does nothing, as before; dropped on the one of another window it opens its session there: never an error tab', async () => {
    const cdp = session.cdp();
    const from = await rowPoint(cdp, 'Projects', LOGIN.name);
    const to = await cdp.evaluate(() => {
      const box = document.querySelector('.part.editor').getBoundingClientRect();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
    });
    const labels = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((tab) => tab.label));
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
    await marked(everywhere(LOGIN));
  });
});
