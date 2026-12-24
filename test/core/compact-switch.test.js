'use strict';
// Whether the CLI compacts by itself (src/core/compact-switch.js): what decides it, when Familiar may offer the switch, the percentage override, and
// where compaction starts only when the documentation gives it. Pure functions plus one read of a temporary tree under .cache/ (never the real ~/.claude).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sw = require('../../src/core/compact-switch');
const win = require('../../src/core/compact-window');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const layers = ({ managed = [], local, project, user } = {}) => [
  ...managed.map((json) => ({ scope: 'managed', json })),
  ...(local === undefined ? [] : [{ scope: 'local', json: local }]),
  ...(project === undefined ? [] : [{ scope: 'project', json: project }]),
  ...(user === undefined ? [] : [{ scope: 'user', json: user }]),
];
const pick = (d) => [d.on, d.source, d.name, d.canToggle];

test('decide: on by default and switchable; the user file decides and is switchable both ways; a higher file decides and is only named', () => {
  assert.deepEqual(pick(sw.decide({})), [true, 'default', null, true], 'no file: on, Turn Off offered');
  assert.deepEqual(pick(sw.decide({ layers: layers({ user: {} }) })), [true, 'default', null, true]);
  assert.deepEqual(pick(sw.decide({ layers: layers({ user: { autoCompactEnabled: false } }) })), [false, 'user', null, true], 'the owner\'s case: Turn On');
  assert.deepEqual(pick(sw.decide({ layers: layers({ user: { autoCompactEnabled: true } }) })), [true, 'user', null, true]);
  assert.deepEqual(pick(sw.decide({ layers: layers({ project: { autoCompactEnabled: true }, user: { autoCompactEnabled: false } }) })), [true, 'project', null, false],
    'a project true over a user false: on, and a user write would change nothing');
  assert.deepEqual(pick(sw.decide({ layers: layers({ local: { autoCompactEnabled: false }, user: { autoCompactEnabled: true } }) })), [false, 'local', null, false]);
  assert.deepEqual(pick(sw.decide({ layers: layers({ project: { autoCompactEnabled: false } }) })), [false, 'project', null, false]);
  assert.deepEqual(pick(sw.decide({ layers: layers({ managed: [{ autoCompactEnabled: false }], user: { autoCompactEnabled: true } }) })), [false, 'managed', null, false]);
  assert.deepEqual(pick(sw.decide({ layers: layers({ managed: [{ autoCompactEnabled: true }], user: { autoCompactEnabled: false } }) })), [true, 'managed', null, false]);
});

test('decide: only a boolean counts; a user file that could not be read is never offered for writing', () => {
  for (const value of ['false', 0, null, 'no', {}]) {
    assert.deepEqual(pick(sw.decide({ layers: layers({ user: { autoCompactEnabled: value } }) })), [true, 'default', null, true], JSON.stringify(value));
  }
  assert.deepEqual(pick(sw.decide({ layers: layers({ user: undefined }) })), [true, 'default', null, true], 'no user layer at all (no file)');
  assert.deepEqual(pick(sw.decide({ layers: [{ scope: 'user', json: undefined }] })), [true, 'default', null, false], 'a file that exists but is not plain JSON: not offered');
});

test('decide: a variable that turns compaction off wins over every file and is named; DISABLE_COMPACT before DISABLE_AUTO_COMPACT; values that do not turn it off', () => {
  const userOff = layers({ user: { autoCompactEnabled: false } });
  assert.deepEqual(pick(sw.decide({ layers: userOff, env: { DISABLE_AUTO_COMPACT: '1' } })), [false, 'env', 'DISABLE_AUTO_COMPACT', false], 'no Turn On: the file cannot win');
  assert.deepEqual(pick(sw.decide({ layers: layers({ user: { autoCompactEnabled: true } }), env: { DISABLE_AUTO_COMPACT: 'true' } })), [false, 'env', 'DISABLE_AUTO_COMPACT', false]);
  assert.deepEqual(pick(sw.decide({ env: { DISABLE_AUTO_COMPACT: '1', DISABLE_COMPACT: 'yes' } })), [false, 'env', 'DISABLE_COMPACT', false]);
  for (const value of ['0', 'false', '', ' ', 'off', undefined]) {
    assert.deepEqual(pick(sw.decide({ layers: userOff, env: { DISABLE_AUTO_COMPACT: value, DISABLE_COMPACT: value } })), [false, 'user', null, true], String(value));
  }
});

