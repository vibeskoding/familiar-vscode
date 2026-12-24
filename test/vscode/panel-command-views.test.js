'use strict';
// What the command views carry for the page (panel-commands.js): the rewind timeline, MCP chips with scope and approval, named modes, the frame
// shown while a slow view reads, and a failure drawn in that frame. PanelCommands on stubs and a fake editor; a fake config tree under .cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup, tempDir } = require('../core/helpers');
const { createFake, installFake } = require('./fake-vscode');

test.after(cleanup);

const MARKER = 'viewsecretmarker';
const SECRET = ['Pq7', MARKER, 'Zx9'].join('');
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
};

/** A config tree with every kind of server and a session whose prompts `prompts()` answers. */
function setup({ prompts = async () => [], facts = {}, addedDirs = () => [], draft = false, canPickFolder } = {}) {
  const root = tempDir('test-command-views-');
  const configDir = path.join(root, 'config');
  const cwd = path.join(root, 'work');
  write(path.join(configDir, 'settings.json'), { permissions: { defaultMode: 'plan', allow: ['Read'] }, env: { TOKEN: SECRET } });
  write(path.join(configDir, '.claude.json'), { mcpServers: { files: { command: '/usr/bin/npx', args: [SECRET], env: { K: SECRET } } } });
  write(path.join(cwd, '.mcp.json'), { mcpServers: { remote: { type: 'http', url: `https://example.com/${SECRET}?k=${SECRET}`, headers: { A: SECRET } }, off: { command: 'x' } } });
  write(path.join(cwd, '.claude', 'settings.json'), { permissions: { defaultMode: 'someNewMode' }, enabledMcpjsonServers: ['remote'], disabledMcpjsonServers: ['off'] });
  const fake = createFake({ folders: [cwd] });
  const hook = installFake(fake);
  const { PanelCommands } = require('../../src/vscode/panel-commands');
  const posted = [];
  const entry = { state: { sessionId: 's1', cwd }, tx: { inited: true, session: { epoch: 4, prompts } } };
  const composer = {
    state: () => ({ facts: { model: 'Opus 5.5', modelRaw: 'claude-opus-5-5', mode: 'plan', tokens: { used: 84000, limit: 200000 }, ...facts } }), draft: () => draft, addedDirs: async () => addedDirs({ root, cwd }),
    switchFacts: () => ({}), snapshot: () => undefined, folderTrusted: () => true, runCommand: async () => undefined, terminal: async () => undefined, note: (e, key, tone) => notes.push([key, tone]),
  };
  const asked = [];
  const notes = [];
  const picked = [];
  const commands = new PanelCommands({
    post: (e, m) => posted.push(m), composer, rewind: { ask: (e, at) => asked.push(at) }, input: { agentRow: async () => ({ cwd }) }, configDir,
    pickFolder: (e) => picked.push(e), ...(canPickFolder ? { canPickFolder } : {}),
  });
  return { commands, entry, posted, asked, notes, picked, root, cwd, configDir, executed: fake.state.executed, done: () => hook.uninstall() };
}

const viewOf = (posted) => posted.filter((m) => m.type === 'command.view').pop();

test('/mcp: each server has its transport, a scope badge and, for a project server, its approval; no secret reaches the page', async () => {
  const { commands, entry, posted, done } = setup();
  try {
    await commands.run(entry, 'mcp');
    const view = viewOf(posted);
    assert.equal(view.heading, 'MCP servers');
    assert.equal(view.icon, 'cv-plug');
    assert.deepEqual(view.sections[0].rows.map((r) => [r.label, r.hint, r.icon, r.chips.map((c) => `${c.text}:${c.tone || ''}`)]), [
      ['files', 'npx', 'cv-server', ['stdio:', 'User:scope']],
      ['remote', 'example.com', 'globe', ['http:', 'Approved:ok', 'Project:scope']],
      ['off', 'x', 'cv-server', ['stdio:', 'Rejected:error', 'Project:scope']],
    ]);
    assert.ok(!JSON.stringify(posted).includes(MARKER));
  } finally {
    done();
  }
});

