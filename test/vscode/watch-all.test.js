'use strict';
// The editor side of "Watch all sessions": one question, the global setting and the file stay one switch. Fake config folder, fake windows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake } = require('./fake-vscode');
const { tempDir, cleanup } = require('../core/helpers');
const { KEYS, HOOK_DIR, makeSpool } = require('../core/hook-fixture');

const POSIX = process.platform !== 'win32';
installFake(createFake());
const { WatchAll, explanation, WATCH, SHOW, REVIEW } = require('../../src/vscode/watch-all');
test.after(cleanup);

function world({ answers = [WATCH], focused = true, wanted = false, platform = process.platform, signer = { publicKey: KEYS.publicKey } } = {}) {
  const root = tempDir('test-watch-ui-');
  const configDir = path.join(root, 'config');
  const storageDir = path.join(root, 'vibeskoding.familiar');
  const binDir = path.join(storageDir, 'hook', 'bin');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  for (const name of fs.readdirSync(HOOK_DIR)) fs.copyFileSync(path.join(HOOK_DIR, name), path.join(binDir, name));
  const log = { asked: [], shown: [], info: [], errors: [], states: [] };
  const setting = { value: wanted, get: () => setting.value, set: async (on) => { setting.value = on; } };
  const answer = async (text) => { log.asked.push(text); return answers.shift(); };
  const ui = { focused: () => focused, confirm: answer, ask: answer, show: async (t) => log.shown.push(t), info: async (t) => log.info.push(t), error: async (t) => log.errors.push(t) };
  const cards = { ready: Promise.resolve(), signer, sharedDir: makeSpool(), binDir, setWatchAll: (s) => log.states.push(s) };
  const all = new WatchAll({ cards, configDir, storageDir, setting, ui, platform });
  return { all, log, setting, file: path.join(configDir, 'settings.json'), configDir };
}

const has = (file) => fs.existsSync(file) && /familiar-hook/.test(fs.readFileSync(file, 'utf8'));

test('nothing is written without the click: closing the question changes nothing and the setting goes back off', { skip: !POSIX }, async () => {
  const w = world({ answers: [undefined], wanted: true });
  assert.equal(await w.all.turnOn(), 'declined');
  assert.equal(fs.existsSync(w.file), false);
  assert.equal(w.setting.value, false);
  assert.match(w.log.asked[0], new RegExp(w.file.replace(/[.\\]/g, '\\$&')));
});

test('turn on writes the hook and the setting; turn off removes it and the setting', { skip: !POSIX }, async () => {
  const w = world();
  assert.equal(await w.all.turnOn(), 'installed');
  assert.equal(has(w.file), true);
  assert.equal(w.setting.value, true);
  assert.equal(w.log.states.at(-1), 'on');
  assert.equal(await w.all.turnOff(), 'removed');
  assert.equal(has(w.file), false);
  assert.equal(w.setting.value, false);
  assert.equal(w.log.states.at(-1), 'off');
});

test('show the exact change: the hooks open in the editor and a second click is needed', { skip: !POSIX }, async () => {
  const no = world({ answers: [SHOW, 'Cancel'] });
  assert.equal(await no.all.turnOn(), 'declined');
  assert.equal(fs.existsSync(no.file), false);
  assert.match(no.log.shown[0], /PermissionRequest/);
  const yes = world({ answers: [SHOW, WATCH] });
  assert.equal(await yes.all.turnOn(), 'installed');
});

test('a settings file that cannot be read is refused with a reason and the setting stays off', { skip: !POSIX }, async () => {
  const w = world({ wanted: true });
  fs.writeFileSync(w.file, '{ broken');
  assert.equal(await w.all.turnOn(), 'unavailable');
  assert.equal(fs.readFileSync(w.file, 'utf8'), '{ broken');
  assert.equal(w.log.errors.length, 1);
  assert.equal(w.setting.value, false);
});

test('setting turned on: the focused window asks, another window does not; turned off: the hook goes without a question', { skip: !POSIX }, async () => {
  const away = world({ focused: false, wanted: true });
  assert.equal(await away.all.onSettingChanged(), 'unchanged');
  assert.deepEqual(away.log.asked, []);
  const here = world({ wanted: true });
  assert.equal(await here.all.onSettingChanged(), 'installed');
  here.setting.value = false;
  assert.equal(await here.all.onSettingChanged(), 'removed');
  assert.equal(has(here.file), false);
  assert.equal(here.log.asked.length, 1);
});

test('a hook removed by hand turns the setting off and the state off; one question at a time', { skip: !POSIX }, async () => {
  const w = world();
  await w.all.turnOn();
  fs.writeFileSync(w.file, '{}\n');
  assert.equal(await w.all.refresh(), 'off');
  assert.equal(w.setting.value, false);
  w.all.busy = true;
  assert.equal(await w.all.turnOn(), 'busy');
});

test('start: off while we were away removes our hook; on with a stale hook asks to review; Windows is unsupported', { skip: !POSIX }, async () => {
  const w = world();
  await w.all.turnOn();
  w.setting.value = false;
  assert.equal(await w.all.start(), 'removed');
  const stale = world({ answers: [WATCH, REVIEW, WATCH] });
  await stale.all.turnOn();
  stale.all.cards.sharedDir = makeSpool();
  assert.equal(await stale.all.start(), 'installed');
  assert.equal(stale.log.states.includes('stale'), true);
  const windows = world({ platform: 'win32' });
  assert.equal(await windows.all.turnOn(), 'unavailable');
  assert.equal(windows.log.states.at(-1), 'unsupported');
});

test('the explanation names the file, the events, the copy, all projects, Remote-SSH and the restart', () => {
  const text = explanation({ file: '/c/settings.json', backupDir: '/b' });
  for (const part of ['/c/settings.json', '/b', 'PermissionRequest', 'every project', 'Remote-SSH', 'restart', 'Project settings are not touched']) assert.ok(text.includes(part), part);
  assert.ok(text.split('\n').every((line) => line.length <= 500), 'notify cuts a longer line');
});
