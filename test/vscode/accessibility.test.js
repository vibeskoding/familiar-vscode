'use strict';
// Accessibility and toolbar rules of the four views (reviews/2026-12-21-accessibility.md): at most five inline icons in a view
// title, every one of them also reachable without the mouse (palette, overflow menu, tree keys), and screen-reader labels that say
// what the row shows in words. Expected values come from the review's findings, not from what the views print.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { MANIFEST, createFake, installFake } = require('./fake-vscode');
const { holds, menuFor } = require('./when');

const { menus, commands } = MANIFEST.contributes;
const MAX_INLINE_ICONS = 5;
const VIEWS = ['projects', 'background', 'archived', 'search'];
const isInlineGroup = (group) => /^navigation/.test(group || '');
// VS Code reads the number after `@` with Number(); a value that is not a number (`@0a`) is dropped and the order is lost.
const orderOf = (entry) => Number(/@(.*)$/.exec(entry.group)[1]);

/** The commands drawn as icons in the title of `view`, in drawn order, for one combination of context keys. */
function inlineIcons(view, { custom, trusted, expanded }) {
  const flags = { 'familiar.grouping.custom': custom, isWorkspaceTrusted: trusted, [`familiar.expanded.${view}`]: expanded, 'familiar.searching': view === 'search' };
  return menus['view/title']
    .filter((e) => e.command && isInlineGroup(e.group) && holds(e.when, '', flags, `familiar.${view}`))
    .sort((a, b) => orderOf(a) - orderOf(b))
    .map((e) => e.command);
}

const COMBINATIONS = [true, false].flatMap((custom) => [true, false].flatMap((trusted) => [true, false].map((expanded) => ({ custom, trusted, expanded }))));

test('no view title draws more than five inline icons, in any grouping mode, trust state or expansion state', () => {
  for (const view of VIEWS) {
    for (const combination of COMBINATIONS) {
      const icons = inlineIcons(view, combination);
      assert.ok(icons.length <= MAX_INLINE_ICONS, `${view} ${JSON.stringify(combination)} draws ${icons.length}: ${icons.join(', ')}`);
    }
  }
});

test('the inline icons per view and mode: the five agreed ones, nothing else', () => {
  const on = { trusted: true, expanded: false };
  assert.deepEqual(inlineIcons('background', { ...on, custom: false }),
    ['familiar.search', 'familiar.groupByCustom.background', 'familiar.sort', 'familiar.expandAll.background']);
  assert.deepEqual(inlineIcons('background', { ...on, custom: true }),
    ['familiar.newGroup', 'familiar.search', 'familiar.groupByFolder.background', 'familiar.sort', 'familiar.expandAll.background']);
  assert.deepEqual(inlineIcons('projects', { ...on, custom: false }),
    ['familiar.newSession', 'familiar.newSessionIn', 'familiar.search', 'familiar.sort', 'familiar.expandAll.projects']);
  assert.deepEqual(inlineIcons('archived', { ...on, custom: false }), ['familiar.search', 'familiar.sort']);
  assert.deepEqual(inlineIcons('search', { ...on, custom: false }),
    ['familiar.clearSearch', 'familiar.search', 'familiar.sort', 'familiar.expandAll.search']);
});

test('Refresh, Open Agent View and Settings sit in the title overflow (...) of the views that had them, never as an icon', () => {
  const moved = { 'familiar.refresh': ['projects', 'background'], 'familiar.openAgentView': ['background'], 'familiar.openSettings': ['projects', 'background', 'archived', 'search'] };
  for (const [command, views] of Object.entries(moved)) {
    const entries = menus['view/title'].filter((e) => e.command === command);
    assert.deepEqual(entries.map((e) => /view == familiar\.(\w+)/.exec(e.when)[1]).sort(), [...views].sort(), command);
    for (const e of entries) assert.doesNotMatch(e.group, /^navigation/, `${command} in ${e.when} is an overflow entry`);
  }
});