test('/rewind: the current point first and not a target, then the messages newest first, numbered from the oldest, with their time', async () => {
  const at = Date.now() - 5 * 60000;
  const prompts = async () => [{ item: 9, text: 'third\nsecond line', at }, { item: 5, text: 'zweite Nachricht – ünïcode' }, { item: 1, text: 'first', at: at - 3600000 }];
  const { commands, entry, posted, asked, done } = setup({ prompts });
  try {
    await commands.run(entry, 'rewind');
    const rows = viewOf(posted).sections[0].rows;
    assert.deepEqual(rows.map((r) => [r.label, r.n, r.current, r.action]), [['Now', undefined, true, undefined], ['third', 3, undefined, 0], ['zweite Nachricht – ünïcode', 2, undefined, 1], ['first', 1, undefined, 2]]);
    assert.match(rows[1].time, /^\d\d:\d\d$|^\d+[mhd]$/);
    assert.match(rows[1].tip, /^\d{4}-\d\d-\d\d \d\d:\d\d [+-]\d\d:\d\d$/);
    assert.equal(rows[2].time, undefined, 'no time is made up for a record without one');
    await commands.act(entry, { seq: viewOf(posted).seq, id: 1 });
    assert.deepEqual(asked, [{ epoch: 4, item: 5 }]);
  } finally {
    done();
  }
});

test('/rewind with no message has no rows, so the page shows its empty state', async () => {
  const { commands, entry, posted, done } = setup();
  try {
    await commands.run(entry, 'rewind');
    assert.deepEqual(viewOf(posted).sections, []);
    assert.equal(viewOf(posted).note, 'No message to go back to yet');
  } finally {
    done();
  }
});

test('/permissions names a default mode the panel knows and leaves an unknown one as written; /status marks code-like values', async () => {
  const { commands, entry, posted, done } = setup();
  try {
    await commands.run(entry, 'permissions');
    assert.deepEqual(viewOf(posted).sections[0].rows.slice(1).map((r) => r.value), ['Plan only', 'someNewMode']);
    assert.deepEqual(viewOf(posted).sections.slice(2).map((s) => [s.heading, s.tone]), [['Allow', 'ok']]);
    await commands.run(entry, 'status');
    const rows = viewOf(posted).sections[0].rows;
    assert.deepEqual(rows.filter((r) => r.monoValue).map((r) => r.label), ['Folder', 'Session id']);
    assert.deepEqual(rows.find((r) => r.meter).meter, { used: 84000, limit: 200000 });
  } finally {
    done();
  }
});

/** A path as the views show it: the home folder as `~`. */
const shown = (dir, home = require('os').homedir()) => (dir.startsWith(home + path.sep) ? `~${dir.slice(home.length)}` : dir);

/** The settings files of a setup as they are on disk, to show a view writes none of them. */
const settingsOnDisk = ({ configDir, cwd }) => [path.join(configDir, 'settings.json'), path.join(cwd, '.claude', 'settings.json')].map((file) => fs.readFileSync(file, 'utf8'));

test('/permissions: a Directories section after the mode: the working folder marked, then each added folder with where it comes from', async () => {
  const added = ({ root, cwd }) => [
    { path: path.join(root, 'lib ünï'), source: 'session' }, { path: path.join(root, 'notes'), source: 'settings', scope: 'user' },
    { path: path.join(root, 'team'), source: 'settings', scope: 'project' }, { path: path.join(root, 'own'), source: 'settings', scope: 'local' }, { path: cwd, source: 'session' },
  ];
  const t = setup({ addedDirs: added });
  const { commands, entry, posted, done } = t;
  try {
    await commands.run(entry, 'permissions');
    const view = viewOf(posted);
    assert.deepEqual(view.sections.map((s) => s.heading), [undefined, 'Directories', 'Allow']);
    const dirs = view.sections[1].rows;
    assert.deepEqual(dirs.map((r) => [r.label, r.mono, r.chips.map((c) => `${c.text}:${c.tone}`)]), [
      [shown(t.cwd), true, ['Working folder:info']], [shown(path.join(t.root, 'lib ünï')), true, ['This session:info']], [shown(path.join(t.root, 'notes')), true, ['User:scope']],
      [shown(path.join(t.root, 'team')), true, ['Project:scope']], [shown(path.join(t.root, 'own')), true, ['Local:scope']],
    ], 'the working folder once, even when a record names it too');
    assert.ok(dirs.every((r) => Number.isInteger(r.action)), 'each folder opens on a click');
    assert.deepEqual(view.buttons.map((b) => b.label), ['Change permission mode', 'Add directory', 'Open user settings file', 'Open project settings file']);
  } finally {
    done();
  }
});

test('/permissions: no added folder still lists the working folder; a folder in the home is shown short', async () => {
  const { commands, entry, posted, done } = setup({ addedDirs: () => [{ path: path.join(require('os').homedir(), 'x'), source: 'session' }] });
  try {
    await commands.run(entry, 'permissions');
    assert.deepEqual(viewOf(posted).sections[1].rows.map((r) => r.label).slice(1), [path.join('~', 'x')]);
  } finally {
    done();
  }
  const empty = setup();
  try {
    await empty.commands.run(empty.entry, 'permissions');
    assert.deepEqual(viewOf(empty.posted).sections[1].rows.map((r) => r.chips[0].text), ['Working folder']);
  } finally {
    empty.done();
  }
});