test('decide: an env block of a file turns it off too; a managed one is named as managed settings; the highest block that sets the variable decides', () => {
  assert.deepEqual(pick(sw.decide({ layers: layers({ user: { env: { DISABLE_AUTO_COMPACT: '1' } } }) })), [false, 'env', 'DISABLE_AUTO_COMPACT', false]);
  assert.deepEqual(pick(sw.decide({ layers: layers({ project: { env: { DISABLE_COMPACT: '1' } }, user: {} }) })), [false, 'env', 'DISABLE_COMPACT', false]);
  assert.deepEqual(pick(sw.decide({ layers: layers({ managed: [{ env: { DISABLE_AUTO_COMPACT: '1' } }] }) })), [false, 'managed', 'DISABLE_AUTO_COMPACT', false]);
  assert.deepEqual(pick(sw.decide({ layers: layers({ local: { env: { DISABLE_AUTO_COMPACT: '0' } }, user: { env: { DISABLE_AUTO_COMPACT: '1' } } }) })), [true, 'default', null, true]);
  assert.deepEqual(pick(sw.decide({ layers: layers({ user: { env: { DISABLE_AUTO_COMPACT: 1 } } }) })), [true, 'default', null, true], 'a number is not a variable value');
  assert.deepEqual(pick(sw.decide({ layers: layers({ user: { env: [] } }) })), [true, 'default', null, true]);
});

test('percentOf: a whole number from 1 to 100; boundaries and anything else refused', () => {
  assert.deepEqual(['1', '50', '100', ' 70 ', '007'].map(sw.percentOf), [1, 50, 100, 70, 7]);
  for (const raw of ['0', '101', '1000', '-5', '50.5', '50%', '', ' ', 'abc', '５０', '١٢', undefined, null, 50]) assert.equal(sw.percentOf(raw), undefined, String(raw));
});

test('overrideOf: unset, one usable value, the editor and a file that agree; a bad value or a disagreement is unknown', () => {
  assert.deepEqual(sw.overrideOf({}), { known: true, pct: null });
  assert.deepEqual(sw.overrideOf({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '80' } }), { known: true, pct: 80 });
  assert.deepEqual(sw.overrideOf({ layers: layers({ user: { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '60' } } }) }), { known: true, pct: 60 });
  assert.deepEqual(sw.overrideOf({ layers: layers({ user: { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '60' } } }), env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '60' } }), { known: true, pct: 60 });
  assert.deepEqual(sw.overrideOf({ layers: layers({ user: { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '60' } } }), env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '70' } }), { known: false });
  assert.deepEqual(sw.overrideOf({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '0' } }), { known: false });
  assert.deepEqual(sw.overrideOf({ env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '' } }), { known: false });
});

test('triggerAt: only the documented points; the override as a share of the window, never past the default; nothing when it cannot be told', () => {
  const none = { known: true, pct: null };
  const at = (window, context, override = none, on = true) => sw.triggerAt({ on, window, context, override });
  assert.equal(at(1000000, 1000000), 967000, 'model-config.md: /autocompact 1M compacts at about 967K');
  assert.equal(at(400000, 1000000), 367000, 'model-config.md: a 400K window compacts at about 367K');
  assert.equal(at(700000, 1000000), null, 'the owner\'s 700k: not documented, nothing said');
  assert.equal(at(400000, 200000), null, 'another context');
  assert.equal(at(null, 1000000), null, 'auto: the tuned size is not reported');
  assert.equal(at(1000000, 1000000, none, false), null, 'auto-compact off: it never compacts');
  assert.equal(at(400000, 1000000, { known: true, pct: 50 }), 200000);
  assert.equal(at(400000, 1000000, { known: true, pct: 1 }), 4000);
  assert.equal(at(400000, 1000000, { known: true, pct: 91 }), 364000, 'just below the default');
  assert.equal(at(400000, 1000000, { known: true, pct: 92 }), 367000, 'past the default: it stops there');
  assert.equal(at(400000, 1000000, { known: true, pct: 100 }), 367000);
  assert.equal(at(1000000, 1000000, { known: true, pct: 50 }), null, 'a window as large as the context: the override does not apply there');
  assert.equal(at(400000, 1000000, { known: false }), null);
  assert.equal(at(700000, 1000000, { known: true, pct: 50 }), null, 'no documented default to cap at');
});

