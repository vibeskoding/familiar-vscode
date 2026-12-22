'use strict';
// The consent step of the approval hook (src/vscode/hook-consent.js): off by default, a dry run before any write, one question, a backup, an
// uninstall that removes only Familiar's entries. Every test names its own settings folder under <repo>/.cache: the real user settings are
// never read or written, and the editor's windows are a recording stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake } = require('./fake-vscode');
const h = require('../core/helpers');
const spoolAuth = require('../../src/core/spool-auth');

const fake = installFake(createFake({}));
const { HookConsent, MEMENTO_KEY, INSTALL, REMOVE, REVIEW } = require('../../src/vscode/hook-consent');
const installer = require('../../src/core/hook-install');
const hookSettings = require('../../src/core/hook-settings');

test.after(() => {
  fake.uninstall();
  h.cleanup();
});

const POSIX = process.platform !== 'win32';
const KEYS = spoolAuth.generateKeys();
const HOOK_DIR = path.resolve(__dirname, '..', '..', 'media', 'hook');
const OWNER = { model: 'opus', hooks: { PermissionRequest: [{ hooks: [{ type: 'command', command: '/usr/bin/true' }] }] } };

/** A consent step on a temporary "config folder", with recording stand-ins for the panel's cards, the memento and the windows. */
function setup({ answers = [], platform = 'linux', signer = spoolAuth.signerOf(KEYS) } = {}) {
  const dir = h.tempDir('test-consent-');
  const configDir = path.join(dir, 'claude');
  const storageDir = path.join(dir, 'storage');
  const spoolDir = path.join(dir, 'spool');
  fs.mkdirSync(spoolDir, { recursive: true });
  const state = new Map();
  const calls = { userHook: [], shown: [], asked: [], info: [], error: [] };
  const asks = [...answers];
  const cards = { sharedDir: spoolDir, binDir: HOOK_DIR, signer: signer || undefined, ready: Promise.resolve(), setUserHook: (v) => calls.userHook.push(v) };
  const ui = {
    showText: async (text) => { calls.shown.push({ text, fileExistedThen: fs.existsSync(path.join(configDir, 'settings.json')) }); },
    ask: async (question, buttons) => { calls.asked.push({ question, buttons }); return asks.shift(); },
    info: async (text) => { calls.info.push(text); },
    error: async (text) => { calls.error.push(text); },
  };
  const consent = new HookConsent({ cards, configDir, storageDir, memento: { get: (k) => state.get(k), update: async (k, v) => { if (v === undefined) state.delete(k); else state.set(k, v); } }, ui, platform });
  return { consent, calls, state, configDir, file: path.join(configDir, 'settings.json'), storageDir, cards };
}

const writeOwner = (file, value = OWNER) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

test('OFF BY DEFAULT: a fresh start, with a settings file present, reads nothing, writes nothing and asks nothing', async () => {
  const t = setup();
  writeOwner(t.file);
  const before = fs.readFileSync(t.file);
  const mtime = fs.statSync(t.file).mtimeMs;
  assert.equal(await t.consent.check(), 'off');
  assert.deepEqual(fs.readFileSync(t.file), before);
  assert.equal(fs.statSync(t.file).mtimeMs, mtime);
  assert.deepEqual([t.calls.userHook, t.calls.shown, t.calls.asked, t.calls.info, t.calls.error], [[], [], [], [], []]);
  assert.equal(t.state.size, 0);
  assert.equal(fs.existsSync(t.storageDir), false, 'no backup folder either');
  const none = setup();
  assert.equal(await none.consent.check(), 'off');
  assert.equal(fs.existsSync(none.configDir), false, 'no settings folder is made for an owner who never consented');
});

