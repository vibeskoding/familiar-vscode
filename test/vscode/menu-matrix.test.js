'use strict';
// The menus of every tree item a view can show: which commands are inline buttons (in order) and that nothing that was in a
// context menu before the inline Stop, Kill and Delete buttons is gone. `menu-baseline.json` is the old menu (commit 0b6117a).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { MANIFEST } = require('./fake-vscode');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');
const { waitFor } = require('./harness');
const { menuFor, SWITCHES } = require('./when');
const baseline = require('./menu-baseline.json');

const BASE = { contributes: { menus: { 'view/item/context': baseline.entries } } };
const FLAGS = [{ isWorkspaceTrusted: true, ...SWITCHES }, { isWorkspaceTrusted: true, ...SWITCHES, 'familiar.grouping.custom': true }];
const STOP = 'familiar.stop';
const KILL = 'familiar.kill';
const DELETE = 'familiar.deletePermanently';
const UNARCHIVE = 'familiar.unarchive';
const RENAME = 'familiar.rename';
const OPEN = 'familiar.open';
const FORK = 'familiar.fork';
// The two directory commands of a session with a running process (owner, 2026-12-22).
const DIRS = ['familiar.addDirectory', 'familiar.manageDirectory'];
const ALL_STOP = 'familiar.group.stop';
const ALL_KILL = 'familiar.group.kill';
const ALL_DELETE = 'familiar.group.delete';

/** `base` with each combination of the optional suffixes (all of them, none of them, each one alone). */
const withFlags = (base, flags) => flags.reduce((out, f) => [...out, ...out.map((v) => `${v}${f}`)], [base]);

/** Every contextValue a session row can have in `section` (views.js contextOf), with its view. */
function rowValues() {
  const out = [];
  const add = (view, values) => values.forEach((v) => out.push({ view: `familiar.${view}`, value: v }));
  for (const [section, view] of [['projects', 'projects'], ['background', 'background'], ['search', 'search']]) {
    const groupable = section === 'background' ? '.groupable' : '';
    add(view, [...withFlags(`${section}.bg.running${groupable}`, ['.elsewhere', '.retry']), ...withFlags(`${section}.bg.stopped${groupable}`, ['.elsewhere', '.retry']),
      `${section}.panelHere`, `${section}.panelOther`]);
    if (section !== 'background') add(view, withFlags(`${section}.saved`, ['.elsewhere', '.retry']));
    // A Background row inside a user group (views.js): it also offers Remove from Group.
    if (groupable) for (const state of ['running', 'stopped']) add(view, withFlags(`${section}.bg.${state}${groupable}.grouped`, ['.elsewhere', '.retry']));
  }
  add('projects', ['active.panelHere', 'active.panelOther']);
  add('search', ['search.hit']);
  add('archived', ['archived', 'archived.running']);
  return out;
}

/** Every contextValue of a parent node: folder groups (Background, Archived), Projects folders, custom groups, the Chat Panel group. */
function nodeValues() {
  const out = [];
  const add = (view, values) => values.forEach((v) => out.push({ view: `familiar.${view}`, value: v }));
  for (const section of ['background', 'archived']) {
    const kinds = [`folderGroup.${section}`, `folderGroup.${section}.elsewhere`];
    add(section, [...kinds.flatMap((k) => withFlags(k, ['.aliased', '.running'])), ...withFlags(`folderGroup.${section}.unknown`, ['.running'])]);
  }
  add('projects', [...withFlags('projects.folder', ['.aliased', '.running']), 'projects.openGroup']);
  add('background', [...withFlags('background.group', ['.running']), ...withFlags('background.ungrouped', ['.running'])]);
  return out;
}

const isParent = (v) => /^(folderGroup\.|projects\.folder|background\.(group|ungrouped))/.test(v);

/** The inline buttons a value must have, in order; written out by rule, not computed from the manifest. */
function expectedInline(view, value) {
  if (value === 'projects.openGroup' || value === 'search.hit' || /panel(Here|Other)$/.test(value)) return [];
  if (isParent(value)) return /\.running$/.test(value) ? [ALL_STOP, ALL_KILL, ALL_DELETE] : [ALL_DELETE];
  if (/^archived/.test(value)) return value === 'archived' ? [UNARCHIVE, DELETE] : [UNARCHIVE, STOP, KILL, DELETE];
  if (/\.bg\.running/.test(value)) return [STOP, KILL, DELETE];
  if (/\.bg\.stopped|\.saved/.test(value)) return [DELETE];
  throw new Error(`no rule for ${view} ${value}`);
}

/** The context-menu commands the change adds on top of the baseline for a value: only where a row or group could not use them before. */
function expectedAdded(value) {
  // Open Terminal is on every session row; a matched sentence, a folder and a group have none.
  const shell = isParent(value) || value === 'projects.openGroup' || value === 'search.hit' ? [] : ['familiar.openTerminal'];
  return [...shell, ...addedBeforeOpenTerminal(value)];
}

