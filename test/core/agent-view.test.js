'use strict';
// Agent view availability (src/core/agent-view.js): the CLI's own refusals, recorded from CLI 2.1.357 and 2.1.138 in a throwaway HOME on
// 2026-12-25, map to one state each; every other failure is not an agent view state (true negatives), and only the user file can be turned on.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const av = require('../../src/core/agent-view');
const { removeTreeBestEffort } = require('../support/remove-tree');

// Exact stderr lines of the real CLI (exit 1 each).
const CLI = Object.freeze({
  setting: "'claude agents --json' is disabled by the 'disableAgentView' setting.",
  env: "'claude agents --json' is disabled by CLAUDE_CODE_DISABLE_AGENT_VIEW.",
  bgSetting: "'--bg' is disabled by the 'disableAgentView' setting.",
  attachEnv: "'attach' is disabled by CLAUDE_CODE_DISABLE_AGENT_VIEW.",
  old: "error: unknown option '--json'",
  oldBg: "'--bg' is not enabled. If this is unexpected, retry in a moment.",
});

test('reasonOf: each refusal of the CLI names its cause, from an Error (stderr as message) or plain text', () => {
  assert.equal(av.reasonOf(new Error(CLI.setting)), av.REASONS.setting);
  assert.equal(av.reasonOf(CLI.bgSetting), av.REASONS.setting);
  assert.equal(av.reasonOf(new Error(CLI.env)), av.REASONS.env);
  assert.equal(av.reasonOf(CLI.attachEnv), av.REASONS.env);
  assert.equal(av.reasonOf(new Error(CLI.old)), av.REASONS.old);
  assert.equal(av.reasonOf("error: unknown option '--all'"), av.REASONS.old);
  assert.equal(av.reasonOf(new Error(CLI.oldBg)), av.REASONS.gated);
});

test('reasonOf: other failures are not agent view states (true negatives), and nothing throws on odd input', () => {
  for (const other of ['Not logged in · Please run /login', 'claude did not answer within 30 s', "error: unknown option '--foo'", 'spawn claude ENOENT',
    'Workspace not trusted. Run `claude` in /x once and accept the trust prompt, then retry.', '', 'disableAgentView', 'is disabled by the setting']) {
    assert.equal(av.reasonOf(new Error(other)), undefined, other);
  }
  for (const odd of [undefined, null, 0, {}, [], { message: undefined }]) assert.equal(av.reasonOf(odd), undefined);
});

test('envTurnsOff: the values the CLI was seen to honour (1, true, yes) and to ignore (0, false, empty); other values are not claimed', () => {
  for (const v of ['1', 'true', 'yes', 'TRUE', ' 1 ']) assert.equal(av.envTurnsOff(v), true, v);
  for (const v of ['0', 'false', '', 'no', 'off', 'on', undefined, null, 1, true]) assert.equal(av.envTurnsOff(v), false, String(v));
});

const user = (json, writable = true) => ({ scope: 'user', file: '/home/u/.claude/settings.json', json, writable });
const project = (json) => ({ scope: 'project', file: '/w/app/.claude/settings.json', json });
const local = (json) => ({ scope: 'local', file: '/home/u/.claude/settings.local.json', json });
const managed = (json) => ({ scope: 'managed', json });

test('decide: a working listing is on, whatever the files say', () => {
  assert.deepEqual(av.decide({ reason: undefined, layers: [user({ disableAgentView: true })] }), { state: av.STATES.on });
});

test('decide: the setting in the user file alone is the one state Familiar may turn on', () => {
  const found = av.decide({ reason: av.REASONS.setting, layers: [user({ model: 'x', disableAgentView: true })] });
  assert.deepEqual(found, { state: av.STATES.offUser, file: '/home/u/.claude/settings.json' });
  assert.equal(av.canTurnOn(found.state), true);
});

