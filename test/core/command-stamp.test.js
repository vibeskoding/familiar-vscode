'use strict';
// The fingerprint of the skill and command folders: it must change when the CLI's list may have changed. A fake tree under .cache only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('./helpers');
const { commandStamp } = require('../../src/core/command-stamp');

test.after(cleanup);

function tree() {
  const root = tempDir('test-command-stamp-');
  const configDir = path.join(root, 'config');
  const repo = path.join(root, 'repo ünï');
  const cwd = path.join(repo, 'packages', 'app');
  fs.mkdirSync(cwd, { recursive: true });
  return { root, configDir, repo, cwd };
}

const write = (file, text = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const project = (dir, ...rest) => path.join(dir, '.claude', ...rest);
const plugins = (on) => JSON.stringify({ enabledPlugins: on });

/** The stamp holds still when nothing happens and differs after `change`. */
async function changes(at, change, what) {
  const before = await commandStamp(at.cwd, at.configDir);
  assert.equal(await commandStamp(at.cwd, at.configDir), before, `${what}: stable`);
  change();
  assert.notEqual(await commandStamp(at.cwd, at.configDir), before, what);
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
  const before = await commandStamp(at.cwd, at.configDir);
  write(settings, JSON.stringify({ model: 'b', enabledPlugins: { 'x@y': true } }));
  assert.equal(await commandStamp(at.cwd, at.configDir), before, 'the model is not a command');
  await changes(at, () => write(settings, plugins({ 'x@y': false })), 'a plugin switched off');
  await changes(at, () => write(project(at.cwd, 'settings.local.json'), plugins({ 'z@y': true })), 'a plugin of the folder');
  await changes(at, () => write(path.join(at.configDir, 'plugins', 'installed_plugins.json'), '{}'), 'an installed plugin');
});

test('missing folders, unreadable settings and a link loop give a stamp, never a failure', async () => {
  const at = tree();
  write(path.join(at.configDir, 'settings.json'), '{ not json');
  fs.mkdirSync(path.join(at.configDir, 'commands'), { recursive: true });
  fs.symlinkSync(path.join(at.configDir, 'commands'), path.join(at.configDir, 'commands', 'loop'), 'junction');
  assert.equal(typeof await commandStamp(at.cwd, at.configDir), 'string');
  assert.equal(typeof await commandStamp(path.join(at.root, 'gone'), path.join(at.root, 'none')), 'string');
});
