'use strict';
// The stability policy (docs/stability.md): the ids and setting value sets of 1.x only grow. The committed snapshot
// `test/fixtures/public-interface.json` is the baseline; a removed or renamed id or a lost setting value fails, a new id passes
// and is printed so it can be added (`node test/vscode/public-interface.js --write`). The page and the snapshot list the same ids.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { MANIFEST, REPO } = require('./fake-vscode');
const { activateExtension } = require('./harness');
const pi = require('./public-interface');

const snapshot = pi.readSnapshot();
const clone = (value) => JSON.parse(JSON.stringify(value));
const noEmpty = { commands: [], views: [], viewContainers: [], colors: [], contextKeys: [], settings: {} };

test('no id or setting value of the snapshot is removed, renamed or narrowed in the manifest', (t) => {
  const { removed, added } = pi.compare(snapshot, pi.describe(MANIFEST));
  if (added.length) t.diagnostic(`new ids, add them to test/fixtures/public-interface.json (node test/vscode/public-interface.js --write) and to docs/stability.md:\n  ${added.join('\n  ')}`);
  assert.deepEqual(removed, [], 'a public id of 1.x was removed, renamed or narrowed; deprecate it instead (docs/stability.md)');
});

test('the snapshot is sorted, without duplicates, and every id is Familiar\'s own', () => {
  for (const list of ['commands', 'views', 'viewContainers', 'colors', 'contextKeys']) {
    assert.deepEqual(snapshot[list], [...new Set(snapshot[list])].sort(), `${list} sorted and unique`);
  }
  assert.deepEqual(Object.keys(snapshot.settings), Object.keys(snapshot.settings).sort());
  const all = [...snapshot.commands, ...Object.keys(snapshot.settings), ...snapshot.views, ...snapshot.viewContainers, ...snapshot.colors, ...snapshot.contextKeys];
  for (const id of all) assert.match(id, /^familiar(\.|$)/, id);
});

// ---------- the detector itself: it must catch each kind of break and pass each kind of addition ----------

// What a changed copy of the manifest adds to the differences the real manifest already has (ids that are new and not yet in the snapshot).
const withManifest = (change) => {
  const manifest = clone(MANIFEST);
  change(manifest.contributes);
  const base = pi.compare(snapshot, pi.describe(MANIFEST));
  const now = pi.compare(snapshot, pi.describe(manifest));
  return { removed: now.removed.filter((x) => !base.removed.includes(x)), added: now.added.filter((x) => !base.added.includes(x)) };
};

test('detector: the current manifest is clean', () => {
  assert.deepEqual(pi.compare(snapshot, pi.describe(MANIFEST)).removed, []);
});

test('detector: a removed command is reported', () => {
  const { removed } = withManifest((c) => { c.commands = c.commands.filter((x) => x.command !== 'familiar.stop'); });
  assert.deepEqual(removed, ['command familiar.stop']);
});

test('detector: a renamed command is a removal and an addition', () => {
  const { removed, added } = withManifest((c) => { c.commands.find((x) => x.command === 'familiar.kill').command = 'familiar.terminate'; });
  assert.deepEqual([removed, added], [['command familiar.kill'], ['command familiar.terminate']]);
});

test('detector: a removed or renamed view, view container, colour and setting are reported', () => {
  const { removed } = withManifest((c) => {
    c.views.familiar = c.views.familiar.filter((v) => v.id !== 'familiar.archived');
    c.viewsContainers.activitybar[0].id = 'familiar2';
    c.colors = c.colors.filter((x) => x.id !== 'familiar.failed');
    delete c.configuration.properties['familiar.notify'];
  });
  assert.deepEqual(removed.sort(), ['setting familiar.notify', 'color familiar.failed', 'view familiar.archived', 'viewContainer familiar'].sort());
});

test('detector: a context key that no when clause reads any more is reported', () => {
  const { removed } = withManifest((c) => {
    for (const e of Object.values(c.menus).flat()) if (e.when) e.when = e.when.replace(/familiar\.grouping\.custom/g, 'true');
    for (const v of Object.values(c.views).flat()) if (v.when) v.when = v.when.replace(/familiar\.grouping\.custom/g, 'true');
  });
  assert.deepEqual(removed, ['contextKey familiar.grouping.custom']);
});

test('detector: a lost enum value, a changed type and a narrowed range are reported', () => {
  const { removed } = withManifest((c) => {
    const p = c.configuration.properties;
    p['familiar.sortBy'].enum = p['familiar.sortBy'].enum.filter((v) => v !== 'timeAsc');
    p['familiar.keepOnClose'].type = 'string';
    p['familiar.pollSeconds'].minimum = 3;
    p['familiar.searchIndexMaxMB'].maximum = 512;
    p['familiar.claudePath'].enum = ['a'];
    p['familiar.archiveAfterDays'].maximum = 365;
  });
  assert.deepEqual(removed.sort(), [
    'setting familiar.sortBy: value "timeAsc" removed',
    'setting familiar.keepOnClose: type boolean -> string',
    'setting familiar.pollSeconds: minimum 2 -> 3',
    'setting familiar.searchIndexMaxMB: maximum 1024 -> 512',
    'setting familiar.claudePath: now accepts only ["a"]',
    'setting familiar.archiveAfterDays: a maximum of 365 was added',
  ].sort());
});