function addedBeforeOpenTerminal(value) {
  // Open covers an archived row too (Open in Familiar Panel is gone); Add and Manage Directory are on every row with a running process.
  const dirs = /\.bg\.running|^archived\.running$/.test(value) ? DIRS : [];
  if (value === 'archived') return [DELETE, OPEN, FORK];
  // A chat of another window is renamed too: its title is written to the transcript (vscode/renaming.js).
  if (/^(active|projects|background)\.panelOther$/.test(value)) return [RENAME, FORK];
  if (value === 'archived.running') return [DELETE, KILL, STOP, OPEN, FORK, ...dirs];
  if (/^folderGroup\.archived.*\.running$/.test(value)) return [ALL_KILL, ALL_STOP];
  if (/^background\.(group|ungrouped)/.test(value)) return /\.running$/.test(value) ? [ALL_DELETE, ALL_KILL, ALL_STOP] : [ALL_DELETE];
  // Every session row can be forked; a matched sentence, a folder and a group cannot (2.5.2).
  return isParent(value) || value === 'projects.openGroup' || value === 'search.hit' ? dirs : [FORK, ...dirs];
}

/** Commands taken out of an item's menu on purpose: Dismiss is offered only on a job that has ended (1.0.1, owner request). */
function expectedLost(value) {
  return /\.bg\.running/.test(value) ? ['familiar.remove'] : [];
}

/** The contextValue the same item had before this change (`.running` was added to archived rows and to custom groups). */
const oldValue = (value) => (value === 'archived.running' ? 'archived' : value.replace(/^(background\.(?:group|ungrouped))\.running$/, '$1'));

const DOMAIN = [...rowValues(), ...nodeValues()];

test('the domain covers every kind of tree item (guard against an empty table)', () => {
  assert.ok(DOMAIN.length >= 70, `${DOMAIN.length} values`);
  assert.equal(new Set(DOMAIN.map((d) => `${d.view} ${d.value}`)).size, DOMAIN.length, 'no duplicate');
});

test('inline buttons: exactly Stop, Kill, Delete on a running row; Delete on a stopped, saved or archived row; none on a chat-panel row or the Chat Panel group', () => {
  for (const { view, value } of DOMAIN) {
    for (const flags of FLAGS) assert.deepEqual(menuFor(value, { view, flags }).inline, expectedInline(view, value), `${view} ${value} ${JSON.stringify(flags)}`);
  }
});

test('inline buttons on parents: Delete All always, Stop All and Kill All only while a session below runs', () => {
  for (const { view, value } of DOMAIN.filter((d) => isParent(d.value))) {
    const { inline } = menuFor(value, { view });
    assert.equal(inline.includes(ALL_DELETE), true, `${value} has Delete All`);
    assert.equal(inline.includes(ALL_STOP), /\.running$/.test(value), `${value}: Stop All only when running`);
    assert.equal(inline.includes(ALL_KILL), /\.running$/.test(value), `${value}: Kill All only when running`);
    assert.equal(inline.some((c) => !c.startsWith('familiar.group.')), false, `${value}: only batch commands`);
  }
});

test('nothing that showed in a context menu before is gone except the documented removals, and the only additions are the documented ones', () => {
  for (const { view, value } of DOMAIN) {
    for (const flags of FLAGS) {
      const before = menuFor(oldValue(value), { view, flags, manifest: BASE }).context;
      const now = menuFor(value, { view, flags }).context;
      const lost = before.filter((c) => !now.includes(c));
      assert.deepEqual(lost.sort(), expectedLost(value), `${view} ${value}: lost ${lost}`);
      assert.deepEqual(now.filter((c) => !before.includes(c)).sort(), expectedAdded(value).sort(), `${view} ${value}: added`);
    }
  }
});

test('every command that an inline button runs is also in the context menu of the same item, so the keyboard path has it', () => {
  for (const { view, value } of DOMAIN) {
    const { inline, context } = menuFor(value, { view });
    for (const c of inline) assert.equal(context.includes(c) || c === UNARCHIVE, true, `${view} ${value}: ${c}`);
  }
});

test('a chat-panel row and the Chat Panel group offer no Stop, Kill, Delete or batch action in any menu', () => {
  const dangerous = [STOP, KILL, DELETE, 'familiar.remove', 'familiar.archive', ALL_STOP, ALL_KILL, ALL_DELETE];
  for (const { view, value } of DOMAIN.filter((d) => /panel(Here|Other)$/.test(d.value) || d.value === 'projects.openGroup')) {
    const { inline, context } = menuFor(value, { view });
    for (const c of [...inline, ...context]) assert.equal(dangerous.includes(c), false, `${view} ${value}: ${c}`);
  }
});

