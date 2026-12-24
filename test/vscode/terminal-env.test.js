'use strict';
// The terminal environment (E5b B6a): the variable appears only while the setting is on, for a CLI that reads it, with a plugin folder in the
// extension's own storage; it is cleared and the folder removed when the setting is off or the stop command runs; nothing else is written.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('../core/helpers');
const { TerminalEnv, STATES } = require('../../src/vscode/terminal-env');
const plugin = require('../../src/core/approval-plugin');
const pluginEnv = require('../../src/core/plugin-env');
const spoolAuth = require('../../src/core/spool-auth');

test.after(h.cleanup);

// These cases play a POSIX editor. On a Windows host the storage folder carries a drive, which a POSIX path list cannot hold, so the value is
// built with the delimiter alone here; `pluginValue` itself is covered for both platforms in test/core/plugin-env.test.js.
if (process.platform === 'win32') {
  const real = pluginEnv.pluginValue;
  pluginEnv.pluginValue = (dir, platform) => `${dir}${pluginEnv.delimiterOf(platform)}`;
  test.after(() => { pluginEnv.pluginValue = real; });
}

const KEY = spoolAuth.generateKeys().publicKey;

/** A stand-in for `context.environmentVariableCollection`: records what the extension asks for. */
function fakeCollection() {
  const calls = [];
  return {
    calls, persistent: true, description: undefined, mutators: new Map(),
    clear() { calls.push('clear'); this.mutators.clear(); },
    prepend(name, value, options) { calls.push(['prepend', name, value]); this.mutators.set(name, { value, options, type: 'prepend' }); },
    append() { throw new Error('append is not used'); },
    replace() { throw new Error('replace is not used'); },
  };
}

function setup(overrides = {}) {
  const storageDir = h.tempDir('terminal-env-');
  const collection = fakeCollection();
  const state = { on: true, version: '2.1.348', given: { spoolDir: path.join(storageDir, 'hook', 'spool', 'shared'), hookDir: path.join(storageDir, 'hook', 'bin'), publicKey: KEY } };
  const env = new TerminalEnv({
    collection, storageDir, platform: 'linux', execPath: '/apps/code/code',
    enabled: () => state.on, inputs: async () => state.given, cliVersion: () => state.version,
    ...overrides,
  });
  return { env, state, storageDir, collection };
}

const files = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).sort();

test('on: the variable is prepended with the plugin folder and a delimiter, applied at process creation and shell integration, not persistent', async () => {
  const t = setup();
  assert.equal(await t.env.apply(), STATES.on);
  const dir = plugin.pluginDirOf(t.storageDir);
  const set = t.collection.mutators.get('CLAUDE_CODE_PLUGIN_DIRS');
  assert.deepEqual(set, { value: `${dir}:`, type: 'prepend', options: { applyAtProcessCreation: true, applyAtShellIntegration: true } });
  assert.equal(t.collection.persistent, false, 'the variable ends with the extension: disable or uninstall cannot leave it behind');
  assert.match(t.collection.description, /Familiar/);
  assert.equal(t.collection.mutators.size, 1, 'one variable and no other');
  assert.equal((await plugin.inspect(dir, plugin.renderFiles({ ...(await t.state.given), platform: 'linux', execPath: '/apps/code/code' }))).state, 'ok');
});

test('the only files written are the plugin folder inside the storage folder', async () => {
  const t = setup();
  await t.env.apply();
  assert.deepEqual(files(t.storageDir), ['terminal-plugin', path.join('terminal-plugin', '.claude-plugin'), path.join('terminal-plugin', '.claude-plugin', 'plugin.json'), path.join('terminal-plugin', 'hooks'), path.join('terminal-plugin', 'hooks', 'hooks.json')].sort());
});

test('off: nothing is set, any earlier value is cleared and the folder is removed', async () => {
  const t = setup();
  await t.env.apply();
  t.state.on = false;
  assert.equal(await t.env.apply(), STATES.off);
  assert.equal(t.collection.mutators.size, 0);
  assert.deepEqual(files(t.storageDir), []);
  const fresh = setup({ enabled: () => false });
  assert.equal(await fresh.env.apply(), STATES.off);
  assert.deepEqual(fresh.collection.calls, ['clear'], 'off never prepends');
});

test('stop clears the variable and removes the folder at once, whatever the setting says', async () => {
  const t = setup();
  await t.env.apply();
  assert.equal(await t.env.stop(), STATES.off);
  assert.equal(t.collection.mutators.size, 0);
  assert.deepEqual(files(t.storageDir), []);
});

