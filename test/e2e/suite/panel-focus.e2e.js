'use strict';
// Focus view in a real window (FC-TRN-10): no group and no row is ever open without a click. A DOM observer records every element of the
// transcript that says `aria-expanded="true"` while a turn runs and ends, tabs are switched and the conversation is replaced.
const assert = require('node:assert/strict');
const fs = require('fs');
const vscode = require('vscode');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const records = require('../lib/records');
const { PanelPage, cwdOf } = require('../lib/panel');
const { LOGIN, seed, makeIdle } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');

const APPEND_EVERY_MS = 300;
// More turns than the first page of a panel holds, so that scrolling up loads history.
const TURNS = 300;

const turn = (t, cwd, n) => {
  t.user(`Turn ${n}`);
  t.add('assistant', { message: { role: 'assistant', model: 'fake-model', content: [{ type: 'thinking', thinking: 'weighing it' }] } });
  t.tool('Bash', { command: `npm run step${n}`, description: `Step ${n}` }, 'ok');
  t.tool('Edit', { file_path: `${cwd}/src/b.js`, old_string: 'a', new_string: 'b' }, 'edited');
  t.tool('Bash', { command: 'false', description: 'Fails' }, 'boom', { isError: true });
  t.tool('Agent', { description: 'Look around', prompt: 'look', subagent_type: 'general-purpose' }, 'found it');
  t.text(`Done ${n}.`);
};

/** Records every element of the transcript that becomes open, from now on; what is open already counts too. */
const watch = (page) => page.inner((d, w) => {
  w.__opened = [];
  const root = d.getElementById('transcript');
  const note = () => {
    for (const el of root.querySelectorAll('[aria-expanded="true"]')) {
      const name = `${el.closest('.tx-item') ? el.closest('.tx-item').dataset.i : '?'} ${el.className}`;
      if (!w.__opened.includes(name)) w.__opened.push(name);
    }
  };
  new w.MutationObserver(note).observe(root, { subtree: true, childList: true, attributes: true });
  note();
  return true;
});
const opened = (page) => page.inner((d, w) => w.__opened);
const heads = (page) => page.inner((d) => d.querySelectorAll('#tx-rows .group-head').length);

/** The `/focus` command of the box, as the user types it; waits for the page to say the view is as asked. */
async function focusView(page, on) {
  if ((await page.inner((d) => d.body.dataset.focus === 'true')) === on) return;
  await page.setText('/focus');
  await page.key('Enter');
  await page.wait(`Focus view ${on ? 'on' : 'off'}`, (d, w, want) => d.body.dataset.focus === want, String(on));
}

describe('Chat panel: Focus view never opens by itself', needs('e2', 'e3'), () => {
  let page;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    records.stopAll();
    if (page) {
      if (!t.passed) await session.screenshot(t.name).catch(() => undefined);
      await focusView(page, false).catch(() => undefined);
      page.close();
      page = undefined;
    }
  });
  after(() => session.close());

  it('stays closed while a turn runs, grows, ends and the tab is switched away and back', async () => {
    const cwd = cwdOf(LOGIN);
    const file = seed(LOGIN, (t) => turn(t, cwd, 1));
    page = await PanelPage.open(LOGIN);
    await waitFor('the first group', async () => (await heads(page)) === 1);
    await focusView(page, true);
    await watch(page);
    const writer = records.grow(file, { sessionId: LOGIN.sessionId, cwd }, (t) => {
      turn(t, cwd, 2);
      t.user('Turn 3');
      t.tool('Bash', { command: 'sleep 60', description: 'Still running' });
    }, APPEND_EVERY_MS);
    await writer.done;
    await waitFor('the running group', async () => (await heads(page)) === 3);
    makeIdle(LOGIN);
    await page.wait('the turn to end', (d) => !d.querySelector('.tx-item.group[data-state="running"]'));
    assert.deepEqual(await opened(page), []);
    await session.screenshot('focus-on-turn-end');
    await vscode.commands.executeCommand('workbench.action.files.newUntitledFile');
    await vscode.commands.executeCommand('workbench.action.previousEditor');
    page.close();
    page = await PanelPage.open(LOGIN);
    await waitFor('the groups again', async () => (await heads(page)) === 3);
    await watch(page);
    assert.deepEqual(await opened(page), [], 'after the tab was away');
  });

  it('keeps a group closed that stands where a clicked one stood, when the conversation is replaced', async () => {
    const cwd = cwdOf(LOGIN);
    const file = seed(LOGIN, (t) => turn(t, cwd, 1));
    page = await PanelPage.open(LOGIN);
    await waitFor('the group', async () => (await heads(page)) === 1);
    await focusView(page, true);
    await page.click('#tx-rows .group-head');
    await page.wait('the clicked group to open', (d) => d.querySelector('#tx-rows .group-head[aria-expanded="true"]'));
    // Another conversation in the same file (a rewind or a rewrite by the CLI), shorter so that the reader sees the rewrite.
    const other = new records.Transcript({ sessionId: LOGIN.sessionId, cwd });
    other.user('New start');
    other.tool('Read', { file_path: `${cwd}/src/a.js` }, 'x');
    other.text('Read it.');
    fs.writeFileSync(file, other.text_());
    await page.wait('the new conversation', (d) => d.getElementById('tx-rows').innerText.includes('New start'));
    await watch(page);
    assert.deepEqual(await opened(page), []);
  });

  it('opens nothing while the older history loads, a very long message is drawn and the reader scrolls up', async () => {
    const cwd = cwdOf(LOGIN);
    seed(LOGIN, (t) => {
      for (let n = 1; n <= TURNS; n += 1) turn(t, cwd, n);
      t.user('Long one');
      t.text(`# Long\n\n${'A paragraph of the long reply.\n\n'.repeat(3000)}`);
      turn(t, cwd, TURNS + 1);
    });
    page = await PanelPage.open(LOGIN);
    await page.wait('a group', (d) => d.querySelector('#tx-rows .group-head'));
    await focusView(page, true);
    await watch(page);
    await waitFor('the first turn', () => page.inner((d) => {
      d.getElementById('tx-scroller').scrollTop = 0;
      return d.getElementById('tx-rows').innerText.includes('Turn 1\n');
    }));
    await session.screenshot('focus-on-history-top');
    assert.deepEqual(await opened(page), []);
  });
});