test('detector: a changed scope is reported in both directions, and an explicit default scope is no change', () => {
  const { removed } = withManifest((c) => {
    const p = c.configuration.properties;
    p['familiar.notify'].scope = 'application';
    p['familiar.pollSeconds'].scope = 'machine-overridable';
    p['familiar.claudePath'].scope = 'window';
    delete p['familiar.move.addPreviousFolder'].scope;
    p['familiar.keepOnClose'].scope = 'window';
  });
  assert.deepEqual(removed.sort(), [
    'setting familiar.notify: scope window -> application',
    'setting familiar.pollSeconds: scope window -> machine-overridable',
    'setting familiar.claudePath: scope machine -> window',
    'setting familiar.move.addPreviousFolder: scope application -> window',
  ].sort());
});

test('the snapshot pins the scope of the settings that are not window-scoped, and only those', () => {
  const scoped = Object.entries(snapshot.settings).filter(([, shape]) => shape.scope).map(([key, shape]) => [key, shape.scope]);
  assert.deepEqual(scoped, [['familiar.autoCompact', 'machine'], ['familiar.cards.keyAnswers', 'machine'], ['familiar.cards.terminalSessions', 'machine'], ['familiar.cards.watchAll', 'machine'], ['familiar.chatWidth', 'application'], ['familiar.claudePath', 'machine'], ['familiar.digest.answerMode', 'machine'], ['familiar.digest.enabled', 'machine'], ['familiar.move.addPreviousFolder', 'application'], ['familiar.reportIssue.enabled', 'machine'], ['familiar.streaming.enabled', 'machine']]);
  for (const [key, shape] of Object.entries(snapshot.settings)) assert.notEqual(shape.scope, 'window', `${key}: the default scope is not stored`);
});

test('detector: a type given as an array is compared by content, not by reference', () => {
  const now = (type) => ({ ...clone(noEmpty), settings: { 'familiar.t': { type } } });
  assert.deepEqual(pi.compare(now(['string', 'null']), now(['string', 'null'])), { removed: [], added: [] });
  assert.deepEqual(pi.compare(now(['string', 'null']), now(['string'])).removed, ['setting familiar.t: type ["string","null"] -> ["string"]']);
  assert.deepEqual(pi.compare(now('string'), now(['string', 'null'])).removed, ['setting familiar.t: type string -> ["string","null"]']);
});

test('detector: new ids, a new enum value, a lower minimum and a dropped limit pass and are reported as additions', () => {
  const { removed, added } = withManifest((c) => {
    const p = c.configuration.properties;
    c.commands.push({ command: 'familiar.newThing', title: 'New' });
    c.colors.push({ id: 'familiar.newColor' });
    p['familiar.newSetting'] = { type: 'boolean' };
    p['familiar.sortBy'].enum.push('sizeDesc');
    p['familiar.pollSeconds'].minimum = 1;
    delete p['familiar.searchIndexMaxMB'].maximum;
    c.views.familiar.push({ id: 'familiar.extra', name: 'Extra', when: 'familiar.newKey && view == familiar.projects' });
  });
  assert.deepEqual(removed, []);
  assert.deepEqual(added.sort(), ['color familiar.newColor', 'command familiar.newThing', 'contextKey familiar.newKey', 'setting familiar.newSetting', 'setting familiar.sortBy value "sizeDesc"', 'view familiar.extra'].sort());
});

test('detector: text changes (title, description, default, order) are not interface changes', () => {
  const { removed, added } = withManifest((c) => {
    c.commands.forEach((x) => { x.title = `${x.title} (renamed)`; });
    c.commands.reverse();
    const p = c.configuration.properties['familiar.notify'];
    p.default = !p.default;
    p.description = 'changed';
  });
  assert.deepEqual([removed, added], [[], []]);
});

test('--write keeps the scope the snapshot has and takes the scope of a new setting', () => {
  const base = { ...clone(noEmpty), settings: { 'familiar.a': { type: 'string', scope: 'machine' }, 'familiar.b': { type: 'string' } } };
  const now = { ...clone(noEmpty), settings: { 'familiar.a': { type: 'string', scope: 'window' }, 'familiar.b': { type: 'string', scope: 'application' }, 'familiar.c': { type: 'string', scope: 'application' } } };
  assert.deepEqual(pi.merge(base, now).settings, { 'familiar.a': { type: 'string', scope: 'machine' }, 'familiar.b': { type: 'string' }, 'familiar.c': { type: 'string', scope: 'application' } });
});