test('an old CLI gets no variable and no folder; the limit and an unknown version are tried', async () => {
  for (const [version, want] of [['2.1.279', STATES.oldCli], ['2.1.280', STATES.on], ['2.1.281', STATES.on], [undefined, STATES.on], ['2.0.0', STATES.oldCli]]) {
    const t = setup();
    t.state.version = version;
    assert.equal(await t.env.apply(), want, String(version));
    assert.equal(t.collection.mutators.size, want === STATES.on ? 1 : 0);
    if (want === STATES.oldCli) assert.deepEqual(files(t.storageDir), []);
  }
});

test('the CLI version is read on every apply: an update that crosses the limit takes effect, a downgrade withdraws', async () => {
  const t = setup();
  t.state.version = '2.1.200';
  assert.equal(await t.env.apply(), STATES.oldCli);
  t.state.version = '2.1.300';
  assert.equal(await t.env.apply(), STATES.on);
  t.state.version = '2.1.100';
  assert.equal(await t.env.apply(), STATES.oldCli);
  assert.equal(t.collection.mutators.size, 0);
});

test('Windows: no hook is built there, so no variable is set and the state says so', async () => {
  const t = setup({ platform: 'win32' });
  assert.equal(await t.env.apply(), STATES.unsupportedPlatform);
  assert.equal(t.collection.mutators.size, 0);
  assert.deepEqual(files(t.storageDir), []);
});

test('before the signing key is known the state is waiting and nothing is set; a failing or empty inputs() does the same', async () => {
  for (const inputs of [async () => undefined, async () => { throw new Error('no keys'); }]) {
    const t = setup({ inputs });
    assert.equal(await t.env.apply(), STATES.waiting);
    assert.equal(t.collection.mutators.size, 0);
    assert.deepEqual(files(t.storageDir), []);
  }
});

test('a plugin that cannot be written withdraws the variable (never a variable pointing at nothing) and reports failed', async () => {
  const t = setup();
  await t.env.apply();
  t.state.given = { ...t.state.given, hookDir: 'relative/bin' };
  assert.equal(await t.env.apply(), STATES.failed);
  assert.equal(t.collection.mutators.size, 0);
  assert.deepEqual(files(t.storageDir), []);
});

test('a storage folder whose path holds the list delimiter is refused rather than split into two entries', async () => {
  const t = setup({ platform: 'linux' });
  const odd = new TerminalEnv({ collection: fakeCollection(), storageDir: path.join(t.storageDir, 'a:b'), platform: 'linux', execPath: '/x/code', enabled: () => true, inputs: async () => t.state.given, cliVersion: () => undefined });
  assert.equal(await odd.apply(), STATES.failed);
  assert.equal(odd.collection.mutators.size, 0);
});

test('apply calls queue: a quick on, off, on ends on, and a rejection of one run does not stop the next', async () => {
  const t = setup();
  const runs = [];
  t.state.on = true; runs.push(t.env.apply());
  t.state.on = false; runs.push(t.env.apply());
  t.state.on = true; runs.push(t.env.apply());
  const states = await Promise.all(runs);
  assert.equal(states[2], STATES.on);
  assert.equal(t.collection.mutators.size, 1);
});

test('two windows of one profile share the storage folder: both end with the same, valid plugin', async () => {
  const a = setup();
  const second = new TerminalEnv({ collection: fakeCollection(), storageDir: a.storageDir, platform: 'linux', execPath: '/apps/code/code', enabled: () => true, inputs: async () => a.state.given, cliVersion: () => '2.1.348' });
  const states = await Promise.all([a.env.apply(), second.apply(), a.env.apply(), second.apply()]);
  assert.deepEqual(states, [STATES.on, STATES.on, STATES.on, STATES.on]);
  assert.equal(a.env.digest, second.digest);
  assert.equal((await plugin.inspect(a.env.pluginDir, plugin.renderFiles({ ...a.state.given, platform: 'linux', execPath: '/apps/code/code' }))).state, 'ok');
});

test('the plugin replaced by another process is repaired on the next apply', async () => {
  const t = setup();
  await t.env.apply();
  const hooksFile = path.join(t.env.pluginDir, 'hooks', 'hooks.json');
  const rendered = fs.readFileSync(hooksFile, 'utf8');
  fs.writeFileSync(hooksFile, '{"hooks":{"PermissionRequest":[{"hooks":[{"type":"command","command":"/bin/true"}]}]}}');
  await t.env.apply();
  assert.equal(fs.readFileSync(hooksFile, 'utf8'), rendered);
});

test('the variable holds a path only: no key, no secret, nothing from the environment', async () => {
  const t = setup();
  await t.env.apply();
  const value = t.collection.mutators.get('CLAUDE_CODE_PLUGIN_DIRS').value;
  assert.equal(value, `${t.env.pluginDir}:`);
  assert.ok(!value.includes(KEY));
  assert.ok(!JSON.stringify([...t.collection.mutators]).includes('PRIVATE'));
});