test('install: the dry run is shown BEFORE the question, and nothing is written until the owner chooses Install', async () => {
  const t = setup({ answers: [INSTALL] });
  writeOwner(t.file);
  const original = fs.readFileSync(t.file, 'utf8');
  assert.equal(await t.consent.install(), 'installed');
  const [shown] = t.calls.shown;
  assert.ok(shown.text.includes(t.file), 'the preview names the file');
  assert.ok(shown.text.includes(path.join(t.storageDir, 'hook', 'backups')), 'and where the backup goes');
  assert.match(shown.text, /^\+ .*"PermissionRequest"/m, 'and shows the exact added lines');
  assert.ok(shown.text.includes('Familiar: Remove the Approval Hook'), 'and how to undo it');
  assert.equal(fs.readFileSync(t.file, 'utf8'), JSON.stringify({ ...OWNER, hooks: JSON.parse(fs.readFileSync(t.file, 'utf8')).hooks }, null, 2) + '\n');
  assert.deepEqual(t.calls.asked[0].buttons, [INSTALL, 'Cancel']);
  const [backup] = fs.readdirSync(path.join(t.storageDir, 'hook', 'backups'));
  assert.equal(fs.readFileSync(path.join(t.storageDir, 'hook', 'backups', backup), 'utf8'), original, 'the backup is the original file');
  assert.deepEqual(t.calls.userHook, [true]);
  assert.equal(t.state.get(MEMENTO_KEY).consented, true);
  assert.match(t.calls.info[0], /installed.*saved first/);
});

test('install: Cancel, a closed notification and no answer all mean no: the file is untouched, no backup, no state, the panel is not told', async () => {
  for (const answer of ['Cancel', undefined, 'something else']) {
    const t = setup({ answers: [answer] });
    writeOwner(t.file);
    const bytes = fs.readFileSync(t.file);
    assert.equal(await t.consent.install(), 'declined');
    assert.deepEqual(fs.readFileSync(t.file), bytes, String(answer));
    assert.equal(fs.existsSync(t.storageDir), false);
    assert.equal(t.state.size, 0);
    assert.deepEqual(t.calls.userHook, []);
    assert.equal(t.calls.shown.length, 1, 'the owner did see the dry run');
  }
  const none = setup({ answers: ['Cancel'] });
  assert.equal(await none.consent.install(), 'declined');
  assert.equal(fs.existsSync(none.configDir), false, 'no settings file is created by a declined install');
});

test('install twice: the second says it is already installed and writes nothing', async () => {
  const t = setup({ answers: [INSTALL] });
  assert.equal(await t.consent.install(), 'installed');
  const bytes = fs.readFileSync(t.file);
  assert.equal(await t.consent.install(), 'unchanged');
  assert.deepEqual(fs.readFileSync(t.file), bytes);
  assert.equal(t.calls.asked.length, 1, 'not asked again');
});

test('install is refused, with a plain message and no change, for a settings file that is not JSON; and on Windows; and before the key exists', async () => {
  const bad = setup({ answers: [INSTALL] });
  fs.mkdirSync(bad.configDir, { recursive: true });
  fs.writeFileSync(bad.file, '{ not json');
  assert.equal(await bad.consent.install(), 'unavailable');
  assert.equal(fs.readFileSync(bad.file, 'utf8'), '{ not json');
  assert.match(bad.calls.error[0], /could not be read as JSON/);
  assert.equal(bad.calls.shown.length, 0);

  const win = setup({ platform: 'win32', answers: [INSTALL] });
  assert.equal(await win.consent.install(), 'unavailable');
  assert.match(win.calls.info[0], /not available on Windows/);
  assert.equal(fs.existsSync(win.configDir), false);

  const early = setup({ signer: null, answers: [INSTALL] });
  assert.equal(await early.consent.install(), 'unavailable');
  assert.equal(fs.existsSync(early.configDir), false);
});

