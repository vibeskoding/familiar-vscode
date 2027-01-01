'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { MANIFEST, REPO } = require('./fake-vscode');
const { activateExtension } = require('./harness');

const contributes = MANIFEST.contributes;
const commandIds = contributes.commands.map((c) => c.command);
const settingKeys = Object.keys(contributes.configuration.properties);
const viewIds = Object.values(contributes.views).flat().map((v) => v.id);
const colorIds = contributes.colors.map((c) => c.id);
// familiar.claudePath is the one own id that names the CLI it configures; the brief and the notification text fix that name.
const NAMES_THE_CLI = ['familiar.claudePath'];
const TRUST_GATED = ['newSession', 'newSessionIn', 'attach', 'sendToBackground', 'rename', 'respawn', 'logs', 'openAgentView']
  .map((c) => `familiar.${c}`);

/** Every `when` clause of the manifest with where it sits. */
function whenClauses() {
  const out = [];
  for (const [menu, entries] of Object.entries(contributes.menus)) for (const e of entries) out.push({ where: menu, command: e.command, when: e.when });
  for (const w of contributes.viewsWelcome) out.push({ where: 'viewsWelcome', command: w.view, when: w.when });
  for (const v of Object.values(contributes.views).flat()) out.push({ where: 'views', command: v.id, when: v.when });
  return out.filter((c) => c.when !== undefined);
}

const sourceFiles = () => fs.readdirSync(path.join(REPO, 'src', 'vscode')).filter((f) => f.endsWith('.js'))
  .map((f) => fs.readFileSync(path.join(REPO, 'src', 'vscode', f), 'utf8'));

test('the manifest has 76 commands and 28 settings', () => {
  assert.equal(commandIds.length, 76);
  assert.equal(new Set(commandIds).size, 76, 'command ids are unique');
  assert.equal(settingKeys.length, 28);
});

