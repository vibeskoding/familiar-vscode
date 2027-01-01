'use strict';
// Open Terminal (src/vscode/folder-terminal.js): a plain terminal of the user's default profile in the folder a session works in now,
// from the chat's session menu and from a session's row in the sidebar. The only option given to createTerminal is the folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake, MANIFEST } = require('./fake-vscode');
const { setup, sid, DOCS } = require('./panel-fixture');
const { window, job } = require('./folders-fixture');
const { waitFor } = require('./harness');
const { menuFor, SWITCHES } = require('./when');
const { tempDir, cleanup } = require('../core/helpers');
const { MENU_ITEMS, parseInbound } = require('../../src/core/panel-protocol');
const panelHtml = require('../../src/core/panel-html');

const flush = () => new Promise((resolve) => setImmediate(resolve));
const folder = (...parts) => {
  const dir = path.join(tempDir('open-terminal-'), ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const optionsOf = (fake) => fake.state.terminals.map((t) => t.options);
const said = (fake) => fake.state.messages.map((m) => m.message);

test.after(cleanup);

/** The module against a fake editor: `run(cwd)` presses once. */
function host(options = {}) {
  const fake = createFake({ folders: [DOCS], ...options });
  const hook = installFake(fake);
  const module = require('../../src/vscode/folder-terminal');
  return { fake, module, run: (cwd) => module.openFolderTerminal(() => cwd, [DOCS]), done: () => hook.uninstall() };
}

test('a folder (spaces and Unicode) opens a terminal whose only option is cwd, shown with the keyboard; every press is a new one', async () => {
  const dir = folder('work docs ünï');
  const t = host();
  try {
    const shown = [];
    const create = t.fake.vscode.window.createTerminal;
    t.fake.vscode.window.createTerminal = (o) => Object.assign(create(o), { show: (preserveFocus) => shown.push(preserveFocus) });
    await t.run(dir);
    await t.run(dir);
    assert.deepEqual(optionsOf(t.fake), [{ cwd: dir }, { cwd: dir }]);
    assert.deepEqual(shown.slice(0, 2), [undefined, undefined], 'never preserving the focus elsewhere');
    assert.deepEqual(said(t.fake), []);
  } finally {
    t.done();
  }
});

test('no folder, a relative path, a NUL or a non-string: one notice and no terminal', async () => {
  const t = host();
  try {
    const bad = [undefined, '', 'work', '../etc', '~/x', `${DOCS}\0x`, 7];
    for (const cwd of bad) await t.run(cwd);
    assert.deepEqual(optionsOf(t.fake), []);
    assert.deepEqual(said(t.fake), bad.map(() => 'This session has no folder, so no terminal was opened.'));
  } finally {
    t.done();
  }
});

test('a folder that is gone, or is a file: one notice that names it, and no terminal in any other folder', async () => {
  const dir = folder('here');
  const file = path.join(dir, 'a-file');
  fs.writeFileSync(file, '');
  const t = host();
  try {
    const gone = [path.join(dir, 'removed'), file, path.join(file, 'below')];
    for (const cwd of gone) await t.run(cwd);
    assert.deepEqual(optionsOf(t.fake), []);
    assert.equal(said(t.fake).length, gone.length);
    for (const [i, cwd] of gone.entries()) assert.equal(said(t.fake)[i], `The folder ${cwd} no longer exists, so no terminal was opened.`);
  } finally {
    t.done();
  }
});

test('a network share that is not open in this window is not touched: one notice, no terminal', async () => {
  const t = host();
  try {
    await t.run('//evil.invalid/share/project');
    assert.deepEqual(optionsOf(t.fake), []);
    assert.deepEqual(said(t.fake), ['The folder //evil.invalid/share/project is on a network share that is not open in this window, so no terminal was opened.']);
  } finally {
    t.done();
  }
});

test('a folder that cannot be looked at (a link loop) is said, not opened', { skip: process.platform === 'win32' && 'needs symbolic links' }, async () => {
  const loop = path.join(folder('links'), 'loop');
  fs.symlinkSync(loop, loop);
  const t = host();
  try {
    await t.run(loop);
    assert.deepEqual(optionsOf(t.fake), []);
    assert.deepEqual(said(t.fake), [`The folder ${loop} cannot be reached, so no terminal was opened.`]);
  } finally {
    t.done();
  }
});

test('Restricted Mode: the reason with the trust button, no folder is looked up and no terminal opens', async () => {
  const t = host({ trusted: false });
  try {
    await t.module.openFolderTerminal(() => assert.fail('the folder must not be looked up'), [DOCS]);
    assert.deepEqual(optionsOf(t.fake), []);
    assert.match(said(t.fake)[0], /^Opening a terminal starts a shell in the folder of a session, which Restricted Mode does not allow\./);
  } finally {
    t.done();
  }
});

test('the page may name the item and nothing else, and the menu has it directly below Open Claude TUI', () => {
  assert.ok(MENU_ITEMS.includes('shell'));
  assert.equal(parseInbound({ v: 1, type: 'menu.run', item: 'shell', cwd: '/etc' }).cwd, undefined);
  const html = panelHtml.buildHtml({ cspSource: 'x', nonce: 'n'.repeat(16), scriptUri: 's', styleUri: 'c', title: 't' });
  const items = [...html.matchAll(/data-item="(\w+)"[^>]*>([^<]*)/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(items.slice(0, 2), [['terminal', 'Open Claude TUI'], ['shell', 'Open Terminal']]);
});

test('the sidebar menu has it on every session row, right after Open Claude TUI, also with that switched off; not in Restricted Mode or on parents', () => {
  const rows = [['background', 'background.bg.running.groupable'], ['projects', 'projects.saved.elsewhere'], ['projects', 'active.panelHere'], ['background', 'background.panelOther'],
    ['search', 'search.bg.stopped'], ['archived', 'archived'], ['archived', 'archived.running']];
  for (const [view, value] of rows) {
    const flags = { isWorkspaceTrusted: true, ...SWITCHES };
    const { context } = menuFor(value, { view: `familiar.${view}`, flags });
    assert.equal(context.includes('familiar.openTerminal'), true, value);
    assert.equal(menuFor(value, { view: `familiar.${view}`, flags: { isWorkspaceTrusted: true } }).context.includes('familiar.openTerminal'), true, `${value}: attach off`);
    assert.equal(menuFor(value, { view: `familiar.${view}`, flags: SWITCHES }).context.includes('familiar.openTerminal'), false, `${value}: untrusted`);
  }
  for (const value of ['folderGroup.background', 'projects.folder', 'projects.openGroup', 'background.group', 'search.hit']) {
    assert.equal(menuFor(value, { view: 'familiar.projects', flags: { isWorkspaceTrusted: true, ...SWITCHES } }).context.includes('familiar.openTerminal'), false, value);
  }
  // Directly below Open Claude TUI: nothing of the group sorts between the two.
  const group = MANIFEST.contributes.menus['view/item/context'].filter((e) => e.group.startsWith('1_open@')).sort((a, b) => a.group.split('@')[1] - b.group.split('@')[1]).map((e) => e.command);
  assert.equal(group.indexOf('familiar.openTerminal'), group.indexOf('familiar.attach') + 1);
  assert.equal(MANIFEST.contributes.commands.find((c) => c.command === 'familiar.openTerminal').title, 'Open Terminal');
});

/** A panel of session 1; resolves `{ t, panel, choose }`. `menu.run` is how the page asks. */
async function chat(cwd, { state = {}, settings } = {}) {
  const row = { sessionId: sid(1), cwd, name: 'One', kind: 'background', id: 'abcd1234', state: 'done' };
  const t = setup({ rows: { sessions: [row] }, fake: settings ? { settings } : {} });
  const panel = await t.open(1, { cwd });
  const entry = [...t.panels.entries.values()][0];
  Object.assign(entry, state);
  const choose = async () => {
    const before = t.fake.state.terminals.length + t.fake.state.messages.length;
    panel.send({ v: 1, type: 'menu.run', item: 'shell' });
    await waitFor(() => t.fake.state.terminals.length + t.fake.state.messages.length > before, 'a terminal or a notice');
    await flush();
  };
  return { t, panel, entry, choose };
}

test('chat menu: the folder the header shows (a cd or a worktree), else the job\'s; Open Claude TUI off changes nothing and no session is touched', async () => {
  const cwd = folder('job');
  const moved = folder('job', '.claude', 'worktrees', 'fix');
  for (const [state, want] of [[{}, cwd], [{ current: moved }, moved]]) {
    const { t, choose } = await chat(cwd, { state, settings: { 'familiar.attachInTerminal.enabled': false } });
    try {
      await choose();
      assert.deepEqual(optionsOf(t.fake), [{ cwd: want }]);
      assert.deepEqual(t.fake.state.executed.filter(([id]) => id.startsWith('familiar.')), []);
    } finally {
      t.cleanup();
    }
  }
});

test('chat menu: a current folder that was removed gets the notice, not the job\'s folder', async () => {
  const cwd = folder('job');
  const gone = path.join(cwd, 'removed');
  const { t, choose } = await chat(cwd, { state: { current: gone } });
  try {
    await choose();
    assert.deepEqual(optionsOf(t.fake), []);
    assert.ok(said(t.fake).includes(`The folder ${gone} no longer exists, so no terminal was opened.`));
  } finally {
    t.cleanup();
  }
});

test('chat menu of a chat not started yet: the folder it will start in', async () => {
  const cwd = folder('draft');
  const t = setup({ start: () => new Promise(() => {}) });
  try {
    const entry = t.panels.openDraft(cwd);
    await t.panels.menu.run(entry, 'shell');
    assert.deepEqual(optionsOf(t.fake), [{ cwd }]);
  } finally {
    t.cleanup();
  }
});

test('sidebar command: the folder the transcript last named, the row\'s own when that one is gone or there is no transcript', async () => {
  const t = window();
  try {
    const own = t.dir('own');
    const moved = t.dir('own', 'sub');
    const say = (n, cwd) => {
      t.write(own, sid(n));
      fs.appendFileSync(t.transcriptIn(own, sid(n)), `${JSON.stringify({ type: 'user', cwd, timestamp: new Date().toISOString() })}\n`);
    };
    say(1, moved);
    say(2, path.join(own, 'removed'));
    for (const n of [1, 2, 3]) await t.command('familiar.openTerminal', { session: job(n, { cwd: own }) });
    assert.deepEqual(optionsOf(t.run.fake), [{ cwd: moved }, { cwd: own }, { cwd: own }]);
    await t.command('familiar.openTerminal', { session: { sessionId: sid(4), cwd: path.join(own, 'removed') } });
    await t.command('familiar.openTerminal', { session: { sessionId: sid(5) } });
    assert.equal(optionsOf(t.run.fake).length, 3);
    assert.equal(t.messages('info').filter((m) => /no longer exists|has no folder/.test(m.message)).length, 2);
    assert.deepEqual(t.stub.calls.filter((a) => !['agents', '--version'].includes(a[0])), [], 'no session is touched');
  } finally {
    t.cleanup();
  }
});

/** Names a folder can have; Windows allows no colon in one. */
const HOSTILE = ['${pathSeparator}lnk', 'a ${userHome}', 'x${', ...(process.platform === 'win32' ? [] : ['a ${env:HOME}'])];
const PLAIN = ['$HOME', 'a{b}', '$ {c}', '{$'];
const VARIABLE = /holds \$\{, which Visual Studio Code would replace/;

test('a real folder whose name holds ${ opens no terminal, from Open Terminal or from a terminal that runs the CLI; $ and { alone are allowed', async () => {
  const t = host();
  const { Terminals } = require('../../src/vscode/terminals');
  const cli = new Terminals({ program: () => 'claude', onError: (e) => assert.fail(e.message), plan: async (file, args) => ({ file, args }) });
  try {
    for (const [i, name] of HOSTILE.entries()) {
      const dir = folder(name);
      await t.run(dir);
      assert.equal(await cli.open(`k${i}`, 'x', [], dir), undefined, name);
    }
    assert.deepEqual(optionsOf(t.fake), []);
    assert.equal(said(t.fake).filter((m) => VARIABLE.test(m)).length, HOSTILE.length * 2);
    for (const [i, name] of PLAIN.entries()) {
      const dir = folder(name);
      await t.run(dir);
      await cli.open(`p${i}`, 'x', [], dir);
      assert.deepEqual(optionsOf(t.fake).slice(-2).map((o) => o.cwd), [dir, dir], name);
    }
    assert.equal(said(t.fake).length, HOSTILE.length * 2);
  } finally {
    t.done();
  }
});

test('the page repeating Open Terminal gets one terminal per panel until a second has passed', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: 10000 });
  const cwd = folder('cooldown');
  const t = setup();
  try {
    const entry = { state: { cwd } };
    const other = { state: { cwd } };
    const press = (of = entry) => t.panels.menu.run(of, 'shell');
    const opened = () => t.fake.state.terminals.length;
    await Promise.all([press(), press(), press()]);
    assert.equal(opened(), 1, 'one in flight');
    context.mock.timers.tick(999);
    await press();
    assert.equal(opened(), 1, 'still cooling down');
    await press(other);
    assert.equal(opened(), 2, 'another panel has its own');
    context.mock.timers.tick(1);
    await press();
    assert.equal(opened(), 3);
  } finally {
    t.cleanup();
  }
});