test('uninstall: shows what goes, asks, then removes only Familiar\'s entries; the owner\'s settings come back exactly', async () => {
  const t = setup({ answers: [INSTALL, REMOVE] });
  writeOwner(t.file);
  await t.consent.install();
  const installed = JSON.parse(fs.readFileSync(t.file, 'utf8'));
  assert.equal(installed.hooks.PermissionRequest.length, 2);
  assert.equal(await t.consent.uninstall(), 'removed');
  assert.deepEqual(JSON.parse(fs.readFileSync(t.file, 'utf8')), OWNER);
  assert.match(t.calls.shown[1].text, /will remove its approval hook/);
  assert.deepEqual(t.calls.userHook, [true, false]);
  assert.equal(t.state.size, 0, 'the consent is forgotten');
  assert.equal(await t.consent.uninstall(), 'unchanged', 'nothing left to remove');
  const declined = setup({ answers: [INSTALL, 'Cancel'] });
  await declined.consent.install();
  const bytes = fs.readFileSync(declined.file);
  assert.equal(await declined.consent.uninstall(), 'declined');
  assert.deepEqual(fs.readFileSync(declined.file), bytes);
});

test('check at start-up, for an owner who consented: current turns the panel route on; an entry that is gone is forgotten; an out-of-date one is not trusted and a review is offered', { skip: !POSIX }, async () => {
  const t = setup({ answers: [INSTALL] });
  await t.consent.install();
  t.calls.userHook.length = 0;
  assert.equal(await t.consent.check(), 'current');
  assert.deepEqual(t.calls.userHook, [true]);

  const wanted = await t.consent.wanted();
  const moved = setup({ answers: [REVIEW, INSTALL] });
  moved.state.set(MEMENTO_KEY, { consented: true });
  fs.mkdirSync(moved.configDir, { recursive: true });
  await installer.install({ file: moved.file, hooks: hookSettings.buildHooks({ spoolDir: moved.cards.sharedDir, hookDir: HOOK_DIR, publicKey: spoolAuth.generateKeys().publicKey, platform: 'linux' }), backupDir: path.join(moved.storageDir, 'hook', 'backups') });
  assert.ok(wanted);
  assert.equal(await moved.consent.check(), 'stale');
  assert.deepEqual(moved.calls.userHook, [false, true], 'not trusted while stale, on again after the owner reviewed and installed');
  assert.equal(moved.calls.asked[0].buttons[0], REVIEW);
  assert.equal(moved.calls.shown.length, 1, 'the refresh goes through the same dry run');
  assert.equal(await moved.consent.check(), 'current');

  const gone = setup();
  gone.state.set(MEMENTO_KEY, { consented: true });
  writeOwner(gone.file);
  assert.equal(await gone.consent.check(), 'absent');
  assert.equal(gone.state.size, 0, 'the owner removed it by hand: the consent is forgotten, nothing is written');
  assert.deepEqual(gone.calls.userHook, [false]);
  assert.equal(JSON.parse(fs.readFileSync(gone.file, 'utf8')).model, 'opus');
});

test('check never writes: a stale entry with the owner choosing Later leaves the file as it was', { skip: !POSIX }, async () => {
  const t = setup({ answers: ['Later'] });
  t.state.set(MEMENTO_KEY, { consented: true });
  fs.mkdirSync(t.configDir, { recursive: true });
  await installer.install({ file: t.file, hooks: hookSettings.buildHooks({ spoolDir: t.cards.sharedDir, hookDir: HOOK_DIR, publicKey: spoolAuth.generateKeys().publicKey, platform: 'linux' }), backupDir: path.join(t.storageDir, 'hook', 'backups') });
  const bytes = fs.readFileSync(t.file);
  assert.equal(await t.consent.check(), 'stale');
  assert.deepEqual(fs.readFileSync(t.file), bytes);
  assert.deepEqual(t.calls.userHook, [false]);
});

test('the consent step never looks for the real user settings: the folder is handed in, and the source has no home folder lookup', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '..', '..', 'src', 'vscode', 'hook-consent.js'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
  assert.doesNotMatch(source, /homedir|process\.env|os\.homedir|\.claude/);
});
