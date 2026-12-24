'use strict';
// The fingerprint of the skill and command folders: it must change when the CLI's list may have changed. A fake tree under .cache only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { tempDir, cleanup } = require('./helpers');
const { commandStamp } = require('../../src/core/command-stamp');

test.after(cleanup);

function tree() {
  const root = tempDir('test-command-stamp-');
  const configDir = path.join(root, 'config');
  const repo = path.join(root, 'repo ünï');
  const cwd = path.join(repo, 'packages', 'app');
  fs.mkdirSync(cwd, { recursive: true });
  return { root, configDir, repo, cwd, stops: [repo] };
}

const write = (file, text = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const project = (dir, ...rest) => path.join(dir, '.claude', ...rest);
const plugins = (on) => JSON.stringify({ enabledPlugins: on });

const stampOf = (at, options = {}) => commandStamp(at.cwd, at.configDir, { stops: at.stops, ...options });

/** The stamp holds still when nothing happens and differs after `change`. */
async function changes(at, change, what) {
  const before = await stampOf(at);
  assert.equal(await stampOf(at), before, `${what}: stable`);
  change();
  assert.notEqual(await stampOf(at), before, what);
}

test('it changes with a skill or command of the user, of the folder and of a folder above it', async () => {
  const at = tree();
  await changes(at, () => write(path.join(at.configDir, 'skills', 'mine', 'SKILL.md')), 'a user skill, in a folder that did not exist');
  await changes(at, () => write(path.join(at.configDir, 'commands', 'group', 'deep.md')), 'a nested user command');
  await changes(at, () => write(project(at.cwd, 'skills', 'here', 'SKILL.md')), 'a project skill');
  await changes(at, () => write(project(at.cwd, 'commands', 'go.md')), 'a project command');
  await changes(at, () => write(project(at.repo, 'skills', 'above', 'SKILL.md')), 'a skill of a folder above');
  await changes(at, () => fs.rmSync(project(at.cwd, 'commands', 'go.md')), 'a removed command');
});

test('it changes when SKILL.md arrives in a folder that was already there, and through a linked skill folder', async () => {
  const at = tree();
  fs.mkdirSync(path.join(at.configDir, 'skills', 'half'), { recursive: true });
  await changes(at, () => write(path.join(at.configDir, 'skills', 'half', 'SKILL.md')), 'SKILL.md written later');
  const elsewhere = path.join(at.root, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(at.configDir, 'skills', 'linked'), 'junction');
  await changes(at, () => write(path.join(elsewhere, 'SKILL.md')), 'a linked skill folder');
});

test('it changes when a plugin is installed or switched, not with other settings', async () => {
  const at = tree();
  const settings = path.join(at.configDir, 'settings.json');
  write(settings, JSON.stringify({ model: 'a', enabledPlugins: { 'x@y': true } }));
  const before = await stampOf(at);
  write(settings, JSON.stringify({ model: 'b', enabledPlugins: { 'x@y': true } }));
  assert.equal(await stampOf(at), before, 'the model is not a command');
  await changes(at, () => write(settings, plugins({ 'x@y': false })), 'a plugin switched off');
  await changes(at, () => write(project(at.cwd, 'settings.local.json'), plugins({ 'z@y': true })), 'a plugin of the folder');
  await changes(at, () => write(path.join(at.configDir, 'plugins', 'installed_plugins.json'), '{}'), 'an installed plugin');
});

test('missing folders, unreadable settings and a link loop give a stamp, never a failure', async () => {
  const at = tree();
  write(path.join(at.configDir, 'settings.json'), '{ not json');
  fs.mkdirSync(path.join(at.configDir, 'commands'), { recursive: true });
  fs.symlinkSync(path.join(at.configDir, 'commands'), path.join(at.configDir, 'commands', 'loop'), 'junction');
  assert.equal(typeof await stampOf(at), 'string');
  assert.equal(typeof await commandStamp(path.join(at.root, 'gone'), path.join(at.root, 'none')), 'string');
});

// Release 2.0.1 security review CS-1: every read is bounded, so a planted file or tree can neither hang nor exhaust the extension host.
const POSIX_ONLY = process.platform === 'win32' && 'named pipes and /dev/zero are POSIX';
/** Far above what these trees take (a few ms), far below a hang: the old reader never ended on a pipe and read /dev/zero up to 2 GB. */
const QUICK_MS = 2000;

/** The stamp does not move when `change` happens. */
async function holds(at, change, what, options) {
  const before = await stampOf(at, options);
  change();
  assert.equal(await stampOf(at, options), before, what);
}

/** With `plant` in place the stamp equals the one without it, and comes within QUICK_MS. */
async function absent(at, plant, what) {
  const before = await stampOf(at);
  plant();
  const started = Date.now();
  const after = await stampOf(at);
  const took = Date.now() - started;
  assert.ok(took < QUICK_MS, `${what}: ${took} ms`);
  assert.equal(after, before, `${what} counts as absent`);
}

const fifo = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync('mkfifo', [file]);
};

