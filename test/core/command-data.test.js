'use strict';
// The read-only views of a command: what they read, and that nothing that can hold a secret comes out. A fake tree under .cache only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const data = require('../../src/core/command-data');
const hookList = require('../../src/core/hook-list');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const MARKER = 'hiddenvaluemarker';
const SECRET = ['Zq9vKx81', MARKER, 'Lm42TrWs7'].join('');
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};

function tree() {
  const root = tempDir('test-command-data-');
  const configDir = path.join(root, 'config');
  const cwd = path.join(root, 'work');
  write(path.join(configDir, 'settings.json'), {
    model: 'opus', apiKeyHelper: `echo ${SECRET}`, env: { SOME_KEY: SECRET }, autoCompactWindow: 300000, modelSettings: { 'claude-x': { autoCompactWindow: 500000 } },
    permissions: { allow: ['Read', `Bash(curl -H "Authorization: Bearer ${SECRET}" x)`], deny: ['Bash(rm *)'], defaultMode: 'plan' },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `notify --token ${SECRET}` }] }] },
  });
  write(path.join(configDir, '.claude.json'), {
    mcpServers: { files: { command: '/usr/bin/npx', args: ['-y', SECRET], env: { TOKEN: SECRET } } },
    projects: { [cwd]: { mcpServers: { remote: { type: 'http', url: `https://user:${SECRET}@example.com/mcp/${SECRET}?key=${SECRET}`, headers: { Authorization: SECRET } } } } },
  });
  write(path.join(cwd, '.mcp.json'), { mcpServers: { shared: { command: `KEY=${SECRET} run` } } });
  write(path.join(cwd, '.claude', 'settings.json'), { permissions: { ask: ['WebFetch'] } });
  write(path.join(cwd, 'CLAUDE.md'), 'x');
  write(path.join(configDir, 'projects', data.projectSlug(cwd), 'memory', 'MEMORY.md'), 'x');
  return { configDir, cwd };
}

test('no view holds an env value, a header, a token, a command line or a URL path', async () => {
  const at = { ...tree(), trusted: true };
  const files = await data.settingsFiles(at);
  const servers = await data.mcpServers(at);
  const views = JSON.stringify([data.permissionsOf(files).rules.map(({ file, ...r }) => r), data.permissionsOf(files).modes, hookList.hooksOf(files).map(({ file, fingerprint, ...h }) => h), servers, data.configOf(files).map((f) => f.keys)]);
  assert.ok(!views.includes(MARKER), views);
  assert.deepEqual(hookList.hooksOf(files).map(({ file, fingerprint, ...h }) => h), [{ scope: 'user', event: 'PreToolUse', key: 'PreToolUse', matcher: 'Bash', group: 0, index: 0, type: 'command', runs: 'notify --token [redacted]', fields: [{ name: 'command', value: 'notify --token [redacted]' }] }]);
  assert.deepEqual(servers.map((s) => [s.name, s.scope, s.transport, s.target]), [['files', 'user', 'stdio', 'npx'], ['remote', 'local', 'http', 'example.com'], ['shared', 'project', 'stdio', '']]);
  const keys = data.configOf(files)[0].keys;
  assert.equal(keys.find((k) => k.key === 'model').value, 'opus');
  for (const hidden of ['env', 'apiKeyHelper', 'hooks', 'permissions']) assert.equal(keys.find((k) => k.key === hidden).value, null, hidden);
});

test('project files are read only for a trusted folder', async () => {
  const at = { ...tree(), trusted: false };
  assert.deepEqual((await data.settingsFiles(at)).map((f) => f.scope), ['user']);
  assert.deepEqual((await data.mcpServers(at)).map((s) => s.name), ['files', 'remote']);
  assert.deepEqual((await data.memoryFiles(at)).map((f) => f.kind), ['auto']);
});

test('memory files are those that exist', async () => {
  const at = { ...tree(), trusted: true };
  const memory = await data.memoryFiles(at);
  assert.ok(memory.some((m) => m.kind === 'project' && m.file === path.join(at.cwd, 'CLAUDE.md')));
  assert.ok(memory.some((m) => m.kind === 'auto'));
});

test('the state file is beside the default config folder and inside a moved one', () => {
  const home = path.resolve('home');
  assert.equal(data.stateFile(path.join(home, '.claude'), home), path.join(home, '.claude.json'));
  assert.equal(data.stateFile(path.join(home, 'moved'), home), path.join(home, 'moved', '.claude.json'));
});

const win = path.win32;
const EVIL = /^[\\/]{2}evil/i;

