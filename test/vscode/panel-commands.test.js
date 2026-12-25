'use strict';
// A bare slash command in the panel: nothing is typed, the panel's control or view opens, and only a click on a button types anything.
// Fake editor and input channel; a fake config folder under .cache; no terminal, no CLI, no real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { setup, sid, DOCS } = require('./panel-fixture');

test.after(cleanup);

function makeInput() {
  const sent = [];
  const revealed = [];
  const row = { jobId: 'aa000001', cwd: DOCS, state: 'done', row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1), cwd: DOCS } };
  return {
    available: true, sent, revealed, tracking: false,
    agentRow: async () => row, records: async () => [], commands: async () => undefined, poll: async () => undefined,
    send: async (sessionId, text) => {
      sent.push(text);
      return { status: 'sent' };
    },
    reveal: async (sessionId) => {
      revealed.push(sessionId);
      return 'shown';
    },
  };
}

async function open() {
  const input = makeInput();
  const configDir = path.join(tempDir('test-commands-config-'), 'claude');
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify({ permissions: { allow: ['Read'] } }));
  const t = setup({ input, configDir });
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
  return { t, panel, input, configDir };
}

const views = (panel) => panel.got('command.view');
/** A path as the views show it: the home folder as `~`. */
const shown = (dir, home = require('os').homedir()) => (dir.startsWith(home + path.sep) ? `~${dir.slice(home.length)}` : dir);
const type = (panel, text) => panel.send({ v: 1, type: 'composer.send', text, clientId: 'c1', attachments: [] });
const ask = (panel, name) => panel.send({ v: 1, type: 'command.run', name });
const click = (panel, view, label) => {
  const found = view.buttons.find((b) => b.label === label) || view.sections.flatMap((s) => s.rows).find((r) => r.label === label);
  assert.ok(found, `${label} in ${JSON.stringify(view.buttons.map((b) => b.label))}`);
  panel.send({ v: 1, type: 'command.act', seq: view.seq, id: found.action });
};

test('a screen command sent as text is not typed and its bubble goes', async () => {
  const { t, panel, input } = await open();
  try {
    type(panel, '/permissions');
    await waitFor(() => views(panel).length === 1, 'the view');
    assert.deepEqual(panel.got('input.dropped').map((m) => m.clientId), ['c1']);
    assert.equal(views(panel)[0].title, '/permissions');
    assert.ok(views(panel)[0].sections.some((s) => s.rows.some((r) => r.label === 'Read')));
    assert.deepEqual([input.sent, input.revealed], [[], []]);
  } finally {
    t.cleanup();
  }
});

test('/permissions lists the folders the Manage Directory list has: the working folder, then one the user settings add, with its badge', async () => {
  const input = makeInput();
  const configDir = path.join(tempDir('test-commands-dirs-'), 'claude');
  const shared = path.join(path.dirname(configDir), 'shared ünï');
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify({ permissions: { allow: ['Read'], additionalDirectories: [shared] } }));
  const t = setup({ input, configDir });
  try {
    const panel = await t.open(1);
    await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
    ask(panel, 'permissions');
    await waitFor(() => views(panel).length === 1, 'the view');
    const section = views(panel)[0].sections.find((s) => s.heading === 'Directories');
    assert.deepEqual(section.rows.map((r) => [r.label, r.chips.map((c) => c.text)]), [[shown(DOCS), ['Working folder']], [shown(shared), ['User']]]);
    assert.ok(section.rows.every((r) => Number.isInteger(r.action)), 'each folder opens on a click');
  } finally {
    t.cleanup();
  }
});

test('the same command with an argument is typed', async () => {
  const { t, panel, input } = await open();
  try {
    type(panel, '/autocompact 500k');
    await waitFor(() => input.sent.includes('/autocompact 500k'), 'the command');
    assert.equal(views(panel).length, 0);
  } finally {
    t.cleanup();
  }
});

