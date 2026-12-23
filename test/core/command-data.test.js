'use strict';
// The read-only views of a command: what they read, and that nothing that can hold a secret comes out. A fake tree under .cache only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const data = require('../../src/core/command-data');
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
  const views = JSON.stringify([data.permissionsOf(files), data.hooksOf(files), servers, data.configOf(files).map((f) => f.keys)]);
  assert.ok(!views.includes(MARKER), views);
  assert.deepEqual(data.hooksOf(files), [{ scope: 'user', event: 'PreToolUse', matcher: 'Bash', types: ['command'] }]);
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

test('the auto-compact window of the model wins over the one for every model; memory files are those that exist', async () => {
  const at = { ...tree(), trusted: true };
  const files = await data.settingsFiles(at);
  assert.deepEqual(data.autocompactOf(files, 'claude-x'), { model: 500000, all: 300000 });
  assert.deepEqual(data.autocompactOf(files, 'other'), { all: 300000 });
  assert.deepEqual(data.autocompactOf([], 'x'), {});
  const memory = await data.memoryFiles(at);
  assert.ok(memory.some((m) => m.kind === 'project' && m.file === path.join(at.cwd, 'CLAUDE.md')));
  assert.ok(memory.some((m) => m.kind === 'auto'));
});

test('the state file is beside the default config folder and inside a moved one', () => {
  const home = path.resolve('home');
  assert.equal(data.stateFile(path.join(home, '.claude'), home), path.join(home, '.claude.json'));
  assert.equal(data.stateFile(path.join(home, 'moved'), home), path.join(home, 'moved', '.claude.json'));
});