/** A Windows file system on paper (as in safe-path.test.js): `{ dir }`, `{ file }` or `{ link }` by path; every path asked about is recorded. */
function fake(tree) {
  const asked = [];
  const look = (name) => {
    asked.push(name);
    const node = tree[name] || (win.parse(name).root === name ? { dir: true } : undefined);
    if (!node) throw Object.assign(new Error(name), { code: 'ENOENT' });
    return node;
  };
  const stats = (node) => ({ isDirectory: () => Boolean(node.dir), isFile: () => node.file !== undefined, isSymbolicLink: () => node.link !== undefined });
  const follow = (name) => {
    let node = look(name);
    while (node.link !== undefined) node = look(win.resolve(win.dirname(name), node.link));
    return node;
  };
  const promises = {
    lstat: async (name) => stats(look(name)),
    stat: async (name) => stats(follow(name)),
    readlink: async (name) => look(name).link,
    realpath: async (name) => {
      look(name);
      return name;
    },
  };
  return { at: { configDir: 'C:\\c', cwd: 'C:\\w\\r', trusted: true, home: 'C:\\Users\\u', p: win, fsApi: { promises } }, evil: () => asked.filter((name) => EVIL.test(name)) };
}

const SHARE = '\\\\evil\\s';
const folders = { 'C:\\w': { dir: true }, 'C:\\w\\r': { dir: true }, 'C:\\c': { dir: true } };

test('a memory file, a .claude folder or a parent\'s memory file that leads to a share is never asked about, and not listed', async () => {
  const f = fake({
    ...folders,
    'C:\\w\\CLAUDE.md': { link: `${SHARE}\\parent` },
    'C:\\w\\r\\CLAUDE.md': { link: `${SHARE}\\m` },
    'C:\\w\\r\\.claude': { link: SHARE },
    'C:\\w\\r\\CLAUDE.local.md': { file: 'x' },
  });
  assert.deepEqual((await data.memoryFiles(f.at)).map((m) => m.file), ['C:\\w\\r\\CLAUDE.local.md']);
  assert.deepEqual(f.evil(), []);
});

test('the settings and MCP files of a project that lead to a share are never asked about', async () => {
  const f = fake({ ...folders, 'C:\\w\\r\\.claude': { link: SHARE }, 'C:\\w\\r\\.mcp.json': { link: `${SHARE}\\mcp.json` } });
  assert.deepEqual(await data.settingsFiles(f.at), []);
  assert.deepEqual(await data.mcpServers(f.at), []);
  assert.deepEqual(f.evil(), []);
});

test('the user\'s own settings and state file that lead to a share are not followed either', async () => {
  const f = fake({ ...folders, 'C:\\c\\settings.json': { link: `${SHARE}\\s.json` }, 'C:\\c\\.claude.json': { link: `${SHARE}\\state` } });
  assert.deepEqual(await data.settingsFiles(f.at), []);
  assert.deepEqual(await data.mcpServers(f.at), []);
  assert.deepEqual(f.evil(), []);
});

test('a project MCP server carries its approval: rejected beats every approval, then enable-all or the named list, else not approved yet; others carry none', async () => {
  const root = tempDir('test-command-data-mcp-');
  const configDir = path.join(root, 'config');
  const cwd = path.join(root, 'work');
  const local = path.join(cwd, '.claude', 'settings.local.json');
  write(path.join(configDir, 'settings.json'), { enabledMcpjsonServers: ['both', 'named', 42], disabledMcpjsonServers: ['both'] });
  write(path.join(configDir, '.claude.json'), { mcpServers: { mine: { command: 'x' } } });
  write(path.join(cwd, '.mcp.json'), { mcpServers: { both: { command: 'a' }, named: { command: 'b' }, waiting: { command: 'c' }, 'Ünïcode': { command: 'd' } } });
  write(local, { disabledMcpjsonServers: 'not a list' });
  const at = { configDir, cwd, trusted: true };
  const approvals = async (files) => (await data.mcpServers({ ...at, files })).map((s) => [s.name, s.approval]);
  assert.deepEqual(await approvals(await data.settingsFiles(at)), [['mine', undefined], ['both', 'rejected'], ['named', 'approved'], ['waiting', 'pending'], ['Ünïcode', 'pending']]);
  // Only `true` approves every server, and a rejection still wins.
  write(local, { enableAllProjectMcpServers: 'true' });
  assert.deepEqual((await approvals(await data.settingsFiles(at))).map(([, a]) => a), [undefined, 'rejected', 'approved', 'pending', 'pending']);
  write(local, { enableAllProjectMcpServers: true });
  assert.deepEqual((await approvals(await data.settingsFiles(at))).map(([, a]) => a), [undefined, 'rejected', 'approved', 'approved', 'approved']);
  // Without the settings files nothing is approved: the CLI's dialog decides.
  assert.deepEqual((await approvals(undefined)).map(([, a]) => a), [undefined, 'pending', 'pending', 'pending', 'pending']);
});
