'use strict';
// The editor side of "Watch all sessions": the click installs, the setting path asks; setting and file stay one switch. Fake config folder, fake windows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake } = require('./fake-vscode');
const { tempDir, cleanup } = require('../core/helpers');
const { KEYS, HOOK_DIR, makeSpool } = require('../core/hook-fixture');

const POSIX = process.platform !== 'win32';
installFake(createFake());
const { WatchAll, register, explanation, WATCH, REVIEW, REMOVE, UNDO, SHOW_FILE } = require('../../src/vscode/watch-all');
test.after(cleanup);

function world({ answers = [WATCH], notices = [], focused = true, wanted = false, platform = process.platform, signer = { publicKey: KEYS.publicKey }, risk = async () => undefined } = {}) {
  const root = tempDir('test-watch-ui-');
  const configDir = path.join(root, 'config');
  const storageDir = path.join(root, 'vibeskoding.familiar');
  const binDir = path.join(storageDir, 'hook', 'bin');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  for (const name of fs.readdirSync(HOOK_DIR)) fs.copyFileSync(path.join(HOOK_DIR, name), path.join(binDir, name));
  const log = { asked: [], shown: [], info: [], buttons: [], opened: [], errors: [], states: [] };
  const setting = { value: wanted, get: () => setting.value, set: async (on) => { setting.value = on; } };
  const answer = async (text) => { log.asked.push(text); return answers.shift(); };
  const ui = { focused: () => focused, ask: answer, show: async (t) => log.shown.push(t), info: async (t, ...buttons) => { log.info.push(t); if (!buttons.length) return undefined; log.buttons.push(buttons); return notices.shift(); }, open: async (f) => log.opened.push(f), error: async (t) => log.errors.push(t) };
  const cards = { ready: Promise.resolve(), signer, sharedDir: makeSpool(), binDir, setWatchAll: (s) => log.states.push(s) };
  const all = new WatchAll({ cards, configDir, storageDir, setting, ui, platform, risk });
  return { all, log, setting, file: path.join(configDir, 'settings.json'), configDir };
}

const has = (file) => fs.existsSync(file) && /familiar-hook/.test(fs.readFileSync(file, 'utf8'));

test('the click installs at once: no preview, no question, one notification that names the file', { skip: !POSIX }, async () => {
  const w = world();
  assert.equal(await w.all.turnOn(), 'installed');
  assert.equal(has(w.file), true);
  assert.deepEqual([w.log.shown, w.log.asked], [[], []]);
  assert.equal(w.log.info.length, 1);
  assert.ok(w.log.info[0].includes(w.file));
  assert.deepEqual(w.log.buttons, [[UNDO, SHOW_FILE]]);
  assert.deepEqual(w.log.opened, []);
});

test('Undo on the notification gives the settings back; Show file opens them and keeps the hook', { skip: !POSIX }, async () => {
  const undo = world({ notices: [UNDO] });
  fs.writeFileSync(undo.file, '{"model":"x"}\n');
  assert.equal(await undo.all.turnOn(), 'installed');
  assert.equal(fs.readFileSync(undo.file, 'utf8'), '{"model":"x"}\n');
  assert.equal(undo.setting.value, false);
  const show = world({ notices: [SHOW_FILE] });
  await show.all.turnOn();
  assert.deepEqual(show.log.opened, [show.file]);
  assert.equal(has(show.file), true);
});

test('security: the command, which any extension can run, writes nothing before the question is answered; the panel button stays one click', { skip: !POSIX }, async () => {
  const w = world();
  const cards = w.all.cards;
  const subscriptions = [];
  const wired = register({ context: { globalStorageUri: { fsPath: w.all.storageDir }, subscriptions }, cfg: () => ({ inspect: () => ({ globalValue: w.setting.value }), update: async (_key, on) => { w.setting.value = on === true; } }), panels: { cards }, life: { setTimeout, clearTimeout }, configDir: w.configDir });
  let answer;
  let asked;
  const question = new Promise((resolve) => { asked = resolve; });
  Object.assign(wired.all, { risk: w.all.risk, ui: { ...w.all.ui, ask: () => new Promise((resolve) => { answer = resolve; asked(); }) } });
  const running = wired.commands['familiar.watchAll']();
  await Promise.race([question, running]);
  assert.equal(fs.existsSync(w.file), false, 'nothing is written while the question is open');
  answer(undefined);
  await running;
  assert.equal(fs.existsSync(w.file), false, 'nor after it was closed');
  await cards.onWatchAll();
  assert.equal(has(w.file), true, 'the button installs at once');
  for (const subscription of subscriptions) subscription.dispose();
});

