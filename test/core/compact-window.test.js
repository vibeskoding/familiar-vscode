'use strict';
// The auto-compact window (src/core/compact-window.js): the size as the user types it, the order of the places the CLI reads it from, and the save into
// the user settings, which must keep every other key, refuse a file it cannot read as JSON and a link out of the config folder, and keep a first copy.
// Every file lives in a temporary tree under .cache/; nothing reads or writes the real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const win = require('../../src/core/compact-window');
const logic = require('../../src/core/composer-logic');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const MODEL = 'claude-opus-5-6';
const settingsOf = (dir) => path.join(dir, 'settings.json');
const read = (dir) => JSON.parse(fs.readFileSync(settingsOf(dir), 'utf8'));

test('parseSize: the forms the CLI command takes, its 100k minimum and the schema bound, true and false positives', () => {
  const ok = [['auto', 'auto'], [' AUTO ', 'auto'], ['100000', 100000], ['100k', 100000], ['500k', 500000], ['500K', 500000], ['1M', 1000000], ['1m', 1000000],
    ['1.5M', 1500000], ['1.1M', 1100000], ['250,000', 250000], ['250_000', 250000], ['250 000', 250000], ['400', 400000], ['100', 100000], ['1000', 1000000],
    ['1000000000', 1e9], ['  600k  ', 600000]];
  for (const [input, value] of ok) assert.deepEqual(win.parseSize(input), { ok: true, value }, input);
  const bad = [['', 'empty'], ['   ', 'empty'], [undefined, 'empty'], [null, 'empty'], ['abc', 'number'], ['-200k', 'number'], ['2e5', 'number'], ['1e10', 'number'],
    ['500kb', 'number'], ['500 tokens', 'number'], ['５００k', 'number'], ['1.0005k', 'number'], ['25,00', 'number'], ['99999', 'min'], ['99', 'min'], ['1001', 'min'],
    ['99.999k', 'min'], ['0', 'min'], ['1000000001', 'max'], ['2000M', 'max']];
  for (const [input, reason] of bad) assert.deepEqual(win.parseSize(input), { ok: false, reason }, String(input));
  assert.equal(win.parseSize, logic.parseWindowSize, 'the page and the host share one rule');
});

test('commandArg: the size as the command writes it', () => {
  assert.deepEqual([1000000, 2000000, 400000, 250500, 'auto'].map(win.commandArg), ['1m', '2m', '400k', '250500', 'auto']);
});

test('envWindow: a plain number is tokens and counts as 100k below it; suffixes; anything else is ignored', () => {
  assert.deepEqual(['200', '200000', '200k', '1M', '1.5m', ' 300000 ', '99999'].map(win.envWindow), [100000, 200000, 200000, 1000000, 1500000, 300000, 100000]);
  for (const raw of [undefined, '', 'auto', 'abc', '-5', '0', '2e5', 'k']) assert.equal(win.envWindow(raw), undefined, String(raw));
});

test('canonicalModel: the window mark, a date and the display name map to the catalogue id; a name that is not a model id is refused', () => {
  assert.equal(win.canonicalModel('claude-opus-5-6[1m]'), MODEL);
  assert.equal(win.canonicalModel('Opus 5.6'), MODEL);
  assert.equal(win.canonicalModel('claude-opus-5-6-20261221'), MODEL);
  assert.equal(win.canonicalModel('claude-new-9-1-20270101'), 'claude-new-9-1', 'a model the catalogue does not know keeps its id');
  for (const raw of [undefined, '', '   ', '__proto__', 'constructor', 'a b', 'x'.repeat(101), '"quoted"']) assert.equal(win.canonicalModel(raw), null, String(raw));
});

test('windowsIn: the model entry under any of its names and the top-level key; a value the CLI refuses counts as unset', () => {
  assert.deepEqual(win.windowsIn({ autoCompactWindow: 300000, modelSettings: { 'claude-opus-5-6[1m]': { autoCompactWindow: 'auto' } } }, MODEL), { all: 300000, model: 'auto' });
  assert.deepEqual(win.windowsIn({ autoCompactWindow: 99999, modelSettings: { [MODEL]: { autoCompactWindow: '500k' } } }, MODEL), {}, 'below the minimum and a string are not windows');
  assert.deepEqual(win.windowsIn({ modelSettings: { 'claude-sonnet-5-6': { autoCompactWindow: 500000 } } }, MODEL), {}, 'another model');
  assert.deepEqual(win.windowsIn({ modelSettings: [] }, MODEL), {});
  assert.deepEqual(win.windowsIn(undefined, MODEL), {});
});