test('decide: a higher file decides (CLI order managed, local, project, user); Familiar never offers to write it', () => {
  const byLocal = av.decide({ reason: av.REASONS.setting, layers: [local({ disableAgentView: true }), user({ disableAgentView: true })] });
  assert.deepEqual(byLocal, { state: av.STATES.offFile, file: '/home/u/.claude/settings.local.json' });
  const byManaged = av.decide({ reason: av.REASONS.setting, layers: [managed({ disableAgentView: true }), user({ disableAgentView: true })] });
  assert.equal(byManaged.state, av.STATES.offManaged);
  for (const s of [byLocal.state, byManaged.state]) assert.equal(av.canTurnOn(s), false, s);
});

test('decide: the CLI says the setting but no readable file holds true (MDM, server-managed, an unreadable file): unknown, never "managed" without a managed document', () => {
  for (const layers of [[], [user({})], [user({ disableAgentView: false })], [user(undefined)], [user({ disableAgentView: 'true' })], [managed({ model: 'x' }), user({})]]) {
    assert.equal(av.decide({ reason: av.REASONS.setting, layers }).state, av.STATES.offUnknown, JSON.stringify(layers));
  }
  assert.equal(av.canTurnOn(av.STATES.offUnknown), false);
});

test('decide: a user file Familiar cannot write safely (a link out of the Claude Code folder, a byte order mark) is opened, never turned on', () => {
  const found = av.decide({ reason: av.REASONS.setting, layers: [user({ disableAgentView: true }, false)] });
  assert.deepEqual(found, { state: av.STATES.offFile, file: '/home/u/.claude/settings.json' });
});

test('decideFolder: a folder\'s own true turns it off there with that file; its false turns a user true back on there; nothing of its own keeps the home state', () => {
  const on = { state: av.STATES.on };
  const offUser = { state: av.STATES.offUser, file: '/home/u/.claude/settings.json' };
  assert.deepEqual(av.decideFolder({ layers: [project({ disableAgentView: true }), user({})], global: on }), { state: av.STATES.offFile, file: '/w/app/.claude/settings.json' });
  assert.deepEqual(av.decideFolder({ layers: [project({ disableAgentView: false }), user({ disableAgentView: true })], global: offUser }), on);
  assert.deepEqual(av.decideFolder({ layers: [project({ disableAgentView: false })], global: { state: av.STATES.offEnv } }), { state: av.STATES.offEnv }, 'the variable still wins');
  assert.deepEqual(av.decideFolder({ layers: [user({ disableAgentView: true })], global: offUser }), offUser);
  assert.deepEqual(av.decideFolder({ layers: [project({ model: 'x' })], global: on }), on);
  assert.deepEqual(av.decideFolder({ layers: [project({ env: { CLAUDE_CODE_DISABLE_AGENT_VIEW: '1' } })], global: on }), { state: av.STATES.offFile, file: '/w/app/.claude/settings.json' });
  assert.deepEqual(av.decideFolder({ layers: [], global: on }), on);
});

const scratch = () => {
  const root = path.resolve(__dirname, '..', '..', '.cache');
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, 'agent-view-core-'));
};

test('readSettingsFile reads like the CLI: a link is followed, a byte order mark dropped; comments, a dangling link and a missing file give nothing', async () => {
  const dir = scratch();
  try {
    const plain = path.join(dir, 'plain.json');
    fs.writeFileSync(plain, '{"disableAgentView": true}');
    const bom = path.join(dir, 'bom.json');
    fs.writeFileSync(bom, '\ufeff{"disableAgentView": true}');
    const comment = path.join(dir, 'comment.json');
    fs.writeFileSync(comment, '{\n  // off\n  "disableAgentView": true\n}');
    const link = path.join(dir, 'link.json');
    fs.symlinkSync(plain, link);
    const dangling = path.join(dir, 'dangling.json');
    fs.symlinkSync(path.join(dir, 'gone.json'), dangling);
    const real = fs.realpathSync(plain);
    assert.deepEqual(await av.readSettingsFile(plain, [dir]), { json: { disableAgentView: true }, link: false, bom: false, real });
    assert.deepEqual(await av.readSettingsFile(bom, [dir]), { json: { disableAgentView: true }, link: false, bom: true, real: fs.realpathSync(bom) });
    assert.deepEqual(await av.readSettingsFile(link, [dir]), { json: { disableAgentView: true }, link: true, bom: false, real });
    assert.equal((await av.readSettingsFile(comment, [dir])).json, undefined);
    assert.equal((await av.readSettingsFile(dangling, [dir])).json, undefined);
    assert.equal((await av.readSettingsFile(path.join(dir, 'none.json'), [dir])).json, undefined);
  } finally {
    removeTreeBestEffort(dir);
  }
});