test('the six commands have their icons, none of them a spark, star or asterisk shape', () => {
  const icon = Object.fromEntries(MANIFEST.contributes.commands.map((c) => [c.command, c.icon]));
  assert.deepEqual([STOP, KILL, DELETE, ALL_STOP, ALL_KILL, ALL_DELETE].map((c) => icon[c]),
    ['$(debug-stop)', '$(circle-slash)', '$(trash)', '$(debug-stop)', '$(circle-slash)', '$(trash)']);
  for (const c of MANIFEST.contributes.commands.filter((x) => x.icon)) assert.doesNotMatch(c.icon, /spark|star|asterisk/i, c.command);
});

test('Rename Group and Delete Group stay on a custom group that runs, and never reach Ungrouped', () => {
  for (const value of ['background.group', 'background.group.running']) {
    const { context } = menuFor(value, { view: 'familiar.background' });
    assert.equal(context.includes('familiar.renameGroup') && context.includes('familiar.deleteGroup'), true, value);
  }
  for (const value of ['background.ungrouped', 'background.ungrouped.running']) {
    const { context } = menuFor(value, { view: 'familiar.background' });
    assert.equal(context.includes('familiar.renameGroup') || context.includes('familiar.deleteGroup'), false, value);
  }
});

/** Every contextValue the Projects, Background and Archived trees of a window show, in folder or custom grouping. */
async function seenIn(mode) {
  const groups = mode === 'custom' ? { 'familiar.groups': ['backend'], [`familiar.assign.${sid(2)}`]: 'backend' } : {};
  const t = window({
    settings: { 'familiar.background.groupBy': mode },
    globalState: { ...groups, [`familiar.archived.${sid(4)}`]: Date.now(), [`familiar.archived.${sid(5)}`]: Date.now() },
  });
  try {
    const other = t.dir('other-project');
    const sub = path.join(FOLDER, 'sub-a');
    for (const [cwd, n] of [[sub, 1], [other, 2], [other, 3], [other, 4], [other, 5]]) t.write(cwd, sid(n));
    t.rows.push(job(1, { cwd: sub, pid: DEAD_PID, state: 'working' }), job(2, { cwd: other, pid: DEAD_PID, state: 'working' }), job(3, { cwd: other }),
      job(4, { cwd: other, pid: DEAD_PID, state: 'working' }), job(5, { cwd: other }),
      { kind: 'interactive', sessionId: sid(8), cwd: FOLDER, name: 'Panel chat', pid: DEAD_PID, inPanel: true });
    const seen = new Set();
    const walk = async (items) => {
      for (const item of items) {
        if (item.contextValue) seen.add(item.contextValue);
        if (typeof item.children === 'function') await walk(await item.children());
      }
    };
    await t.command('familiar.refresh');
    await waitFor(async () => (await t.view('projects').options.treeDataProvider.getChildren()).some((n) => n.label === 'sub-a'), 'the Projects folder');
    await waitFor(async () => (await t.view('archived').options.treeDataProvider.getChildren()).length > 0 && (await t.view('background').options.treeDataProvider.getChildren()).length > 1, 'the rows');
    for (const view of ['projects', 'background', 'archived']) await walk(await t.view(view).options.treeDataProvider.getChildren());
    return seen;
  } finally {
    t.cleanup();
  }
}

test('every contextValue the real trees produce is one this table covers, and the new ones are produced', async () => {
  const known = new Set(DOMAIN.map((d) => d.value));
  const seen = new Set([...await seenIn('folder'), ...await seenIn('custom')]);
  for (const value of ['archived.running', 'folderGroup.archived.elsewhere.running', 'background.group.running', 'background.ungrouped.running', 'projects.folder.running']) {
    assert.equal(seen.has(value), true, `the real trees produce ${value}`);
  }
  assert.deepEqual([...seen].filter((v) => !known.has(v)), []);
});

test('Dismiss is offered on an ended job only, and not again while that job waits out its restore window', () => {
  for (const view of ['familiar.projects', 'familiar.background']) {
    const section = view.split('.')[1];
    const offered = (value) => menuFor(value, { view }).context.includes('familiar.remove');
    assert.equal(offered(`${section}.bg.stopped`), true, `${section}: an ended job`);
    assert.equal(offered(`${section}.bg.stopped.elsewhere.retry`), true, `${section}: an ended job with flags`);
    assert.equal(offered(`${section}.bg.running`), false, `${section}: a running job (Stop or Kill)`);
    assert.equal(offered(`${section}.bg.stopped.dismissing`), false, `${section}: already dismissed, restore window open`);
    assert.equal(offered(`${section}.bg.stopped.elsewhere.dismissing`), false, `${section}: already dismissed, with flags`);
    assert.equal(offered(`${section}.saved`), false, `${section}: a saved conversation has no job`);
  }
});