test('decide: the variable, then managed, local, project and user; inside one file the model entry beats the top-level key; a higher file decides with either', () => {
  const layers = (managed = {}, local = {}, project = {}, user = {}) => [{ scope: 'managed', windows: managed }, { scope: 'local', windows: local }, { scope: 'project', windows: project }, { scope: 'user', windows: user }];
  const pick = (d) => [d.value, d.source, d.override];
  assert.deepEqual(pick(win.decide({ layers: layers(), model: MODEL })), [null, 'default', null], 'nothing set: auto');
  assert.deepEqual(pick(win.decide({ layers: layers({}, {}, {}, { model: 500000, all: 300000 }), model: MODEL })), [500000, 'user', null]);
  assert.deepEqual(pick(win.decide({ layers: layers({}, {}, {}, { all: 300000 }), model: MODEL })), [300000, 'user', null]);
  assert.deepEqual(pick(win.decide({ layers: layers({}, {}, { all: 200000 }, { model: 500000 }), model: MODEL })), [200000, 'project', 'project'], 'a project top-level key beats a user model entry');
  assert.deepEqual(pick(win.decide({ layers: layers({}, { model: 'auto' }, { all: 200000 }, { model: 500000 }), model: MODEL })), [null, 'local', 'local'], 'local auto');
  assert.deepEqual(pick(win.decide({ layers: layers({ model: 300000 }, { all: 200000 }), model: MODEL })), [300000, 'managed', 'managed']);
  const env = win.decide({ layers: layers({ model: 300000 }, {}, {}, { model: 500000 }), model: MODEL, env: '250k' });
  assert.deepEqual([...pick(env), env.saved], [250000, 'env', 'env', 500000], 'the variable beats managed settings; the saved size is still known');
  assert.deepEqual(pick(win.decide({ layers: layers({}, {}, {}, { model: 500000 }), model: MODEL, env: 'nonsense' })), [500000, 'user', null], 'a variable the CLI ignores');
  assert.equal(win.decide({ layers: layers(), model: null }).writable, false, 'no model, nothing to save under');
});

test('payloadOf and limitFor: sizes as the command writes them; the ring reads against a known window, auto keeps the context', () => {
  const decided = win.decide({ layers: [{ scope: 'user', windows: { model: 500000, all: 'auto' } }], model: MODEL });
  assert.deepEqual(win.payloadOf(decided), { value: 500000, source: 'user', model: MODEL, saved: '500k', all: 'auto', override: null, writable: true });
  assert.equal(win.payloadOf(undefined), null);
  const tokens = { used: 120000, limit: 200000 };
  assert.deepEqual(win.limitFor(tokens, { value: 400000 }, MODEL), { used: 120000, limit: 400000 }, 'a catalogue model has a 1M context');
  assert.deepEqual(win.limitFor(tokens, { value: 400000 }, 'some-gateway-alias'), tokens, 'an unknown model: never above the context it reports');
  assert.deepEqual(win.limitFor(tokens, { value: 150000 }, 'some-gateway-alias'), { used: 120000, limit: 150000 });
  assert.equal(win.limitFor(tokens, { value: null }, MODEL), tokens, 'auto');
  assert.equal(win.limitFor(null, { value: 400000 }, MODEL), null);
  assert.equal(win.limitFor(tokens, { value: 400000 }, MODEL, false), tokens, 'auto-compact off: nothing compacts, the limit stays the context');
  assert.deepEqual(win.limitFor(tokens, { value: 400000 }, MODEL, true), { used: 120000, limit: 400000 });
  assert.deepEqual([win.contextOf(tokens, MODEL), win.contextOf(tokens, 'some-gateway-alias'), win.contextOf(null, MODEL)], [1000000, tokens.limit, undefined]);
});