test('/permissions: Add directory only when the picker can open, never in a chat that is still starting; its click opens the picker', async () => {
  const off = setup({ canPickFolder: () => false });
  try {
    await off.commands.run(off.entry, 'permissions');
    assert.ok(!viewOf(off.posted).buttons.some((b) => b.label === 'Add directory'));
  } finally {
    off.done();
  }
  const starting = setup({ draft: true });
  try {
    await starting.commands.run(starting.entry, 'permissions');
    assert.ok(!viewOf(starting.posted).buttons.some((b) => b.label === 'Add directory'));
    assert.equal(viewOf(starting.posted).sections[1].heading, 'Directories', 'the folders are still listed');
  } finally {
    starting.done();
  }
  const t = setup();
  try {
    const before = settingsOnDisk(t);
    await t.commands.run(t.entry, 'permissions');
    const view = viewOf(t.posted);
    await t.commands.act(t.entry, { seq: view.seq, id: view.buttons.find((b) => b.label === 'Add directory').action });
    assert.deepEqual(t.picked, [t.entry]);
    assert.deepEqual(settingsOnDisk(t), before, 'no settings file is written');
  } finally {
    t.done();
  }
});

test('/permissions: a click on a folder shows it; one that is gone is refused with a note, and nothing is opened', async () => {
  const { commands, entry, posted, notes, cwd, executed, done } = setup({ addedDirs: ({ root }) => [{ path: path.join(root, 'gone'), source: 'settings', scope: 'user' }] });
  try {
    await commands.run(entry, 'permissions');
    let view = viewOf(posted);
    await commands.act(entry, { seq: view.seq, id: view.sections[1].rows[0].action });
    assert.deepEqual(executed.map(([id, uri]) => [id, uri.fsPath]), [['revealInExplorer', cwd]], 'the working folder, in the Explorer: it is a workspace folder');
    await commands.run(entry, 'permissions');
    view = viewOf(posted);
    await commands.act(entry, { seq: view.seq, id: view.sections[1].rows[1].action });
    assert.equal(executed.length, 1);
    assert.deepEqual(notes, [['cmd.open.dirRefused', 'error']]);
  } finally {
    done();
  }
});

test('/autocompact: every size is a choice of one group with a short word, the saved one is current, and the label still says what a click does', async () => {
  const { commands, entry, posted, done } = setup();
  try {
    await commands.run(entry, 'autocompact');
    const buttons = viewOf(posted).buttons;
    assert.deepEqual(buttons.map((b) => [b.short, b.current]), [['Auto', true], ['100k', false], ['200k', false], ['400k', false], ['600k', false], ['800k', false], ['1m', false]]);
    assert.ok(buttons.every((b) => b.group === 'Window size' && /settings$/.test(b.label)));
  } finally {
    done();
  }
});

test('a view that reads slowly shows its frame first, with the seq of the view that follows; a quick one does not', async () => {
  const slow = () => new Promise((resolve) => setTimeout(() => resolve([]), 400));
  const { commands, entry, posted, done } = setup({ prompts: slow });
  try {
    await commands.run(entry, 'rewind');
    const [loading, view] = posted;
    assert.deepEqual([loading.type, loading.title, loading.heading, loading.icon], ['command.loading', '/rewind', 'Rewind', 'cv-rewind']);
    assert.equal(view.type, 'command.view');
    assert.equal(view.seq, loading.seq);
    posted.length = 0;
    await commands.run(entry, 'mcp');
    assert.deepEqual(posted.map((m) => m.type), ['command.view']);
  } finally {
    done();
  }
});

test('a slow view that fails says so in its frame; a quick failure still goes to the caller (the note under the box)', async () => {
  const slowFail = () => new Promise((resolve, reject) => setTimeout(() => reject(new Error('x')), 400));
  const { commands, entry, posted, done } = setup({ prompts: slowFail });
  try {
    await commands.run(entry, 'rewind');
    const view = viewOf(posted);
    assert.deepEqual([view.seq, view.tone, view.note, view.sections, view.buttons], [posted[0].seq, 'error', '/rewind could not be shown', [], []]);
    entry.tx.session.prompts = async () => { throw new Error('y'); };
    await assert.rejects(commands.run(entry, 'rewind'));
  } finally {
    done();
  }
});