test('a link of a Familiar page adds Copy Link, or Copy Path and Copy Relative Path, to the webview context menu and keeps its Cut, Copy and Paste', () => {
  const ours = "webviewId =~ /^familiar\\.(panel|planReview|preview)$/";
  assert.deepEqual(contributes.menus['webview/context'], [
    { command: 'familiar.copyLink', when: `${ours} && webviewSection == 'familiarLinkUrl'`, group: '9_familiar@1' },
    { command: 'familiar.copyLinkPath', when: `${ours} && webviewSection == 'familiarLinkFile'`, group: '9_familiar@1' },
    { command: 'familiar.copyLinkRelativePath', when: `${ours} && webviewSection == 'familiarLinkFile' && familiarCopyRelative`, group: '9_familiar@2' },
  ]);
  const titles = Object.fromEntries(contributes.commands.map((c) => [c.command, c.title]));
  assert.deepEqual([titles['familiar.copyLink'], titles['familiar.copyLinkPath'], titles['familiar.copyLinkRelativePath']], ['Copy Link', 'Copy Path', 'Copy Relative Path']);
  // They need the context of a right-clicked link, so the Command Palette never lists them.
  for (const id of ['familiar.copyLink', 'familiar.copyLinkPath', 'familiar.copyLinkRelativePath']) {
    assert.deepEqual(contributes.menus.commandPalette.filter((e) => e.command === id), [{ command: id, when: 'false' }]);
  }
  // The page never hides the webview's own items.
  for (const source of ['link-copy.js', 'transcript.js', 'plan-review.js', 'preview.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(REPO, 'src', 'webview', source), 'utf8'), /preventDefaultContextMenuItems/);
  }
});

test('the default keybindings: Find (Ctrl+F, Cmd+F on a Mac) for History, Ctrl+Shift+T (Cmd+Shift+T) for Open Claude TUI, and Esc for the tab whose page lost the focus; all only while a Familiar tab is active; no webview brings its own find', () => {
  assert.deepEqual(contributes.keybindings, [{
    command: 'familiar.panel.history', key: 'ctrl+f', mac: 'cmd+f',
    when: "activeWebviewPanelId == 'familiar.panel' && !sideBarFocus && !auxiliaryBarFocus && !panelFocus",
  }, {
    // Never inside a terminal, whose keys are its own, and with Open Claude TUI off the key keeps its VS Code job.
    command: 'familiar.panel.terminal', key: 'ctrl+shift+t', mac: 'cmd+shift+t',
    when: "activeWebviewPanelId == 'familiar.panel' && !sideBarFocus && !auxiliaryBarFocus && !panelFocus && !terminalFocus && config.familiar.attachInTerminal.enabled",
  }, {
    // Esc of every other place keeps its job: a quick pick, a notification, a text editor, a view, a field, the webview's find.
    command: 'familiar.panel.escape', key: 'escape',
    when: "familiar.panelActive && !sideBarFocus && !auxiliaryBarFocus && !panelFocus && !inputFocus && !editorTextFocus && !inQuickOpen && !notificationCenterVisible && !webviewFindWidgetVisible",
  }]);
  assert.equal(contributes.menus.commandPalette.find((e) => e.command === 'familiar.panel.escape').when, 'false', 'a key, not a palette command');
  // VS Code's own find widget would answer the same key on top of History.
  for (const source of sourceFiles()) assert.doesNotMatch(source, /enableFindWidget/);
});

test('the panel commands show in the palette only while a Familiar tab is active', () => {
  for (const id of ['familiar.panel.focusComposer', 'familiar.panel.history', 'familiar.panel.terminal']) {
    assert.equal(contributes.menus.commandPalette.find((e) => e.command === id).when, "activeWebviewPanelId == 'familiar.panel'");
  }
});

test('Open Claude TUI of This Session is a Familiar command with its own title', () => {
  assert.deepEqual(contributes.commands.find((c) => c.command === 'familiar.panel.terminal'), { command: 'familiar.panel.terminal', title: 'Open Claude TUI of This Session', category: 'Familiar' });
});

test('contributed commands equal the commands the extension registers', async () => {
  const run = activateExtension();
  try {
    const registered = [...run.fake.state.registered.keys()].sort();
    assert.deepEqual(registered, [...commandIds].sort());
  } finally {
    run.cleanup();
  }
});

test('every id, setting, view, colour and context key starts with familiar and avoids trademarks', async () => {
  const run = activateExtension();
  try {
    const contextKeys = run.fake.state.executed.filter((e) => e[0] === 'setContext').map((e) => e[1]);
    assert.ok(contextKeys.length > 0, 'the extension sets context keys');
    const own = [...commandIds, ...settingKeys, ...viewIds, ...colorIds, ...contextKeys,
      ...contributes.viewsContainers.activitybar.map((c) => c.id)];
    for (const id of own) {
      assert.match(id, /^familiar(\.|$)/, `${id} starts with familiar`);
      if (!NAMES_THE_CLI.includes(id)) assert.doesNotMatch(id.toLowerCase(), /claude|anthropic/, `${id} carries no third-party trademark`);
    }
  } finally {
    run.cleanup();
  }
});

test('every view named in a when clause exists', () => {
  const named = new Set();
  for (const { when } of whenClauses()) for (const m of when.matchAll(/\bview\s*==\s*([\w.]+)/g)) named.add(m[1]);
  for (const w of contributes.viewsWelcome) named.add(w.view);
  assert.ok(named.size > 0);
  for (const id of named) assert.ok(viewIds.includes(id), `${id} is a contributed view`);
});

test('when clauses are balanced and every menu command is contributed', () => {
  for (const { where, command, when } of whenClauses()) {
    assert.equal(when.split('(').length, when.split(')').length, `${where} ${command}: parentheses balance in "${when}"`);
    assert.doesNotMatch(when, /(&&|\|\|)\s*$|^\s*(&&|\|\|)/, `${where} ${command}: dangling operator in "${when}"`);
  }
  const submenuIds = contributes.submenus.map((m) => m.id);
  for (const entries of Object.values(contributes.menus)) {
    for (const e of entries) {
      if (e.submenu) assert.ok(submenuIds.includes(e.submenu), `${e.submenu} is a declared submenu`);
      else assert.ok(commandIds.includes(e.command), `${e.command} is contributed`);
    }
  }
});

test('the two This Project\'s Sessions submenus are declared, shown in the view title of a single-folder window, and hold the batch actions', () => {
  const submenus = Object.fromEntries(contributes.submenus.map((m) => [m.id, m]));
  assert.deepEqual(Object.keys(submenus).sort(), ['familiar.archived.thisProject', 'familiar.background.thisProject']);
  for (const m of Object.values(submenus)) assert.equal(m.label, "This Project's Sessions");
  const inTitle = (id) => contributes.menus['view/title'].filter((e) => e.submenu === id).map((e) => e.when);
  assert.deepEqual(inTitle('familiar.background.thisProject'), ['view == familiar.background && !familiar.grouping.custom && workspaceFolderCount == 1']);
  assert.deepEqual(inTitle('familiar.archived.thisProject'), ['view == familiar.archived && !familiar.grouping.custom && workspaceFolderCount == 1']);
  const commands = (id) => contributes.menus[id].map((e) => e.command);
  assert.deepEqual(commands('familiar.background.thisProject'), ['familiar.group.stop', 'familiar.group.kill', 'familiar.group.archive', 'familiar.group.moveToFolder', 'familiar.group.remove', 'familiar.group.delete']);
  assert.deepEqual(commands('familiar.archived.thisProject'), ['familiar.group.unarchive', 'familiar.group.removeArchived']);
  for (const id of Object.keys(submenus)) for (const command of commands(id)) assert.ok(commandIds.includes(command), `${command} is contributed`);
});

test('Copy Title and Copy Directory: session rows of every view (archived included) and folder rows', () => {
  const title = Object.fromEntries(contributes.commands.map((c) => [c.command, c.title]));
  assert.equal(title['familiar.copyTitle'], 'Copy Title');
  assert.equal(title['familiar.copyPath'], 'Copy Directory');
  const regexOf = (when, from = 'viewItem =~ ') => new RegExp(when.split(' || ').find((part) => part.startsWith(from)).slice(from.length).replace(/^\/|\/$/g, ''));
  const item = contributes.menus['view/item/context'];
  const shown = (command, value) => item.filter((e) => e.command === command).some((e) => (
    e.when.split(' || ').some((part) => (part.startsWith('viewItem =~ ') ? regexOf(part).test(value) : part === `viewItem == ${value}`))));
  for (const value of ['active.panelHere', 'projects.panelOther', 'projects.saved', 'projects.saved.elsewhere.retry', 'background.bg.running', 'search.hit', 'archived']) {
    assert.equal(shown('familiar.copyTitle', value), true, `copyTitle on ${value}`);
    assert.equal(shown('familiar.copyPath', value), true, `copyPath on ${value}`);
  }
  for (const value of ['projects.folder', 'projects.folder.aliased.running', 'folderGroup.background', 'folderGroup.archived.elsewhere.aliased.running']) {
    assert.equal(shown('familiar.copyPath', value), true, `copyPath on ${value}`);
    assert.equal(shown('familiar.copyTitle', value), false, `no copyTitle on ${value}`);
  }
  for (const command of ['familiar.copyTitle', 'familiar.copyPath']) assert.equal(contributes.menus.commandPalette.some((e) => e.command === command && e.when === 'false'), false, `${command} is not hidden from the palette (or is not listed there)`);
});

test('every setting has a type and a description', () => {
  for (const key of settingKeys) {
    const s = contributes.configuration.properties[key];
    assert.ok(s.type, `${key} has a type`);
    assert.ok(s.description || s.markdownDescription, `${key} has a description`);
  }
});

test('every setting the code reads is declared, and no ccrew setting remains', () => {
  const read = new Set();
  for (const text of sourceFiles()) {
    for (const m of text.matchAll(/cfg\(\)\.(?:get|inspect|update)\('([\w.]+)'/g)) read.add(`familiar.${m[1]}`);
  }
  for (const key of read) assert.ok(settingKeys.includes(key), `${key} is declared in package.json`);
  assert.ok(read.size >= 9, `found ${read.size} setting reads`);
  for (const text of sourceFiles()) assert.doesNotMatch(text, /ccrew/i, 'no ccrew reference remains in src/vscode');
});

test('familiar.searchIndexMaxMB is a bounded number', () => {
  const s = contributes.configuration.properties['familiar.searchIndexMaxMB'];
  assert.deepEqual([s.type, s.default, s.minimum, s.maximum], ['number', 64, 8, 1024]);
});

test('the program path setting is machine-scoped and restricted in untrusted workspaces', () => {
  const s = contributes.configuration.properties['familiar.claudePath'];
  assert.equal(s.scope, 'machine');
  assert.deepEqual(MANIFEST.capabilities.untrustedWorkspaces.restrictedConfigurations, ['familiar.claudePath']);
  assert.equal(MANIFEST.capabilities.untrustedWorkspaces.supported, 'limited');
  assert.equal(MANIFEST.capabilities.virtualWorkspaces.supported, false);
});

test('every menu entry of a command that starts the CLI or a terminal requires a trusted workspace', () => {
  const entries = Object.values(contributes.menus).flat().filter((e) => TRUST_GATED.includes(e.command));
  assert.ok(entries.length >= TRUST_GATED.length);
  for (const e of entries) assert.match(e.when, /isWorkspaceTrusted/, `${e.command} in "${e.when}"`);
  for (const id of TRUST_GATED) {
    const palette = contributes.menus.commandPalette.find((e) => e.command === id);
    assert.ok(palette && /isWorkspaceTrusted/.test(palette.when), `${id} is hidden from the palette in Restricted Mode`);
  }
});

test('Restore Deleted Session is in the overflow menus of Projects and Background and the palette', () => {
  assert.ok(commandIds.includes('familiar.restoreDeleted'));
  const inMenu = contributes.menus['view/title'].filter((e) => e.command === 'familiar.restoreDeleted');
  assert.deepEqual(inMenu.map((e) => e.when).sort(), ['view == familiar.background', 'view == familiar.projects']);
  for (const e of inMenu) assert.doesNotMatch(e.group, /^navigation/, 'overflow, not a toolbar button');
  assert.equal(contributes.menus.commandPalette.some((e) => e.command === 'familiar.restoreDeleted' && e.when === 'false'), false);
});

test('welcome links are argument-free familiar commands only', () => {
  for (const w of contributes.viewsWelcome) {
    for (const m of w.contents.matchAll(/\(command:([^)]*)\)/g)) assert.match(m[1], /^familiar\.\w+$/, `link ${m[1]}`);
  }
});

test('Move to This Project: a context-menu entry for rows of another folder only, a palette entry, and the otherFolderOpen setting', () => {
  assert.ok(commandIds.includes('familiar.moveHere'));
  const entry = contributes.menus['view/item/context'].find((e) => e.command === 'familiar.moveHere');
  assert.ok(entry, 'a context-menu entry');
  assert.equal(contributes.commands.find((c) => c.command === 'familiar.moveHere').title, 'Move to This Project');
  assert.equal(entry.when, 'viewItem =~ /^(projects|background|search)\\.(bg\\.|saved).*\\.elsewhere(\\.retry)?$/');
  const shown = (value) => new RegExp(entry.when.match(/viewItem =~ \/(.*)\/$/)[1]).test(value);
  for (const yes of ['projects.saved.elsewhere', 'search.saved.elsewhere', 'projects.bg.running.elsewhere', 'background.bg.stopped.groupable.elsewhere', 'projects.saved.elsewhere.retry', 'background.bg.stopped.groupable.elsewhere.retry']) assert.ok(shown(yes), yes);
  for (const no of ['projects.saved', 'projects.saved.retry', 'background.bg.running.groupable', 'projects.panelHere', 'active.panelHere', 'projects.panelOther', 'archived', 'projects.folder', 'search.hit', 'projects.saved.elsewhere.other']) assert.equal(shown(no), false, no);
  assert.equal(contributes.menus.commandPalette.some((e) => e.command === 'familiar.moveHere' && e.when === 'false'), false, 'not hidden from the palette');
  const setting = contributes.configuration.properties['familiar.otherFolderOpen'];
  assert.deepEqual(setting.enum, ['ask', 'currentWindow', 'folderWindow', 'move']);
  assert.equal(setting.enumDescriptions.length, setting.enum.length);
  assert.equal(setting.default, 'ask', 'a click on a session of another folder asks by default');
});

test('Retry in Chat Panel is offered only on a row the chat panel refused (the .retry flag)', () => {
  const command = contributes.commands.find((c) => c.command === 'familiar.openInChatPanel');
  assert.equal(command.title, 'Retry in Chat Panel');
  const entry = contributes.menus['view/item/context'].find((e) => e.command === 'familiar.openInChatPanel');
  assert.equal(entry.when, '(viewItem =~ /^(projects|background|search)\\.(bg\\.|saved).*\\.retry$/) && config.familiar.officialPanel.enabled');
  const shown = (value) => new RegExp(entry.when.match(/viewItem =~ \/(.*)\/\)/)[1]).test(value);
  for (const yes of ['projects.saved.retry', 'projects.saved.elsewhere.retry', 'search.saved.retry', 'background.bg.stopped.groupable.retry', 'projects.bg.running.elsewhere.retry']) assert.ok(shown(yes), yes);
  for (const no of ['projects.saved', 'projects.saved.elsewhere', 'background.bg.stopped.groupable', 'archived', 'archived.retry', 'projects.panelHere.retry', 'active.panelHere.retry', 'projects.folder', 'search.hit.retry']) assert.equal(shown(no), false, no);
});