test('inEffect: managed file and drop-ins in name order, project files only in a trusted folder, the user file, and the variable', async () => {
  const root = tempDir('compact-window-');
  const configDir = path.join(root, 'config');
  const managedDir = path.join(root, 'managed');
  const cwd = path.join(root, 'work');
  fs.mkdirSync(path.join(managedDir, 'managed-settings.d'), { recursive: true });
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(settingsOf(configDir), JSON.stringify({ modelSettings: { [MODEL]: { autoCompactWindow: 500000 } } }));
  const base = { configDir, cwd, rawModel: 'claude-opus-5-6[1m]', managedDir };
  assert.deepEqual([(await win.inEffect(base)).value, (await win.inEffect(base)).source], [500000, 'user']);
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.json'), JSON.stringify({ autoCompactWindow: 200000 }));
  assert.equal((await win.inEffect(base)).source, 'user', 'an untrusted folder is not read');
  assert.deepEqual([(await win.inEffect({ ...base, trusted: true })).value, (await win.inEffect({ ...base, trusted: true })).override], [200000, 'project']);
  fs.writeFileSync(path.join(managedDir, 'managed-settings.json'), JSON.stringify({ autoCompactWindow: 300000 }));
  fs.writeFileSync(path.join(managedDir, 'managed-settings.d', '20-b.json'), JSON.stringify({ modelSettings: { [MODEL]: { autoCompactWindow: 700000 } } }));
  fs.writeFileSync(path.join(managedDir, 'managed-settings.d', '10-a.json'), JSON.stringify({ modelSettings: { [MODEL]: { autoCompactWindow: 600000 } } }));
  fs.writeFileSync(path.join(managedDir, 'managed-settings.d', '.hidden.json'), JSON.stringify({ modelSettings: { [MODEL]: { autoCompactWindow: 900000 } } }));
  fs.writeFileSync(path.join(managedDir, 'managed-settings.d', 'notes.txt'), 'autoCompactWindow 800000');
  const managed = await win.inEffect({ ...base, trusted: true });
  assert.deepEqual([managed.value, managed.source, managed.override, managed.saved], [700000, 'managed', 'managed', 500000], 'the last drop-in by name wins; hidden and non-JSON files are skipped');
  assert.equal((await win.inEffect({ ...base, env: '1M' })).source, 'env');
  fs.writeFileSync(settingsOf(configDir), '{ not json');
  const broken = await win.inEffect({ ...base, managedDir: null });
  assert.deepEqual([broken.value, broken.source, broken.saved], [null, 'default', null], 'an unreadable user file counts as unset, never throws');
});

test('save: a fresh config folder gets the file at 0600; the value lands under the model; an equal value writes nothing', { skip: process.platform === 'win32' ? 'POSIX modes' : false }, async () => {
  const configDir = path.join(tempDir('compact-save-'), 'fresh');
  assert.deepEqual(await win.save({ configDir, model: MODEL, value: 400000 }), { ok: true, changed: true });
  assert.deepEqual(read(configDir), { modelSettings: { [MODEL]: { autoCompactWindow: 400000 } } });
  assert.equal(fs.statSync(settingsOf(configDir)).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(`${settingsOf(configDir)}.familiar-bak`), false, 'nothing to back up');
  const before = fs.readFileSync(settingsOf(configDir), 'utf8');
  assert.deepEqual(await win.save({ configDir, model: MODEL, value: 400000 }), { ok: true, changed: false });
  assert.equal(fs.readFileSync(settingsOf(configDir), 'utf8'), before);
  assert.deepEqual(await win.save({ configDir, model: MODEL, value: 'auto' }), { ok: true, changed: true });
  assert.equal(read(configDir).modelSettings[MODEL].autoCompactWindow, 'auto');
});

test('save: every other key, its order, the other models and fields, a top-level window, the indent and the line ends stay; the first copy is kept once', async () => {
  const configDir = tempDir('compact-keep-');
  const original = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] }, autoCompactWindow: 300000,
    modelSettings: { [MODEL]: { effortLevel: 'high' }, 'claude-sonnet-5-6': { autoCompactWindow: 800000 } }, env: { A: 'B' }, 'ünïcode ключ': '値' };
  const text = JSON.stringify(original, null, '\t').replace(/\n/g, '\r\n');
  fs.writeFileSync(settingsOf(configDir), text);
  assert.equal((await win.save({ configDir, model: MODEL, value: 500000 })).ok, true);
  const out = fs.readFileSync(settingsOf(configDir), 'utf8');
  const after = JSON.parse(out);
  assert.deepEqual(Object.keys(after), Object.keys(original), 'the key order');
  assert.deepEqual(after, { ...original, modelSettings: { [MODEL]: { effortLevel: 'high', autoCompactWindow: 500000 }, 'claude-sonnet-5-6': { autoCompactWindow: 800000 } } });
  assert.match(out, /\r\n\t"model"/, 'the tab indent and CRLF line ends');
  assert.equal(fs.readFileSync(`${settingsOf(configDir)}.familiar-bak`, 'utf8'), text, 'the first copy');
  await win.save({ configDir, model: MODEL, value: 600000 });
  assert.equal(fs.readFileSync(`${settingsOf(configDir)}.familiar-bak`, 'utf8'), text, 'an existing copy is never replaced');
});