test('--write merges: it adds and widens, and never drops an id, a value or a limit', () => {
  const now = { ...clone(noEmpty), commands: ['familiar.b'], settings: { 'familiar.s': { type: 'number', minimum: 1, maximum: 5 }, 'familiar.e': { type: 'string', enum: ['x', 'z'] } } };
  const base = { ...clone(noEmpty), commands: ['familiar.a', 'familiar.b'], settings: { 'familiar.s': { type: 'number', minimum: 2, maximum: 3 }, 'familiar.e': { type: 'string', enum: ['x', 'y'] }, 'familiar.gone': { type: 'boolean' } } };
  assert.deepEqual(pi.merge(base, now), {
    ...noEmpty,
    commands: ['familiar.a', 'familiar.b'],
    settings: { 'familiar.e': { type: 'string', enum: ['x', 'y', 'z'] }, 'familiar.gone': { type: 'boolean' }, 'familiar.s': { type: 'number', minimum: 1, maximum: 5 } },
  });
  const current = pi.describe(MANIFEST);
  const merged = pi.merge(snapshot, current);
  assert.deepEqual(pi.compare(merged, current), { removed: [], added: [] }, 'the merge covers the manifest');
  assert.deepEqual(pi.compare(snapshot, merged).removed, [], 'and loses nothing of the snapshot');
});

// ---------- the extension and the page agree with the snapshot ----------

test('every context key of the snapshot is set by the extension at activation', async () => {
  const run = activateExtension();
  try {
    const set = new Set(run.fake.state.executed.filter((e) => e[0] === 'setContext').map((e) => e[1]));
    for (const key of snapshot.contextKeys) assert.ok(set.has(key), `${key} is set`);
    const extra = [...set].filter((key) => !snapshot.contextKeys.includes(key));
    assert.deepEqual(extra, [], 'a context key the extension sets that the snapshot and docs/stability.md do not list');
  } finally {
    run.cleanup();
  }
});

/** The part of docs/stability.md between its markers, split at `### ` headings: `{ heading: text }`. */
function pageSections() {
  const page = fs.readFileSync(path.join(REPO, 'docs', 'stability.md'), 'utf8');
  const body = /<!-- public-interface:start -->([\s\S]*?)<!-- public-interface:end -->/.exec(page);
  assert.ok(body, 'the page has its public-interface markers');
  return Object.fromEntries(body[1].split(/^### /m).slice(1).map((s) => [s.split('\n', 1)[0].trim(), s]));
}
const ticks = (text) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
const sortedUnique = (list) => [...new Set(list)].sort();

test('docs/stability.md lists exactly the ids of the snapshot, once per kind', () => {
  const sections = pageSections();
  assert.deepEqual(Object.keys(sections), ['Commands', 'Settings', 'Views and containers', 'Colours', 'Context keys']);
  const own = (text) => ticks(text).filter((x) => /^familiar(\.|$)/.test(x));
  assert.deepEqual(sortedUnique(own(sections.Commands)), snapshot.commands, 'commands');
  assert.equal(own(sections.Commands).length, snapshot.commands.length, 'each command once');
  assert.deepEqual(sortedUnique(own(sections['Views and containers'])), sortedUnique([...snapshot.views, ...snapshot.viewContainers]), 'views and containers');
  assert.deepEqual(sortedUnique(own(sections.Colours)), snapshot.colors, 'colours');
  assert.deepEqual(sortedUnique(own(sections['Context keys'])), snapshot.contextKeys, 'context keys');
  const keys = sections.Settings.split('\n').filter((l) => /^\| `familiar\./.test(l)).map((l) => ticks(l.split('|')[1])[0]);
  assert.deepEqual([...keys].sort(), Object.keys(snapshot.settings), 'settings, each once');
});

test('docs/stability.md names the settings that are not window-scoped, with their scope', () => {
  const text = pageSections().Settings.split('\n').filter((l) => !l.startsWith('|')).join(' ');
  for (const [key, shape] of Object.entries(snapshot.settings).filter(([, s]) => s.scope)) {
    assert.ok(text.includes(`\`${key}\` is \`${shape.scope}\``), `${key} is ${shape.scope}`);
  }
});

test('docs/stability.md gives each setting its type and its value set', () => {
  const rows = pageSections().Settings.split('\n').filter((l) => /^\| `familiar\./.test(l)).map((l) => l.split('|').map((c) => c.trim()));
  for (const [, key, type, values] of rows) {
    const shape = snapshot.settings[ticks(key)[0]];
    assert.equal(type, shape.type, `${key} type`);
    assert.deepEqual(ticks(values), shape.enum || [], `${key} values`);
    if (shape.minimum !== undefined) assert.match(values, new RegExp(`from ${shape.minimum}\\b`), `${key} minimum`);
    if (shape.maximum !== undefined) assert.match(values, new RegExp(`to ${shape.maximum}\\b`), `${key} maximum`);
  }
});