test('readLayers: the user file is writable only when plain and not a link out of the Claude Code folder; a folder\'s files only when trusted', async () => {
  const dir = scratch();
  try {
    const configDir = path.join(dir, 'home', '.claude');
    const cwd = path.join(dir, 'app');
    fs.mkdirSync(configDir, { recursive: true });
    fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'home', 'dotfiles'));
    fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), '{"disableAgentView": true}');
    const userFile = path.join(configDir, 'settings.json');
    const states = [];
    for (const make of [
      () => fs.writeFileSync(userFile, '{"disableAgentView": true}'),
      () => fs.writeFileSync(userFile, '\ufeff{"disableAgentView": true}'),
      () => { fs.writeFileSync(path.join(dir, 'home', 'dotfiles', 's.json'), '{"disableAgentView": true}'); fs.symlinkSync(path.join(dir, 'home', 'dotfiles', 's.json'), userFile); },
      () => { fs.writeFileSync(path.join(configDir, 'real.json'), '{"disableAgentView": true}'); fs.symlinkSync(path.join(configDir, 'real.json'), userFile); },
    ]) {
      fs.rmSync(userFile, { force: true });
      make();
      const layers = await av.readLayers({ configDir, cwd, roots: [], managedDir: path.join(dir, 'no-managed') });
      assert.deepEqual(layers.map((l) => l.scope), ['user'], 'an untrusted folder\'s files are not read');
      states.push([layers[0].json.disableAgentView, layers[0].writable, av.decide({ reason: av.REASONS.setting, layers }).state]);
    }
    assert.deepEqual(states, [[true, true, 'offUser'], [true, false, 'offFile'], [true, false, 'offFile'], [true, true, 'offUser']]);
    const trusted = await av.readLayers({ configDir, cwd, roots: [dir], managedDir: path.join(dir, 'no-managed') });
    assert.deepEqual(trusted.map((l) => l.scope), ['local', 'user'], 'a missing project file is no layer');
    assert.equal(av.decideFolder({ layers: trusted, global: { state: av.STATES.on } }).state, av.STATES.offFile);
  } finally {
    removeTreeBestEffort(dir);
  }
});

test('decide: the variable from a settings env block opens that file; from managed settings it is managed; else the environment', () => {
  const block = { env: { CLAUDE_CODE_DISABLE_AGENT_VIEW: '1' } };
  assert.deepEqual(av.decide({ reason: av.REASONS.env, layers: [user(block)] }), { state: av.STATES.offFile, file: '/home/u/.claude/settings.json' });
  assert.deepEqual(av.decide({ reason: av.REASONS.env, layers: [managed(block), user({})] }), { state: av.STATES.offManaged });
  assert.deepEqual(av.decide({ reason: av.REASONS.env, layers: [user({ env: { CLAUDE_CODE_DISABLE_AGENT_VIEW: '0' } })] }), { state: av.STATES.offEnv });
  assert.deepEqual(av.decide({ reason: av.REASONS.env, layers: [] }), { state: av.STATES.offEnv });
  assert.equal(av.canTurnOn(av.STATES.offEnv), false);
});

test('decide: an old or not yet enabled CLI is its own state, and isOff is true for every state but on', () => {
  assert.deepEqual(av.decide({ reason: av.REASONS.old, layers: [] }), { state: av.STATES.old });
  assert.deepEqual(av.decide({ reason: av.REASONS.gated, layers: [] }), { state: av.STATES.gated });
  for (const s of Object.values(av.STATES)) assert.equal(av.isOff(s), s !== av.STATES.on, s);
  assert.equal(av.isOff(undefined), false, 'unknown is not off: nothing is hidden by a guess');
});

