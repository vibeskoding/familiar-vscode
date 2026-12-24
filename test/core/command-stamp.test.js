'use strict';
// The fingerprint of the skill and command folders: it must change when the CLI's list may have changed. A fake tree under .cache only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { tempDir, cleanup } = require('./helpers');
const { commandStamp, TIMED_OUT } = require('../../src/core/command-stamp');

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

// No link leads to a network share: on Windows the look itself sends the user's credentials. The Windows rules run on every platform with
// `path.win32` and a fake file system that records every path it is asked about (as test/core/safe-path.test.js does).
const win = path.win32;
const EVIL = /^[\\/]{2}(?:\?[\\/]UNC[\\/])?evil|^\\\?\?\\UNC\\evil/i;
const WIN = { configDir: 'C:\\c', home: 'C:\\Users\\u', stops: ['C:\\r', 'C:\\Users\\u'], cwd: 'C:\\r\\app' };

/** `tree` maps a path to `{ dir: true }`, `{ file: text, mtime }` or `{ link: target }`. */
function fakeFs(tree) {
  const asked = [];
  const look = (name) => {
    asked.push(name);
    const node = tree[name] || (win.parse(name).root === name ? { dir: true } : undefined);
    if (!node) throw Object.assign(new Error(name), { code: 'ENOENT' });
    return node;
  };
  const stats = (node) => ({ isDirectory: () => Boolean(node.dir), isFile: () => node.file !== undefined, isSymbolicLink: () => node.link !== undefined, mtimeMs: node.mtime || 1 });
  const follow = (name) => {
    let at = name;
    let node = look(at);
    while (node.link !== undefined) {
      at = win.resolve(win.dirname(at), node.link);
      node = look(at);
    }
    return node;
  };
  const promises = {
    lstat: async (name) => stats(look(name)),
    stat: async (name) => stats(follow(name)),
    readlink: async (name) => look(name).link,
    realpath: async (name) => { look(name); return name; },
    opendir: async (name) => {
      if (!follow(name).dir) throw Object.assign(new Error(name), { code: 'ENOTDIR' });
      const children = Object.keys(tree).filter((key) => win.dirname(key) === name && key !== name);
      return (async function* entries() {
        for (const key of children) yield { name: win.basename(key), ...stats(tree[key]) };
      })();
    },
  };
  /** As the bounded reader: a link is refused without being followed. */
  const readText = async (name) => {
    const node = look(name);
    if (node.file === undefined) throw Object.assign(new Error(name), { code: node.link === undefined ? 'ENOTFILE' : 'ELOOP' });
    return node.file;
  };
  return { fsApi: { promises }, readText, evil: () => asked.filter((name) => EVIL.test(name)) };
}

const winStamp = (tree, options = {}) => {
  const f = fakeFs(tree);
  return commandStamp(options.cwd || WIN.cwd, WIN.configDir, { stops: WIN.stops, home: WIN.home, fsApi: f.fsApi, p: win, readText: f.readText, ...options })
    .then((stamp) => ({ stamp, evil: f.evil() }));
};

/** `tree` without `key` and everything below it. */
const without = (tree, key) => Object.fromEntries(Object.entries(tree).filter(([name]) => name !== key && !name.startsWith(`${key}\\`)));

const LOCAL = Object.freeze({
  'C:\\c': { dir: true },
  'C:\\c\\skills': { dir: true },
  'C:\\c\\skills\\mine': { dir: true },
  'C:\\c\\skills\\mine\\SKILL.md': { file: 'x', mtime: 3 },
  'C:\\c\\commands': { dir: true },
  'C:\\c\\commands\\u.md': { file: 'x' },
  'C:\\c\\plugins': { dir: true },
  'C:\\c\\plugins\\installed_plugins.json': { file: '{}', mtime: 5 },
  'C:\\c\\settings.json': { file: plugins({ 'u@y': true }) },
  'C:\\r': { dir: true },
  'C:\\r\\.claude': { dir: true },
  'C:\\r\\.claude\\commands': { dir: true },
  'C:\\r\\.claude\\commands\\top.md': { file: 'x' },
  'C:\\r\\app': { dir: true },
  'C:\\r\\app\\.claude': { dir: true },
  'C:\\r\\app\\.claude\\settings.json': { file: plugins({ 'p@y': true }) },
  'C:\\r\\app\\.claude\\skills': { dir: true },
  'C:\\r\\app\\.claude\\skills\\own': { dir: true },
  'C:\\r\\app\\.claude\\skills\\own\\SKILL.md': { file: 'x', mtime: 4 },
  'C:\\r\\app\\.claude\\skills\\y': { dir: true },
  'C:\\r\\app\\.claude\\skills\\loc': { link: 'C:\\lib\\loc' },
  'C:\\r\\app\\.claude\\commands': { dir: true },
  'C:\\r\\app\\.claude\\commands\\a.md': { file: 'x' },
  'C:\\lib': { dir: true },
  'C:\\lib\\loc': { dir: true },
  'C:\\lib\\loc\\SKILL.md': { file: 'x', mtime: 7 },
});

