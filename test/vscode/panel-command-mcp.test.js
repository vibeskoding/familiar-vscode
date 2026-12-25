'use strict';
// The editable /mcp view (docs/command-views.md): on, off and reconnect typed into the session; approval in the local file; remove and add through
// the CLI with argument arrays; which actions ask first; names and addresses refused before anything runs; no secret on the page; untrusted folders.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup, readJson } = require('./command-edits-harness');
const { cleanUrl, shownUrl } = require('../../src/vscode/command-views/mcp');

test.after(cleanup);

const SECRET = ['sk', '-', 'live', '-', 'Q9w8E7r6T5y4U3i2O1p0A9s8D7f6G5h4'].join('');

/** The state file with a user server, a local one (turned off) and a project .mcp.json with one pending and one with a hostile name. */
function servers(cwd) {
  return {
    'config/.claude.json': {
      mcpServers: { files: { command: '/usr/bin/npx', args: ['-y', SECRET], env: { TOKEN: SECRET } } },
      projects: { [cwd]: { mcpServers: { remote: { type: 'http', url: `https://u:${SECRET}@mcp.example.com/x?k=${SECRET}`, headers: { A: SECRET } } }, disabledMcpServers: ['remote'] } },
    },
    'work/.mcp.json': { mcpServers: { shared: { command: 'node' }, 'bad name; rm': { command: 'x' } } },
  };
}

test('urls: only one-line http or https addresses; the confirmation shows no user part, query or fragment', () => {
  assert.equal(cleanUrl(' https://mcp.example.com/mcp '), 'https://mcp.example.com/mcp');
  for (const bad of ['', 'ftp://x', 'javascript:alert(1)', 'https://a b', 'https://x\ny', '--scope=user', 'mcp.example.com']) assert.equal(cleanUrl(bad), undefined, bad);
  assert.equal(shownUrl(`https://u:${SECRET}@h.example/p?k=${SECRET}#f`), 'https://h.example/p');
});

test('/mcp lists on or off and approval; off and reconnect are typed at once; on asks first; no secret and no unplain name reaches an action', async () => {
  const s = setup();
  try {
    fs.writeFileSync(path.join(s.configDir, '.claude.json'), JSON.stringify(servers(s.cwd)['config/.claude.json']));
    fs.writeFileSync(path.join(s.cwd, '.mcp.json'), JSON.stringify(servers(s.cwd)['work/.mcp.json']));
    await s.commands.run(s.entry, 'mcp');
    const v = s.view();
    assert.deepEqual(v.sections[0].rows.map((r) => [r.label, r.chips.map((c) => c.text)]), [
      ['files', ['stdio', 'User']], ['remote', ['http', 'Off', 'Local']], ['shared', ['stdio', 'Not approved yet', 'Project']], ['bad name; rm', ['stdio', 'Not approved yet', 'Project']],
    ]);
    assert.equal(v.sections[0].rows[3].action, undefined, 'a name that is not plain is never typed');
    assert.ok(!JSON.stringify(s.posted).includes(SECRET));
    await s.click('files');
    await s.click('Turn off');
    await s.click('files');
    await s.click('Reconnect');
    assert.deepEqual(s.typed, ['mcp disable files', 'mcp reconnect files']);
    await s.click('remote');
    const ask = await s.click('Turn on');
    assert.deepEqual(ask.sections[0].rows.map((r) => r.label), ['Turn on remote: its program or address is used by the session', '/mcp enable remote']);
    assert.equal(s.typed.length, 2, 'nothing typed before the confirmation');
    await s.click((x) => x.primary === true);
    assert.deepEqual(s.typed, ['mcp disable files', 'mcp reconnect files', 'mcp enable remote']);
  } finally {
    s.done();
  }
});