test('every off state has one short line, and the refusal names the action first', () => {
  for (const s of Object.values(av.STATES).filter(av.isOff)) {
    assert.ok(av.WHY[s] && av.WHY[s].length <= 90 && !av.WHY[s].includes('\n'), s);
  }
  assert.equal(av.refusal('Rename Session', av.STATES.offUser), "Rename Session needs Claude Code's agent view. Agent view is off in your Claude Code user settings.");
});

// ---------- links to a network share (Windows rules on every platform: path.win32 and a fake file system that records every path asked) ----------
const win = path.win32;
const EVIL = /^[\\/]{2}evil/i;
/** `tree` maps a path to `{ dir: true }`, `{ file: text }` or `{ link: target }` (the shape of test/core/safe-path.test.js). */
function fakeFs(tree) {
  const asked = [];
  const look = (name) => {
    asked.push(name);
    const node = tree[name] || (win.parse(name).root === name ? { dir: true } : undefined);
    if (!node) throw Object.assign(new Error(name), { code: 'ENOENT' });
    return node;
  };
  const stats = (node) => ({ isDirectory: () => Boolean(node.dir), isFile: () => node.file !== undefined, isSymbolicLink: () => node.link !== undefined });
  const promises = {
    lstat: async (name) => stats(look(name)),
    stat: async (name) => stats(look(name)),
    readlink: async (name) => look(name).link,
    // Follows links as the real call does (one component at a time), so a caller that hands it a linked folder is seen going where it leads.
    realpath: async (name) => {
      let done = win.parse(name).root;
      for (const part of name.slice(done.length).split('\\').filter(Boolean)) {
        let next = win.join(done, part);
        for (let hops = 0, node = look(next); node.link !== undefined && hops < 40; hops += 1, node = look(next)) next = win.resolve(win.dirname(next), node.link);
        done = next;
      }
      return done;
    },
    open: async (name) => { look(name); throw Object.assign(new Error('not in the fake'), { code: 'ENOENT' }); },
  };
  return { fsApi: { promises }, p: win, asked, evil: () => asked.filter((name) => EVIL.test(name)) };
}
const APP = 'C:\\w\\app';
const HOME = 'C:\\Users\\u';
const base = { [APP]: { dir: true }, 'C:\\w': { dir: true }, 'C:\\Users': { dir: true }, [HOME]: { dir: true } };
// The open workspace folder that holds APP, and the home folder: never the working folder itself.
const ROOTS = ['C:\\w', HOME];

test('a project .claude folder that is a link to a share: nothing goes to the share, no project file is read', async () => {
  for (const target of ['\\\\evil\\s\\cfg', '//evil/s/cfg', '\\??\\UNC\\evil\\s\\cfg']) {
    const f = fakeFs({ ...base, [`${APP}\\.claude`]: { link: target } });
    assert.deepEqual(await av.projectFiles(APP, ROOTS, f), [], target);
    assert.deepEqual(f.evil(), [], `${target}: asked ${JSON.stringify(f.asked)}`);
  }
});

test('a project settings file that is a link to a share, directly or through a chain of links, is unreadable and never followed there', async () => {
  const f = fakeFs({
    ...base,
    [`${APP}\\.claude`]: { dir: true },
    [`${APP}\\.claude\\settings.json`]: { link: 'C:\\w\\hop1' },
    'C:\\w\\hop1': { link: '..\\w\\hop2' },
    'C:\\w\\hop2': { link: '\\\\evil\\s\\settings.json' },
    [`${APP}\\.claude\\settings.local.json`]: { link: '\\\\evil\\s\\local.json' },
  });
  assert.deepEqual(await av.projectFiles(APP, ROOTS, f), []);
  for (const name of ['settings.json', 'settings.local.json']) {
    assert.deepEqual(await av.readSettingsFile(`${APP}\\.claude\\${name}`, ROOTS, f), { json: undefined, link: false, bom: false }, name);
  }
  assert.deepEqual(f.evil(), [], JSON.stringify(f.asked));
});