test('every action a view title offers also exists without the mouse: in the palette, or as a tree key (expand and collapse)', () => {
  const hiddenInPalette = new Set(menus.commandPalette.filter((e) => e.when === 'false').map((e) => e.command));
  const treeKeys = /^familiar\.(expandAll|collapseAll)\./;
  for (const e of menus['view/title']) {
    if (!e.command || treeKeys.test(e.command)) continue;
    assert.ok(commands.some((c) => c.command === e.command), `${e.command} is contributed`);
    assert.equal(hiddenInPalette.has(e.command), false, `${e.command} (view title) is also in the Command Palette`);
  }
});

test('every title icon has a title that names the action: no empty or icon-only title', () => {
  for (const e of menus['view/title'].filter((m) => m.command && isInlineGroup(m.group))) {
    const command = commands.find((c) => c.command === e.command);
    assert.ok(command.title && command.title.length >= 4, `${e.command} has a title (the icon's accessible name)`);
    assert.ok(command.icon, `${e.command} has an icon`);
  }
});

test('every title icon has a numeric order after @, so VS Code keeps the order the manifest gives', () => {
  for (const e of menus['view/title'].filter((m) => isInlineGroup(m.group) || /^\d_/.test(m.group))) {
    assert.ok(Number.isFinite(orderOf(e)), `${e.command || e.submenu} in "${e.when}" has group "${e.group}"`);
  }
});

test('every inline row action is also in the row\'s context menu, so a keyboard user reaches it with Shift+F10', () => {
  const entries = menus['view/item/context'];
  const inline = entries.filter((e) => /^inline/.test(e.group));
  assert.ok(inline.length >= 7, 'Stop, Kill, Delete, Unarchive and the group variants are inline');
  for (const e of inline) {
    const alsoInMenu = entries.some((o) => o.command === e.command && !/^inline/.test(o.group));
    assert.ok(alsoInMenu, `${e.command} (inline, "${e.when}") has a context-menu entry`);
  }
});

// The views under test, bound to a fresh fake editor; `data` is the slice of the extension's state the providers read.
// An absolute path on this OS: Windows needs a drive (`\\w\\repo` is drive-relative, and Familiar treats it as no folder at all).
const ROOT = process.platform === 'win32' ? 'C:\\' : path.sep;
const WORK = path.join(ROOT, 'w', 'repo');
const NOW = Date.now();
const MINUTE = 60 * 1000;
function load() {
  const hook = installFake(createFake());
  const { ProjectsProvider, BackgroundProvider, ArchivedProvider, SearchProvider } = require('../../src/vscode/views');
  const { model } = require('../../src/core');
  const data = (extra = {}) => ({
    folders: [WORK], compare: () => model.byName, store: () => ({ alias: {} }), retryable: () => false, sessions: [], projects: [], background: () => [], panelRows: () => [],
    archived: () => false, agentsLoaded: true, projectsLoading: false, groupBy: () => 'folder', folderGroups: () => [], ...extra,
  });
  return { done: hook.uninstall, ProjectsProvider, BackgroundProvider, ArchivedProvider, SearchProvider, data };
}
const saved = (n, cwd) => ({ sessionId: `0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e${String(n).padStart(2, '0')}`, cwd, title: `Saved ${n}`, endState: 'done', lastActivity: NOW - 5 * MINUTE });
const job = (n, state, over = {}) => ({ kind: 'background', id: `ab12cd${String(n).padStart(2, '0')}`, sessionId: `1d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e${String(n).padStart(2, '0')}`, name: `Job ${n}`, cwd: WORK, state, lastActivity: NOW - 5 * MINUTE, ...over });

