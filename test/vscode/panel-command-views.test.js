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
function setup({ prompts = async () => [], facts = {} } = {}) {
  const root = tempDir('test-command-views-');
  const configDir = path.join(root, 'config');
  const cwd = path.join(root, 'work');
  write(path.join(configDir, 'settings.json'), { permissions: { defaultMode: 'plan', allow: ['Read'] }, env: { TOKEN: SECRET } });
  write(path.join(configDir, '.claude.json'), { mcpServers: { files: { command: '/usr/bin/npx', args: [SECRET], env: { K: SECRET } } } });
  write(path.join(cwd, '.mcp.json'), { mcpServers: { remote: { type: 'http', url: `https://example.com/${SECRET}?k=${SECRET}`, headers: { A: SECRET } }, off: { command: 'x' } } });
  write(path.join(cwd, '.claude', 'settings.json'), { permissions: { defaultMode: 'someNewMode' }, enabledMcpjsonServers: ['remote'], disabledMcpjsonServers: ['off'] });
  const hook = installFake(createFake({ folders: [cwd] }));
  const { PanelCommands } = require('../../src/vscode/panel-commands');
  const posted = [];
  const entry = { state: { sessionId: 's1', cwd }, tx: { inited: true, session: { epoch: 4, prompts } } };
  const composer = {
    state: () => ({ facts: { model: 'Opus 5.5', modelRaw: 'claude-opus-5-5', mode: 'plan', tokens: { used: 84000, limit: 200000 }, ...facts } }), draft: () => false,
    switchFacts: () => ({}), snapshot: () => undefined, folderTrusted: () => true, runCommand: async () => undefined, terminal: async () => undefined, note: () => undefined,
  };
  const asked = [];
  const commands = new PanelCommands({ post: (e, m) => posted.push(m), composer, rewind: { ask: (e, at) => asked.push(at) }, input: { agentRow: async () => ({ cwd }) }, configDir });
  return { commands, entry, posted, asked, done: () => hook.uninstall() };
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
    assert.deepEqual(viewOf(posted).sections.slice(1).map((s) => [s.heading, s.tone]), [['Allow', 'ok']]);
    await commands.run(entry, 'status');
    const rows = viewOf(posted).sections[0].rows;
    assert.deepEqual(rows.filter((r) => r.monoValue).map((r) => r.label), ['Folder', 'Session id']);
    assert.deepEqual(rows.find((r) => r.meter).meter, { used: 84000, limit: 200000 });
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