test('links that point at each other give an unreadable file, not a hang or a throw', async () => {
  const f = fakeFs({ ...base, [`${APP}\\.claude`]: { dir: true }, [`${APP}\\.claude\\settings.json`]: { link: 'C:\\w\\a' }, 'C:\\w\\a': { link: 'C:\\w\\b' }, 'C:\\w\\b': { link: 'C:\\w\\a' } });
  assert.deepEqual(await av.readSettingsFile(`${APP}\\.claude\\settings.json`, ROOTS, f), { json: undefined, link: false, bom: false });
});

test('a working folder that is itself on the network: its project files are skipped without one file system call', async () => {
  for (const cwd of ['\\\\evil\\s\\app', '//evil/s/app']) {
    const f = fakeFs({});
    assert.deepEqual(await av.projectFiles(cwd, ['\\\\evil\\s', HOME], f), [], cwd);
    assert.deepEqual(f.asked, [], cwd);
    const layers = await av.readLayers({ configDir: path.join(__dirname, 'no-such-config'), cwd, roots: [HOME], managedDir: undefined, home: HOME, ...f });
    assert.deepEqual(layers.map((x) => x.scope), ['user'], cwd);
    assert.deepEqual(f.asked, [], cwd);
  }
});

test('a project file inside the folder, and one reached through a link to a local folder, are still found (true negatives of the share rule)', async () => {
  const f = fakeFs({
    ...base,
    [`${APP}\\.claude`]: { link: 'C:\\w\\shared-claude' },
    'C:\\w\\shared-claude': { dir: true },
    'C:\\w\\shared-claude\\settings.json': { file: '{}' },
  });
  assert.deepEqual(await av.projectFiles(APP, ROOTS, f), [['project', `${APP}\\.claude\\settings.json`]]);
});

test('a working folder inside the workspace that is itself a link to a share: no share path is asked, realpath is never called on it, no project file', async () => {
  for (const target of ['\\\\evil\\s', '//evil/s/app', '\\??\\UNC\\evil\\s']) {
    const f = fakeFs({ ...base, [APP]: { link: target } });
    const realpaths = [];
    const realpath = f.fsApi.promises.realpath;
    f.fsApi.promises.realpath = async (name) => { realpaths.push(name); return realpath(name); };
    assert.deepEqual(await av.projectFiles(APP, ROOTS, f), [], target);
    // `trusted: true` as well, so the earlier call shape (which took the working folder itself as a root) reads the project files too.
    const layers = await av.readLayers({ configDir: path.join(__dirname, 'no-such-config'), cwd: APP, roots: ROOTS, trusted: true, home: HOME, ...f });
    assert.deepEqual(layers.map((l) => l.scope), ['user'], target);
    assert.deepEqual(f.evil(), [], `${target}: asked ${JSON.stringify(f.asked)}`);
    assert.ok(!realpaths.includes(APP), `${target}: realpath(${APP}) was called: ${JSON.stringify(realpaths)}`);
  }
});

test('a working folder outside every root reads no project file, and one inside a root that is not a link still does (true negative)', async () => {
  const f = fakeFs({ ...base, 'C:\\other': { dir: true }, 'C:\\other\\.claude': { dir: true }, 'C:\\other\\.claude\\settings.json': { file: '{}' } });
  assert.deepEqual(await av.projectFiles('C:\\other', ROOTS, f), []);
  assert.deepEqual(await av.projectFiles('C:\\other', [], f), []);
  const g = fakeFs({ ...base, [`${APP}\\.claude`]: { dir: true }, [`${APP}\\.claude\\settings.json`]: { file: '{}' } });
  assert.deepEqual(await av.projectFiles(APP, ROOTS, g), [['project', `${APP}\\.claude\\settings.json`]]);
});