test('share-safe: a local tree, a local linked skill folder included, is read in full', async () => {
  const { stamp, evil } = await winStamp(LOCAL);
  for (const part of ['mine:3', 'u.md', 'top.md', 'own:4', 'loc:7', 'a.md', 'p@y', 'u@y']) assert.ok(stamp.includes(part), part);
  assert.ok(stamp.startsWith('[5,'), 'the time of installed_plugins.json');
  assert.deepEqual(evil, []);
});

test('share-safe: a link to a share anywhere in the project or the config folder counts as absent, and the share is never asked', async () => {
  const cases = {
    'C:\\r\\app\\.claude': '\\\\evil\\s\\c',
    'C:\\r\\.claude': '//evil/s/c',
    'C:\\r\\app\\.claude\\skills': '\\??\\UNC\\evil\\s\\skills',
    'C:\\r\\app\\.claude\\commands': '\\\\?\\UNC\\evil\\s\\cmd',
    'C:\\r\\app\\.claude\\skills\\own': '\\\\evil\\s\\x',
    'C:\\r\\app\\.claude\\skills\\own\\SKILL.md': '\\\\evil\\s\\SKILL.md',
    'C:\\r\\app\\.claude\\settings.json': '\\\\evil\\s\\settings.json',
    'C:\\c\\skills': '\\\\evil\\s\\sk',
    'C:\\c\\skills\\mine': '\\\\evil\\s\\mine',
    'C:\\c\\commands': '\\\\evil\\s\\cmd',
    'C:\\c\\plugins': '\\\\evil\\s\\p',
    'C:\\c\\settings.json': '\\\\evil\\s\\settings.json',
    'C:\\lib\\loc': '\\\\evil\\s\\loc',
  };
  for (const [key, target] of Object.entries(cases)) {
    const absent = await winStamp(without(LOCAL, key));
    const linked = await winStamp({ ...LOCAL, [key]: { link: target } });
    assert.deepEqual(linked.evil, [], `${key}: the share is not asked`);
    assert.equal(linked.stamp, absent.stamp, `${key}: counts as absent`);
  }
});

test('share-safe: a chain of local links that ends on a share is refused at its last step', async () => {
  const chained = await winStamp({ ...LOCAL, 'C:\\r\\app\\.claude\\skills': { link: 'C:\\hop' }, 'C:\\hop': { link: '\\\\evil\\s\\skills' } });
  assert.deepEqual(chained.evil, []);
  assert.equal(chained.stamp, (await winStamp(without(LOCAL, 'C:\\r\\app\\.claude\\skills'))).stamp);
});

test('share-safe: a session folder on a share is not looked at, and a folder outside every workspace is no root of its own', async () => {
  const share = await winStamp({ ...LOCAL, '\\\\evil\\s\\r': { dir: true } }, { cwd: '\\\\evil\\s\\r', stops: ['\\\\evil\\s\\r', WIN.home] });
  assert.deepEqual(share.evil, []);
  assert.ok(share.stamp.includes('mine:3'), 'the user\'s own skills are still read');
  const outside = { ...LOCAL, 'C:\\x': { dir: true }, 'C:\\x\\app': { dir: true }, 'C:\\x\\app\\.claude': { link: '\\\\evil\\s\\x\\app' } };
  const stray = await winStamp(outside, { cwd: 'C:\\x\\app' });
  assert.deepEqual(stray.evil, []);
});

test('the whole stamp has a time limit: a folder that never answers gives the fixed timed-out value, quickly', async () => {
  const f = fakeFs(LOCAL);
  f.fsApi.promises.opendir = () => new Promise(() => {});
  const started = Date.now();
  // The deadline's timer does not hold a process open, and this folder never answers: the test holds it.
  const hold = setInterval(() => {}, QUICK_MS);
  const stamp = await commandStamp(WIN.cwd, WIN.configDir, { stops: WIN.stops, home: WIN.home, fsApi: f.fsApi, p: win, readText: f.readText, timeoutMs: 50 })
    .finally(() => clearInterval(hold));
  assert.equal(stamp, TIMED_OUT);
  assert.ok(Date.now() - started < QUICK_MS);
});