test('/mcp: approving a project server asks and writes the local file; rejecting does not ask; a reject in another file hides Approve', async () => {
  const s = setup();
  try {
    fs.writeFileSync(path.join(s.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { shared: { command: 'node' }, other: { command: 'x' } } }));
    fs.mkdirSync(path.join(s.cwd, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(s.cwd, '.claude', 'settings.json'), JSON.stringify({ disabledMcpjsonServers: ['other'] }));
    await s.commands.run(s.entry, 'mcp');
    await s.click('shared');
    const ask = await s.click('Approve');
    assert.match(ask.sections[0].rows[1].label, /work\/\.claude\/settings\.local\.json$/);
    await s.click((x) => x.primary === true);
    assert.deepEqual(readJson(path.join(s.cwd, '.claude', 'settings.local.json')), { enabledMcpjsonServers: ['shared'] });
    await s.click('shared');
    await s.click('Reject');
    assert.deepEqual(readJson(path.join(s.cwd, '.claude', 'settings.local.json')), { enabledMcpjsonServers: [], disabledMcpjsonServers: ['shared'] });
    const other = await s.click('other');
    assert.ok(!other.buttons.some((b) => b.label === 'Approve'));
    assert.match(other.sections[0].rows.find((r) => r.label === 'Approval').hint, /Rejected in .*settings\.json; a reject in any file wins/);
  } finally {
    s.done();
  }
});

test('/mcp: Remove and Add run the CLI with argument arrays after the confirmation; a bad name or address runs nothing', async () => {
  const s = setup({ cli: (args) => `Done: ${args[1]} ${args.includes('--header') ? 'header' : ''}\n` });
  try {
    fs.writeFileSync(path.join(s.configDir, '.claude.json'), JSON.stringify({ mcpServers: { files: { command: 'npx' } } }));
    await s.commands.run(s.entry, 'mcp');
    await s.click('files');
    await s.click('Remove server');
    assert.equal(s.calls.length, 0);
    await s.click((x) => x.primary === true);
    assert.deepEqual(s.calls.map((c) => c.args), [['mcp', 'remove', 'files', '--scope', 'user']]);
    await s.click('Add HTTP server');
    await s.click('Project: in .mcp.json, shared with the repository');
    assert.equal((await s.click('Next', '--scope user')).tone, 'error');
    assert.equal((await s.click('Next', 'a b')).tone, 'error');
    await s.click('Next', 'docs');
    assert.equal((await s.click('Add server', 'file:///etc/passwd')).tone, 'error');
    const ask = await s.click('Add server', `https://u:${SECRET}@mcp.example.com/mcp?key=${SECRET}`);
    assert.equal(ask.sections[0].rows[1].label, 'claude mcp add --transport http --scope project docs https://mcp.example.com/mcp');
    assert.ok(!JSON.stringify(s.posted).includes(SECRET), 'the address\'s secret parts are never shown');
    assert.equal(s.calls.length, 1);
    await s.click((x) => x.primary === true);
    assert.deepEqual(s.calls[1].args, ['mcp', 'add', '--transport', 'http', '--scope', 'project', 'docs', `https://u:${SECRET}@mcp.example.com/mcp?key=${SECRET}`]);
    assert.equal(s.calls[1].cwd, s.cwd);
  } finally {
    s.done();
  }
});

test('/mcp in an untrusted folder: user servers only, no action, no Add; Manage in a terminal stays', async () => {
  const s = setup({ trusted: false });
  try {
    fs.writeFileSync(path.join(s.configDir, '.claude.json'), JSON.stringify({ mcpServers: { files: { command: 'npx' } } }));
    fs.writeFileSync(path.join(s.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { shared: { command: 'node' } } }));
    await s.commands.run(s.entry, 'mcp');
    const v = s.view();
    assert.deepEqual(v.sections[0].rows.map((r) => [r.label, r.action]), [['files', undefined]]);
    assert.deepEqual(v.buttons.map((b) => b.label), ['Manage in a terminal']);
  } finally {
    s.done();
  }
});