test('before the first listing the Background and Archived views show a loading row that screen readers announce, and a loaded view shows none', () => {
  const t = load();
  try {
    const background = new t.BackgroundProvider(t.data({ agentsLoaded: false })).roots();
    assert.equal(background.length, 1);
    assert.equal(background[0].label, 'Loading background sessions…');
    assert.equal(background[0].accessibilityInformation.label, 'Loading background sessions');
    assert.equal(background[0].accessibilityInformation.role, 'treeitem');
    assert.equal(background[0].iconPath.id, 'loading~spin');
    const archived = new t.ArchivedProvider(t.data({ agentsLoaded: false })).roots();
    assert.deepEqual(archived.map((n) => [n.label, n.accessibilityInformation.label]), [['Loading archived sessions…', 'Loading archived sessions']]);
    assert.deepEqual(new t.BackgroundProvider(t.data({ agentsLoaded: true })).roots(), [], 'loaded and empty: no row at all');
  } finally {
    t.done();
  }
});

test('a folder below this window\'s folder is "inside this window\'s folder", not "other folder" (4.1.2)', () => {
  const t = load();
  try {
    const sub = path.join(WORK, 'docs');
    const provider = new t.ProjectsProvider(t.data({ projects: [saved(1, sub), saved(2, WORK)], sessions: [] }));
    const roots = provider.roots();
    const folder = roots.find((n) => n.label === 'docs');
    assert.ok(folder, `a docs folder node in ${roots.map((n) => n.label)}`);
    assert.match(folder.accessibilityInformation.label, /^docs, inside this window's folder, 1 session: 1 done, /);
    assert.doesNotMatch(folder.accessibilityInformation.label, /other folder/);
  } finally {
    t.done();
  }
});

test('in a two-folder window each root says "this window\'s folder" and a sub-folder of the second root is "inside" (no root is an "other folder")', () => {
  const t = load();
  try {
    const second = path.join(ROOT, 'w', 'second');
    const provider = new t.ProjectsProvider(t.data({ folders: [WORK, second], projects: [saved(1, WORK), saved(2, path.join(second, 'pkg'))] }));
    const label = (name) => provider.roots().find((n) => n.label === name).accessibilityInformation.label;
    assert.match(label('repo'), /^repo, this window's folder, 1 session: 1 done, /);
    assert.match(label('second'), /^second, this window's folder, 1 session: 1 done, /);
    const nested = provider.roots().find((n) => n.label === 'second').children().find((n) => n.label === 'pkg');
    assert.match(nested.accessibilityInformation.label, /^pkg, inside this window's folder, 1 session: 1 done, /);
  } finally {
    t.done();
  }
});

test('a stopped job says "stopped" in words, a completed one says nothing, a failed one says "failed": colour alone never tells them apart (1.4.1)', () => {
  const t = load();
  try {
    const rows = [job(1, 'stopped'), job(2, 'done'), job(3, 'failed')];
    const provider = new t.BackgroundProvider(t.data({
      background: () => rows,
      folderGroups: (sessions) => [{ key: 'w', root: WORK, workspace: true, unknown: false, label: 'repo', path: WORK, count: sessions.length, states: [], aliased: false, items: sessions.map((session) => ({ session, subpath: '' })) }],
    }));
    const [stopped, done, failed] = provider.roots();
    assert.match(stopped.description, /^stopped /, stopped.description);
    assert.doesNotMatch(done.description, /stopped|failed|needs input/, done.description);
    assert.match(failed.description, /^failed /, failed.description);
    assert.match(stopped.accessibilityInformation.label, /^Job 1, killed, no process/, 'a screen reader says it too');
    assert.doesNotMatch(stopped.iconPath.dark.fsPath, /running/);
  } finally {
    t.done();
  }
});

test('Search results: the row\'s accessible name carries its match count, and a hit says who spoke (1.1.1, 1.3.1, 2.5.3)', () => {
  const t = load();
  try {
    const provider = new t.SearchProvider(t.data());
    provider.results = [
      { session: saved(1, WORK), count: 2, hits: [{ role: 'you', sentence: 'How do I paginate?' }, { role: 'assistant', sentence: 'Use keyset pagination.' }] },
      { session: saved(2, WORK), count: 1, hits: [{ role: 'assistant', sentence: 'One match here.' }] },
      { session: saved(3, WORK), count: 0, hits: [] },
    ];
    const [two, one, title] = provider.roots();
    assert.match(two.accessibilityInformation.label, /^Saved 1, .*, 2 matches$/);
    assert.match(one.accessibilityInformation.label, /^Saved 2, .*, 1 match$/);
    assert.match(title.accessibilityInformation.label, /^Saved 3, .*, matches the title$/);
    assert.match(two.description, /2 matches/, 'the visible text is part of the name');
    const hits = two.children();
    assert.deepEqual(hits.map((h) => h.accessibilityInformation.label), ['You: How do I paginate?', 'Assistant: Use keyset pagination.']);
    assert.ok(hits.every((h) => h.accessibilityInformation.role === 'treeitem'));
    assert.deepEqual(title.children(), []);
  } finally {
    t.done();
  }
});

test('the Chat Panel group says what it holds and how many (4.1.2)', () => {
  const t = load();
  try {
    const open = (n) => ({ ...saved(n, WORK), inPanel: true, pid: 100 + n });
    const one = new t.ProjectsProvider(t.data({ sessions: [open(1)], projects: [] })).roots().find((n) => n.label === 'Chat Panel');
    assert.equal(one.accessibilityInformation.label, 'Chat Panel, group, 1 session open in a chat panel');
    const two = new t.ProjectsProvider(t.data({ sessions: [open(1), open(2)], projects: [] })).roots().find((n) => n.label === 'Chat Panel');
    assert.equal(two.accessibilityInformation.label, 'Chat Panel, group, 2 sessions open in a chat panel');
  } finally {
    t.done();
  }
});

test('a running Background row\'s menu holds Open, Rename, Stop, Kill and Delete, and the three inline buttons are in it too (the keyboard path on a platform whose menu is native)', () => {
  const title = (id) => commands.find((c) => c.command === id).title;
  const menu = menuFor('background.bg.running.groupable');
  assert.deepEqual(menu.inline, ['familiar.stop', 'familiar.kill', 'familiar.deletePermanently']);
  for (const id of ['familiar.open', 'familiar.rename', 'familiar.stop', 'familiar.kill', 'familiar.deletePermanently', 'familiar.archive', 'familiar.copyId']) {
    assert.ok(menu.context.includes(id), `${title(id)} is in the row menu: ${menu.context.join(', ')}`);
  }
  assert.ok(!menu.context.includes('familiar.unarchive'), 'a Background row is not offered Unarchive');
  assert.ok(menuFor('archived', { view: 'familiar.archived' }).context.includes('familiar.unarchive'), 'an Archived row is');
});

// Sidebar backgrounds of the default themes in the VS Code builds Familiar runs on (1.94.0 Light Modern is #F8F8F8, 1.151.1 is #FFFFFF).
const SIDEBAR = { dark: ['#181818'], light: ['#F8F8F8', '#FFFFFF'], highContrast: ['#000000'], highContrastLight: ['#FFFFFF'] };
const MIN_NON_TEXT_CONTRAST = 3;
/** `familiar.activeSession` colours the text of a row, so it keeps the text ratio (WCAG 1.4.3). */
const MIN_TEXT_CONTRAST = 4.5;
const channel = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('every colour Familiar contributes has a value for each of the four theme kinds and keeps 3:1 on the sidebar of each (WCAG 1.4.11)', () => {
  const colours = MANIFEST.contributes.colors;
  assert.deepEqual(colours.map((c) => c.id).sort(), ['familiar.activeSession', 'familiar.failed', 'familiar.needsInput', 'familiar.otherFolder']);
  for (const { id, defaults } of colours) {
    assert.deepEqual(Object.keys(defaults).sort(), Object.keys(SIDEBAR).sort(), `${id} has all four theme kinds`);
    for (const [kind, value] of Object.entries(defaults)) {
      const minimum = id === 'familiar.activeSession' ? MIN_TEXT_CONTRAST : MIN_NON_TEXT_CONTRAST;
      for (const background of SIDEBAR[kind]) assert.ok(ratio(value, background) >= minimum, `${id} ${kind} ${value} on ${background}: ${ratio(value, background).toFixed(2)}:1`);
    }
  }
});
