'use strict';
// familiar.openPanel in the real extension: the manifest entry, the menu, and the command against the fake editor.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { MANIFEST } = require('./fake-vscode');
const { activateExtension, waitFor } = require('./harness');
// The panel type: the manifest's activation event, the serializer and the page all use this one id.
const VIEW_TYPE = 'familiar.panel';

const SID = '00000000-0000-4000-8000-000000000001';
const contributes = MANIFEST.contributes;
const entry = contributes.menus['view/item/context'].find((e) => e.command === 'familiar.openPanel');

/** True when the `when` clause of the menu entry shows for `viewItem` value `value` (the clause is regular expressions joined by ||). */
const shown = (value) => entry.when.split(' || ').some((part) => new RegExp(part.match(/viewItem =~ \/(.*)\/$/)[1]).test(value));

test('the command is contributed with its title, and its panel type is an activation event so a reload can restore the tab', () => {
  const command = contributes.commands.find((c) => c.command === 'familiar.openPanel');
  assert.deepEqual([command.title, command.category], ['Open in Familiar Panel', 'Familiar']);
  assert.ok(MANIFEST.activationEvents.includes(`onWebviewPanel:${VIEW_TYPE}`));
  assert.match(VIEW_TYPE, /^familiar\./);
  assert.doesNotMatch(VIEW_TYPE.toLowerCase(), /claude|anthropic/);
});

test('the context menu offers it on every session row and on no folder row; Open keeps its own entry', () => {
  for (const yes of ['active.panelHere', 'projects.panelOther', 'projects.saved', 'projects.saved.elsewhere.retry', 'projects.bg.running', 'background.bg.stopped.groupable', 'search.hit', 'search.saved', 'archived', 'archived.running']) assert.equal(shown(yes), true, yes);
  for (const no of ['projects.folder', 'projects.folder.aliased.running', 'projects.openGroup', 'folderGroup.background', 'folderGroup.archived.elsewhere', 'background.group', 'background.ungrouped']) assert.equal(shown(no), false, no);
  assert.equal(entry.group, '1_open@7');
  const open = contributes.menus['view/item/context'].find((e) => e.command === 'familiar.open');
  assert.equal(open.when, 'viewItem =~ /^(active|projects|background|search)\\./', 'the existing Open entry is unchanged (E8 changes it)');
});

test('the command opens the session in a panel tab and a second call reveals it; the extension registers the serializer', async () => {
  const run = activateExtension();
  try {
    assert.ok(run.fake.state.serializers.has(VIEW_TYPE));
    assert.ok(run.fake.state.contentProviders.has('familiar-diff'));
    const session = { sessionId: SID, name: 'Docs sweep', cwd: path.join(run.scratch, 'folder') };
    await run.fake.vscode.commands.executeCommand('familiar.openPanel', { session });
    assert.equal(run.fake.state.panels.length, 1);
    assert.equal(run.fake.state.panels[0].title, 'Docs sweep');
    await run.fake.vscode.commands.executeCommand('familiar.openPanel', { session });
    assert.equal(run.fake.state.panels.length, 1, 'one tab per session');
    assert.equal(run.fake.state.panels[0].revealed.length, 1);
  } finally {
    run.cleanup();
  }
});

test('deactivation leaves the tab open and arms nothing', async () => {
  const run = activateExtension();
  try {
    const session = { sessionId: SID, name: 'Docs sweep', cwd: path.join(run.scratch, 'folder') };
    await run.fake.vscode.commands.executeCommand('familiar.openPanel', { session });
    const panel = run.fake.state.panels[0];
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length, 'init');
    run.dispose();
    assert.equal(panel.disposed, false);
    assert.equal(run.fake.state.serializers.has(VIEW_TYPE), false, 'the serializer is unregistered with the extension');
  } finally {
    run.cleanup();
  }
});
