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

test('/autocompact shows the window and types a size only on the click, once', async () => {
  const { t, panel, input } = await open();
  try {
    ask(panel, 'autocompact');
    await waitFor(() => views(panel).length === 1, 'the view');
    assert.match(views(panel)[0].note, /saves it in your user settings/);
    assert.deepEqual(input.sent, []);
    click(panel, views(panel)[0], 'Save 200k to settings');
    click(panel, views(panel)[0], 'Save 400k to settings');
    await waitFor(() => input.sent.length > 0, 'the command');
    assert.deepEqual(input.sent, ['/autocompact 200k']);
  } finally {
    t.cleanup();
  }
});

test('pickers, History and the other controls are opened on the page', async () => {
  const { t, panel, input } = await open();
  try {
    for (const name of ['model', 'effort', 'resume']) ask(panel, name);
    await waitFor(() => panel.got('command.open').length === 3, 'the controls');
    assert.deepEqual(panel.got('command.open').map((m) => m.target), ['model', 'effort', 'history']);
    assert.deepEqual(input.sent, []);
  } finally {
    t.cleanup();
  }
});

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