test('a terminal-only command opens nothing until its button is clicked, and writes no settings', async () => {
  const { t, panel, input, configDir } = await open();
  try {
    const before = fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8');
    ask(panel, 'login');
    await waitFor(() => views(panel).length === 1, 'the view');
    assert.match(views(panel)[0].note, /CLI itself/);
    assert.deepEqual([input.sent, input.revealed], [[], []]);
    click(panel, views(panel)[0], 'Open terminal');
    await waitFor(() => input.sent.includes('/login'), 'the command');
    assert.deepEqual(input.revealed, [], 'the channel shows the terminal when the screen opens');
    assert.equal(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'), before);
  } finally {
    t.cleanup();
  }
});

test('/autocompact opens the window choice of the context popover: no view, nothing typed, no settings written', async () => {
  const { t, panel, input, configDir } = await open();
  try {
    const before = fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8');
    ask(panel, 'autocompact');
    await waitFor(() => panel.got('command.open').length === 1, 'the popover');
    assert.deepEqual(panel.got('command.open').map((m) => m.target), ['window']);
    assert.deepEqual([views(panel).length, input.sent], [0, []]);
    assert.equal(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'), before, 'opening it never writes');
  } finally {
    t.cleanup();
  }
});

test('pickers and the other controls are opened on the page', async () => {
  const { t, panel, input } = await open();
  try {
    for (const name of ['model', 'effort']) ask(panel, name);
    await waitFor(() => panel.got('command.open').length === 2, 'the controls');
    assert.deepEqual(panel.got('command.open').map((m) => m.target), ['model', 'effort']);
    assert.deepEqual(input.sent, []);
  } finally {
    t.cleanup();
  }
});

for (const name of ['resume', 'continue']) {
  test(`/${name} opens the session list, typed or asked for, and leaves this chat's History alone`, async () => {
    const { t, panel, input } = await open();
    try {
      const picks = () => t.fake.state.executed.filter(([id]) => id === 'familiar.switchSession').length;
      type(panel, `/${name}`);
      await waitFor(() => picks() === 1, 'the session list');
      ask(panel, name);
      await waitFor(() => picks() === 2, 'the session list again');
      assert.deepEqual([panel.got('command.open'), views(panel), input.sent], [[], [], []]);
    } finally {
      t.cleanup();
    }
  });
}

test('every read-only view opens without typing or showing anything', async () => {
  const { t, panel, input } = await open();
  try {
    const names = ['rewind', 'usage', 'status', 'help', 'memory', 'mcp', 'hooks', 'config', 'fast', 'copy', 'theme', 'context'];
    for (const name of names) {
      const before = views(panel).length;
      ask(panel, name);
      await waitFor(() => views(panel).length > before, name);
    }
    assert.deepEqual(views(panel).map((v) => v.title), names.map((name) => `/${name}`));
    assert.deepEqual([input.sent, input.revealed], [[], []]);
    assert.deepEqual(panel.got('composer.notice'), []);
  } finally {
    t.cleanup();
  }
});

test('Close screen says what came of it, and offers the terminal only when the screen was not read', async () => {
  const { t, panel, input } = await open();
  try {
    for (const [result, text, action] of [['closed', 'The screen is closed', undefined], ['unverified', 'Familiar cannot tell what this screen is', 'terminal']]) {
      input.closeScreen = async () => result;
      const before = panel.got('composer.notice').length;
      panel.send({ v: 1, type: 'composer.closeScreen' });
      await waitFor(() => panel.got('composer.notice').length > before, result);
      const note = panel.got('composer.notice').pop();
      assert.ok(note.text.startsWith(text), note.text);
      assert.equal(note.action, action);
    }
    assert.deepEqual(input.sent, []);
  } finally {
    t.cleanup();
  }
});

test('a file of a view that stopped being safe to follow is not opened on the click', async () => {
  const { t, panel, configDir } = await open();
  try {
    const file = path.join(configDir, 'CLAUDE.md');
    fs.writeFileSync(file, 'x');
    const opened = [];
    t.fake.vscode.window.showTextDocument = async (uri) => opened.push(uri.fsPath);
    ask(panel, 'memory');
    await waitFor(() => views(panel).length === 1, 'the view');
    const row = views(panel)[0].sections[0].rows.find((r) => r.label.endsWith('CLAUDE.md'));
    // The file became a link that cannot be followed to its end after the list was made.
    fs.rmSync(file);
    fs.symlinkSync(file, file);
    panel.send({ v: 1, type: 'command.act', seq: views(panel)[0].seq, id: row.action });
    await waitFor(() => panel.got('composer.notice').length > 0, 'the note');
    assert.match(panel.got('composer.notice').pop().text, /not opened/);
    assert.deepEqual(opened, []);
  } finally {
    t.cleanup();
  }
});

/** A new chat whose session is still starting; `ready()` lets it start and attach. */
async function openStarting() {
  const input = makeInput();
  const configDir = path.join(tempDir('test-commands-config-'), 'claude');
  fs.mkdirSync(configDir, { recursive: true });
  let ready;
  const started = new Promise((resolve) => {
    ready = () => resolve({ ok: true, jobId: 'aa000001', sessionId: sid(1), row: { id: 'aa000001', kind: 'background', sessionId: sid(1), cwd: DOCS } });
  });
  const t = setup({ input, configDir, start: () => started });
  t.panels.openNew(DOCS).catch(() => {});
  await waitFor(() => t.all.length === 1, 'the draft tab');
  const panel = t.all[0];
  panel.send({ v: 1, type: 'ready' });
  await waitFor(() => panel.got('composer.session').some((m) => m.draft === true), 'the footer facts of a new chat');
  return { t, panel, input, ready };
}

test('a new chat that is still starting: a bare command as the first message is not held or typed', async () => {
  const { t, panel, input } = await openStarting();
  try {
    type(panel, '/rewind');
    await waitFor(() => views(panel).length === 1, 'the view');
    assert.equal(views(panel)[0].title, '/rewind');
    assert.deepEqual(panel.got('input.dropped').map((m) => m.clientId), ['c1']);
    assert.deepEqual(panel.got('queue.items').flatMap((m) => m.items), []);
    assert.deepEqual(input.sent, []);
  } finally {
    t.cleanup();
  }
});

test('a new chat: what needs the session says why; what needs the terminal offers no button yet; read-only views work', async () => {
  const { t, panel, input } = await openStarting();
  try {
    for (const name of ['agents', 'tasks', 'diff', 'export', 'add-dir', 'login', 'usage', 'mcp', 'permissions', 'memory']) {
      const before = views(panel).length;
      ask(panel, name);
      await waitFor(() => views(panel).length > before, name);
      const view = views(panel).pop();
      if (!['memory', 'permissions', 'usage', 'mcp'].includes(name)) assert.match(view.note, /not started yet/, name);
      assert.ok(!view.buttons.some((b) => /terminal|permission mode/i.test(b.label)), `${name}: ${view.buttons.map((b) => b.label)}`);
    }
    assert.deepEqual([input.sent, input.revealed], [[], []]);
    assert.deepEqual(panel.got('composer.notice'), []);
  } finally {
    t.cleanup();
  }
});

test('a new chat: a model picked before the session runs is held and typed once the session is there', async () => {
  const { t, panel, input, ready } = await openStarting();
  try {
    ask(panel, 'model');
    await waitFor(() => panel.got('command.open').length === 1, 'the picker');
    panel.send({ v: 1, type: 'composer.model', model: 'claude-haiku-5-5' });
    await waitFor(() => panel.got('queue.items').some((m) => m.items.some((i) => i.text === '/model claude-haiku-5-5')), 'the held command');
    assert.deepEqual(input.sent, []);
    ready();
    await waitFor(() => input.sent.includes('/model claude-haiku-5-5'), 'the command after the start');
    assert.deepEqual(input.sent, ['/model claude-haiku-5-5']);
  } finally {
    t.cleanup();
  }
});