test('the setting path asks: closing the question writes nothing and the setting goes back off', { skip: !POSIX }, async () => {
  const w = world({ answers: [undefined], wanted: true });
  assert.equal(await w.all.onSettingChanged(), 'declined');
  assert.equal(fs.existsSync(w.file), false);
  assert.equal(w.setting.value, false);
  assert.ok(w.log.shown[0].includes(w.file), 'the file is named before the question');
});

test('a click while the question is open installs at once; a second question is not asked', { skip: !POSIX }, async () => {
  const w = world({ wanted: true });
  let close;
  let opened;
  const open = new Promise((resolve) => { opened = resolve; });
  w.all.ui.ask = () => new Promise((resolve) => { close = resolve; opened(); });
  const asking = w.all.onSettingChanged();
  await open;
  assert.equal(await w.all.askToTurnOn(), 'busy');
  assert.equal(await w.all.turnOn(), 'installed');
  close(undefined);
  assert.equal(await asking, 'declined');
  assert.equal(has(w.file), true);
  assert.equal(w.setting.value, true);
});

test('an open refusal message does not hold back the next click', { skip: !POSIX }, async () => {
  const w = world();
  fs.writeFileSync(w.file, '{ broken');
  w.all.ui.error = () => new Promise(() => {});
  assert.equal(await w.all.turnOn(), 'unavailable');
  fs.writeFileSync(w.file, '{}\n');
  assert.equal(await w.all.turnOn(), 'installed');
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

test('the setting path shows the exact change and the explanation before its one question; Cancel writes nothing', { skip: !POSIX }, async () => {
  const w = world({ answers: ['Cancel'], wanted: true });
  assert.equal(await w.all.onSettingChanged(), 'declined');
  assert.equal(fs.existsSync(w.file), false);
  assert.equal(w.log.asked.length, 1);
  for (const part of ['PermissionRequest', 'every project', '"hooks"']) assert.ok(w.log.shown[0].includes(part), part);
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

test('a hook removed by hand turns the setting off and the state off; one change at a time', { skip: !POSIX }, async () => {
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
  const stale = world({ answers: [REVIEW, WATCH] });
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
});

test('a session Familiar starts keeps its own settings file while all sessions are watched, and the header state says so', { skip: !POSIX }, async () => {
  const { PanelCards } = require('../../src/vscode/panel-cards');
  const storageDir = tempDir('test-watch-cards-');
  const cards = new PanelCards({ panels: { entries: new Map(), post: () => {} }, storageDir, hookDir: HOOK_DIR, keys: KEYS });
  cards.setWatchAll('on');
  const made = await cards.sessionSettings('draft-1');
  assert.equal(made.args[0], '--settings');
  assert.match(fs.readFileSync(made.file, 'utf8'), /PermissionRequest/);
  const payload = cards.approvalsOf({ store: { pendingCount: () => 0 }, covered: false });
  assert.equal(payload.all, 'on');
});

test('an unsafe editor program: the click writes nothing and says why, no question, nothing written; an installed unsafe hook is offered for removal', { skip: !POSIX }, async () => {
  const bad = world({ risk: async () => 'appimage', wanted: true });
  assert.equal(await bad.all.turnOn(), 'unavailable');
  assert.deepEqual(bad.log.asked, []);
  assert.match(bad.log.errors[0], /AppImage/);
  assert.equal(fs.existsSync(bad.file), false);
  assert.equal(bad.setting.value, false);
  const w = world({ answers: [REMOVE] });
  await w.all.turnOn();
  w.all.risk = async () => 'writable';
  assert.equal(await w.all.start(), 'removed');
  assert.equal(has(w.file), false);
});

test('after an editor update the state stays on: no question, no write to the settings', { skip: !POSIX }, async () => {
  const w = world({ wanted: true });
  const editor = (name) => {
    const file = path.join(w.configDir, name);
    fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
    return file;
  };
  w.all.execPath = editor('server-aaa');
  await w.all.turnOn();
  const before = [fs.readFileSync(w.file, 'utf8'), fs.statSync(w.file).mtimeMs];
  assert.doesNotMatch(before[0], /server-aaa/);
  fs.rmSync(w.all.execPath);
  w.all.execPath = editor('server-bbb');
  assert.equal(await w.all.start(), 'unchanged');
  assert.equal(w.all.state, 'on');
  assert.deepEqual(w.log.asked, []);
  assert.deepEqual([fs.readFileSync(w.file, 'utf8'), fs.statSync(w.file).mtimeMs], before);
});