test('a named pipe as a settings file, a skill file or a folder counts as absent and never hangs', { skip: POSIX_ONLY }, async () => {
  const at = tree();
  await absent(at, () => fifo(project(at.cwd, 'settings.local.json')), 'a pipe as settings.local.json');
  await absent(at, () => fifo(path.join(at.configDir, 'settings.json')), 'a pipe as the user settings');
  await absent(at, () => fifo(project(at.cwd, 'commands')), 'a pipe as the commands folder');
  await absent(at, () => fifo(project(at.cwd, 'skills')), 'a pipe as the skills folder');
  fifo(path.join(at.configDir, 'skills', 'piped', 'SKILL.md'));
  const started = Date.now();
  assert.match(await stampOf(at), /piped:/, 'a pipe as SKILL.md is looked at, never opened');
  assert.ok(Date.now() - started < QUICK_MS);
});

test('a link to /dev/zero or to a real file as a settings file counts as absent (links are not followed)', { skip: POSIX_ONLY }, async () => {
  const at = tree();
  await absent(at, () => {
    fs.mkdirSync(project(at.cwd), { recursive: true });
    fs.symlinkSync('/dev/zero', project(at.cwd, 'settings.local.json'));
  }, 'a link to /dev/zero');
  const real = path.join(at.root, 'real.json');
  write(real, plugins({ 'x@y': true }));
  await absent(at, () => fs.symlinkSync(real, project(at.cwd, 'settings.json')), 'a link to a settings file');
});

test('a settings file over 1 MB counts as absent; one of exactly 1 MB is read', async () => {
  const MB = 1024 * 1024;
  const padded = (size) => {
    const head = `${plugins({ 'x@y': true }).slice(0, -1)},"pad":"`;
    return `${head}${'x'.repeat(size - head.length - 2)}"}`;
  };
  assert.equal(padded(MB).length, MB);
  const at = tree();
  await absent(at, () => write(project(at.cwd, 'settings.json'), padded(MB + 1)), 'a file of 1 MB + 1 byte');
  await changes(at, () => write(project(at.cwd, 'settings.json'), padded(MB)), 'a file of exactly 1 MB');
});

test('links in the commands folder are not followed: five links back to it and one out give the plain stamp, quickly', async () => {
  const at = tree();
  const commands = project(at.cwd, 'commands');
  write(path.join(commands, 'a.md'));
  write(path.join(commands, 'group', 'b.md'));
  await absent(at, () => {
    for (let i = 0; i < 5; i++) fs.symlinkSync(commands, path.join(commands, `l${i}`), 'junction');
    fs.symlinkSync(at.root, path.join(commands, 'out'), 'junction');
  }, 'five links back to commands/ and one out of it');
  await changes(at, () => write(path.join(commands, 'group', 'c.md')), 'a command in a real subfolder');
});

test('past the entry cap the stamp is one fixed value; at the cap it is the normal stamp', async () => {
  const at = tree();
  const commands = project(at.cwd, 'commands');
  for (const name of ['a.md', 'b.md', 'c.md']) write(path.join(commands, name));
  assert.match(await stampOf(at, { maxEntries: 3 }), /c\.md/, 'three entries at a cap of 3: the normal stamp');
  const over = await stampOf(at, { maxEntries: 2 });
  assert.doesNotMatch(over, /\.md/, 'three entries at a cap of 2: no names');
  write(path.join(commands, 'd.md'));
  assert.equal(await stampOf(at, { maxEntries: 2 }), over, 'past the cap the value is fixed');
  assert.match(await stampOf(at, { maxEntries: 4 }), /d\.md/, 'four entries at a cap of 4: the normal stamp');
  write(path.join(at.configDir, 'skills', 'one', 'SKILL.md'));
  assert.equal(await stampOf(at, { maxEntries: 4 }), over, 'the cap counts the entries of every folder of the stamp');
});

test('settings are read for the folder only; nothing above the workspace folder, or above the folder with no stop, is read', async () => {
  const at = tree();
  await holds(at, () => write(project(at.repo, 'settings.json'), plugins({ 'x@y': true })), 'settings of a folder above');
  await holds(at, () => write(project(at.root, 'settings.local.json'), plugins({ 'x@y': true })), 'settings above the workspace folder');
  await holds(at, () => write(project(at.root, 'skills', 'outside', 'SKILL.md')), 'a skill above the workspace folder');
  await holds(at, () => write(project(at.root, 'commands', 'outside.md')), 'a command above the workspace folder');
  await holds(at, () => write(project(at.repo, 'commands', 'up.md')), 'a command above, with no stop', { stops: [] });
  await changes(at, () => write(project(at.cwd, 'settings.json'), plugins({ 'x@y': true })), 'settings of the folder itself');
  await changes(at, () => write(project(at.repo, 'commands', 'up2.md')), 'a command of the workspace folder itself');
});