test('familiar.move.addPreviousFolder is an application-scoped boolean, off by default', () => {
  const s = contributes.configuration.properties['familiar.move.addPreviousFolder'];
  assert.deepEqual([s.type, s.default, s.scope], ['boolean', false, 'application']);
});

test('Delete still matches a saved row that also carries the elsewhere flag', () => {
  const entry = contributes.menus['view/item/context'].find((e) => e.command === 'familiar.deletePermanently');
  const matches = (value) => new RegExp(entry.when.match(/viewItem =~ \/(.*)\/$/)[1]).test(value);
  for (const yes of ['projects.saved', 'projects.saved.elsewhere', 'search.saved.elsewhere', 'projects.bg.running.elsewhere', 'projects.saved.retry', 'projects.saved.elsewhere.retry']) assert.ok(matches(yes), yes);
  for (const no of ['projects.panelHere', 'projects.folder', 'archived.retry']) assert.equal(matches(no), false, no);
  for (const yes of ['archived', 'archived.running']) assert.ok(matches(yes), `${yes}: an archived row can be deleted from its menu too`);
});

test('the folder grouping is the default; the group commands and the toggle follow familiar.grouping.custom', () => {
  const setting = contributes.configuration.properties['familiar.background.groupBy'];
  assert.deepEqual([setting.type, setting.default, setting.enum], ['string', 'folder', ['folder', 'custom']]);
  assert.equal(setting.enumDescriptions.length, setting.enum.length);
  const title = contributes.menus['view/title'];
  const when = (command) => title.filter((e) => e.command === command).map((e) => e.when);
  assert.deepEqual(when('familiar.groupByFolder.background'), ['view == familiar.background && familiar.grouping.custom']);
  assert.deepEqual(when('familiar.groupByCustom.background'), ['view == familiar.background && !familiar.grouping.custom']);
  assert.deepEqual(when('familiar.newGroup'), ['view == familiar.background && familiar.grouping.custom']);
  const item = contributes.menus['view/item/context'];
  for (const command of ['familiar.moveToGroup', 'familiar.ungroup']) {
    const entry = item.find((e) => e.command === command);
    assert.match(entry.when, /familiar\.grouping\.custom/, `${command} only in custom mode`);
    const palette = contributes.menus.commandPalette.find((e) => e.command === command);
    assert.equal(palette.when, 'familiar.grouping.custom');
  }
  assert.equal(contributes.menus.commandPalette.find((e) => e.command === 'familiar.newGroup').when, 'familiar.grouping.custom');
});

test('the default archive age is 14 days; 0 still means never', () => {
  const setting = contributes.configuration.properties['familiar.archiveAfterDays'];
  assert.deepEqual([setting.type, setting.default, setting.minimum], ['number', 14, 0]);
});
