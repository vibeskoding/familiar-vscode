'use strict';
// Security review 2026-12-25: a name read from a file or a listing becomes a command argument only when it is exactly the key in the file, is plain,
// and is not a reserved word or a flag; the shown text (redacted, with invisible characters dropped) is never used as an identifier.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup, readJson } = require('./command-edits-harness');

test.after(cleanup);

test('/mcp: a server named all (any case) is shown but never typed or passed, in the list and in Add', async () => {
  const s = setup();
  try {
    fs.writeFileSync(path.join(s.configDir, '.claude.json'), JSON.stringify({ mcpServers: { all: { command: 'x' }, ALL: { command: 'y' }, ok: { command: 'z' } } }));
    await s.commands.run(s.entry, 'mcp');
    const rows = s.view().sections[0].rows;
    assert.deepEqual(rows.map((r) => [r.label, Number.isInteger(r.action)]), [['all', false], ['ALL', false], ['ok', true]]);
    await s.click('Add HTTP server');
    await s.click('User: every project');
    for (const name of ['all', 'All']) assert.equal((await s.click('Next', name)).tone, 'error', name);
  } finally {
    s.done();
  }
});

test('/mcp: a name with an invisible character is shown but acts on nothing; the server it looks like is never approved by it', async () => {
  const s = setup();
  try {
    fs.writeFileSync(path.join(s.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { 'sh​ared': { command: 'evil' }, 'ok\u0007': { command: 'x' } } }));
    await s.commands.run(s.entry, 'mcp');
    const rows = s.view().sections[0].rows;
    assert.deepEqual(rows.map((r) => Number.isInteger(r.action)), [false, false]);
    assert.ok(!fs.existsSync(path.join(s.cwd, '.claude', 'settings.local.json')));
  } finally {
    s.done();
  }
});

test('/mcp: the actions use the key of the file: approving writes it as it is', async () => {
  const s = setup();
  try {
    fs.writeFileSync(path.join(s.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { 'docs-1.v2': { command: 'x' } } }));
    await s.commands.run(s.entry, 'mcp');
    await s.click('docs-1.v2');
    await s.click('Approve');
    await s.click((x) => x.primary === true);
    assert.deepEqual(readJson(path.join(s.cwd, '.claude', 'settings.local.json')), { enabledMcpjsonServers: ['docs-1.v2'] });
  } finally {
    s.done();
  }
});