test('payloadOf: 100 % is the window only while auto-compact is on and the window is smaller than the context; the window is capped at the context', () => {
  const on = sw.decide({});
  const off = sw.decide({ layers: layers({ user: { autoCompactEnabled: false } }) });
  const none = { known: true, pct: null };
  assert.deepEqual(sw.payloadOf({ state: on, window: { value: 700000 }, context: 1000000, override: none }), { on: true, source: 'default', name: null, canToggle: true, scale: 'window', at: null });
  assert.deepEqual(sw.payloadOf({ state: off, window: { value: 700000 }, context: 1000000, override: none }), { on: false, source: 'user', name: null, canToggle: true, scale: 'context', at: null });
  assert.equal(sw.payloadOf({ state: on, window: { value: null }, context: 1000000, override: none }).scale, 'context', 'auto');
  assert.deepEqual(sw.payloadOf({ state: on, window: { value: 2000000 }, context: 1000000, override: none }), { on: true, source: 'default', name: null, canToggle: true, scale: 'context', at: 967000 },
    'the CLI caps the window at the context');
  assert.deepEqual(sw.payloadOf({ state: on, window: { value: 400000 }, context: 1000000, override: none }).at, 367000);
  assert.equal(sw.payloadOf({ state: on, window: null, context: undefined, override: none }).scale, 'context', 'nothing known yet');
});

test('readSources and layersOf: one read serves the window and the switch; managed documents first with the later one first; then local, project, user', async () => {
  const root = tempDir('test-compact-switch-');
  const configDir = path.join(root, 'claude');
  const cwd = path.join(root, 'project');
  const managedDir = path.join(root, 'managed');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(managedDir, 'managed-settings.d'), { recursive: true });
  fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify({ autoCompactEnabled: false, autoCompactWindow: 700000 }));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.json'), JSON.stringify({ autoCompactEnabled: true }));
  fs.writeFileSync(path.join(managedDir, 'managed-settings.json'), JSON.stringify({ autoCompactEnabled: true }));
  fs.writeFileSync(path.join(managedDir, 'managed-settings.d', '10-off.json'), JSON.stringify({ autoCompactEnabled: false }));
  const before = fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8');

  const untrusted = await win.readSources({ configDir, cwd, trusted: false, managedDir: path.join(root, 'none') });
  assert.deepEqual(win.layersOf(untrusted).map((l) => l.scope), ['user'], 'an untrusted folder\'s files are not read');
  assert.deepEqual(pick(sw.decide({ layers: win.layersOf(untrusted) })), [false, 'user', null, true]);
  const window = await win.inEffect({ rawModel: 'claude-opus-5-6', sources: untrusted });
  assert.deepEqual([window.value, window.source], [700000, 'user'], 'the window comes from the same read');

  const trusted = await win.readSources({ configDir, cwd, trusted: true, managedDir: path.join(root, 'none') });
  assert.deepEqual(win.layersOf(trusted).map((l) => l.scope), ['project', 'user']);
  assert.deepEqual(pick(sw.decide({ layers: win.layersOf(trusted) })), [true, 'project', null, false]);

  const managed = await win.readSources({ configDir, cwd, trusted: true, managedDir });
  assert.deepEqual(win.layersOf(managed).map((l) => l.scope), ['managed', 'managed', 'project', 'user']);
  assert.deepEqual(pick(sw.decide({ layers: win.layersOf(managed) })), [false, 'managed', null, false], 'the drop-in, read last, wins');
  assert.equal(fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'), before, 'reading never writes');
});