test('save refuses: a file that is not JSON, not an object, a modelSettings or model entry that is not an object; a bad value or model name; nothing is written', async () => {
  const configDir = tempDir('compact-refuse-');
  for (const text of ['{ // comment\n "model": "opus" }', '[1, 2]', '"text"', '{"modelSettings": [1]}', `{"modelSettings": {"${MODEL}": 5}}`, '{"a": 1,}']) {
    fs.writeFileSync(settingsOf(configDir), text);
    assert.deepEqual(await win.save({ configDir, model: MODEL, value: 500000 }), { ok: false, reason: 'parse' }, text);
    assert.equal(fs.readFileSync(settingsOf(configDir), 'utf8'), text, `left as it is: ${text}`);
  }
  fs.writeFileSync(settingsOf(configDir), '{}');
  for (const value of [99999, 0, -1, 1.5e5 + 0.5, '500k', 'AUTO', null, undefined, 2e9]) assert.deepEqual(await win.save({ configDir, model: MODEL, value }), { ok: false, reason: 'value' }, String(value));
  for (const model of ['__proto__', 'Opus 5.6', '', null, 'claude-opus-5-6[1m]']) assert.deepEqual(await win.save({ configDir, model, value: 500000 }), { ok: false, reason: 'model' }, String(model));
  assert.equal(fs.readFileSync(settingsOf(configDir), 'utf8'), '{}');
  assert.equal(fs.existsSync(`${settingsOf(configDir)}.familiar-bak`), false);
});

test('save: a link to a file outside the config folder is refused and its target untouched; a link inside it is followed', { skip: process.platform === 'win32' ? 'symbolic links need privileges' : false }, async () => {
  const root = tempDir('compact-link-');
  const configDir = path.join(root, 'config');
  fs.mkdirSync(configDir);
  const outside = path.join(root, 'elsewhere.json');
  fs.writeFileSync(outside, '{"model":"opus"}');
  fs.symlinkSync(outside, settingsOf(configDir));
  assert.deepEqual(await win.save({ configDir, model: MODEL, value: 500000 }), { ok: false, reason: 'link' });
  assert.equal(fs.readFileSync(outside, 'utf8'), '{"model":"opus"}');
  fs.unlinkSync(settingsOf(configDir));
  const inside = path.join(configDir, 'real', 'settings.json');
  fs.mkdirSync(path.dirname(inside));
  fs.writeFileSync(inside, '{"model":"opus"}');
  fs.symlinkSync(inside, settingsOf(configDir));
  assert.deepEqual(await win.save({ configDir, model: MODEL, value: 500000 }), { ok: true, changed: true });
  assert.equal(fs.lstatSync(settingsOf(configDir)).isSymbolicLink(), true, 'the link stays a link');
  assert.deepEqual(JSON.parse(fs.readFileSync(inside, 'utf8')), { model: 'opus', modelSettings: { [MODEL]: { autoCompactWindow: 500000 } } });
});

test('save: a backup name that already exists as a link is never followed or replaced', { skip: process.platform === 'win32' ? 'symbolic links need privileges' : false }, async () => {
  const root = tempDir('compact-baklink-');
  const configDir = path.join(root, 'config');
  fs.mkdirSync(configDir);
  const victim = path.join(root, 'victim.txt');
  fs.writeFileSync(victim, 'keep');
  fs.writeFileSync(settingsOf(configDir), '{"model":"opus"}');
  fs.symlinkSync(victim, `${settingsOf(configDir)}.familiar-bak`);
  assert.equal((await win.save({ configDir, model: MODEL, value: 500000 })).ok, true);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'keep');
});
