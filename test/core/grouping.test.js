'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { RootFinder, folderGroups, parentLabel, subpathOf, rootKey, cleanAlias, UNKNOWN_LABEL, MAX_DEPTH, CACHE_TTL_MS, MAX_ALIAS_CHARS } = require('../../src/core/grouping');

const posix = path.posix;
const win = path.win32;
const NOW = Date.UTC(2026, 11, 19, 3, 0, 0);
const MIN = 60000;

/** A fake `fs` whose only `.git` entries are those of the given repository roots (in path module `p`); counts every look-up. */
function fakeFs(repos = [], p = posix) {
  const entries = new Set(repos.map((r) => p.join(r, '.git')));
  const fake = {
    calls: [],
    addRepo: (root) => entries.add(p.join(root, '.git')),
    existsSync(file) { fake.calls.push(file); return entries.has(file); },
  };
  return fake;
}

const finderFor = (fsImpl, p = posix, extra = {}) => new RootFinder({ fsImpl, p, ...extra });
const row = (over = {}) => ({ kind: 'background', id: 'ab12cd34', sessionId: 's', cwd: '/w/repo', name: 'a', state: 'done', ...over });

// ---------- root detection ----------

test('a folder of this window is the root, the deepest one wins, and no file system look-up is made', () => {
  const fs = fakeFs();
  const finder = finderFor(fs);
  assert.deepEqual(finder.find('/w/repo', ['/w/repo']), { root: '/w/repo', workspace: true });
  assert.deepEqual(finder.find('/w/repo/src/deep', ['/w/repo']), { root: '/w/repo', workspace: true });
  assert.deepEqual(finder.find('/w/repo/x', ['/w', '/w/repo']), { root: '/w/repo', workspace: true }, 'the deepest of nested folders');
  assert.deepEqual(finder.find('/w/repo/x', ['/w/repo/', '/w']), { root: '/w/repo', workspace: true }, 'a trailing separator is the same folder');
  assert.deepEqual(finder.find('/w/other', ['/w', '/w/repo']), { root: '/w', workspace: true });
  assert.deepEqual(fs.calls, []);
});

test('a sibling that shares a prefix with a folder of this window is not inside it', () => {
  const finder = finderFor(fakeFs());
  assert.deepEqual(finder.find('/w/repo2', ['/w/repo']), { root: '/w/repo2', workspace: false });
  assert.deepEqual(finder.find('/w/repo-old/x', ['/w/repo']), { root: '/w/repo-old/x', workspace: false });
  assert.deepEqual(finder.find('/w', ['/w/repo']), { root: '/w', workspace: false }, 'a parent is not inside');
});

test('outside this window the nearest ancestor with a .git entry is the root; without one the folder itself is', () => {
  const finder = finderFor(fakeFs(['/g/proj', '/g/proj/sub']));
  assert.deepEqual(finder.find('/g/proj/a/b', []), { root: '/g/proj', workspace: false });
  assert.deepEqual(finder.find('/g/proj', []), { root: '/g/proj', workspace: false });
  assert.deepEqual(finder.find('/g/proj/sub/x', []), { root: '/g/proj/sub', workspace: false }, 'the nearest repository, not the outermost');
  assert.deepEqual(finder.find('/n/a/b', []), { root: '/n/a/b', workspace: false });
  assert.deepEqual(finder.find('/', []), { root: '/', workspace: false });
});

test('a missing, relative or non-string folder has no root', () => {
  const finder = finderFor(fakeFs());
  for (const cwd of [undefined, null, '', 'rel/dir', './x', 5, {}]) assert.equal(finder.find(cwd, ['/w']), undefined, String(cwd));
});

test('look-ups are remembered per directory: a directory costs one check however many sessions share it', () => {
  const fs = fakeFs(['/g/proj']);
  const finder = finderFor(fs);
  assert.equal(finder.find('/g/proj/a/b/c', []).root, '/g/proj');
  assert.equal(fs.calls.length, 4, 'c, b, a, proj');
  finder.find('/g/proj/a/b/c', []);
  assert.equal(fs.calls.length, 4, 'the same directory again: nothing');
  assert.equal(finder.find('/g/proj/a/x', []).root, '/g/proj');
  assert.equal(fs.calls.length, 5, 'x only; a is known');
  const none = fakeFs();
  const lone = finderFor(none);
  lone.find('/n/a/b', []);
  assert.equal(none.calls.length, 4, 'b, a, n, / : no repository anywhere');
  lone.find('/n/a/q', []);
  assert.equal(none.calls.length, 5, 'q only: the answer "no repository above a" is remembered too');
});

test('a remembered answer expires after the time to live, exactly one millisecond past it', () => {
  const fs = fakeFs();
  let now = 1000000;
  const finder = finderFor(fs, posix, { clock: () => now });
  finder.find('/n/a', []);
  const first = fs.calls.length;
  now += CACHE_TTL_MS;
  finder.find('/n/a', []);
  assert.equal(fs.calls.length, first, 'as old as the limit: still remembered');
  fs.addRepo('/n/a');
  now += 1;
  assert.deepEqual(finder.find('/n/a', []), { root: '/n/a', workspace: false });
  assert.ok(fs.calls.length > first, 'checked again');
  assert.equal(finder.find('/n/a/b', []).root, '/n/a', 'a repository created meanwhile is found');
});

test('the walk up is bounded by MAX_DEPTH', () => {
  const fs = fakeFs();
  const finder = finderFor(fs);
  const deep = `/${Array.from({ length: MAX_DEPTH + 36 }, (_, i) => `d${i}`).join('/')}`;
  assert.deepEqual(finder.find(deep, []), { root: deep, workspace: false });
  assert.equal(fs.calls.length, MAX_DEPTH);
});

test('Windows paths: drive letters, backslashes and letter case', () => {
  const fs = fakeFs(['C:\\g\\proj'], win);
  const finder = finderFor(fs, win);
  assert.deepEqual(finder.find('c:\\W\\Repo\\src', ['C:\\w\\repo']), { root: 'C:\\w\\repo', workspace: true });
  assert.deepEqual(finder.find('C:\\w\\repo2', ['C:\\w\\repo']), { root: 'C:\\w\\repo2', workspace: false }, 'sibling prefix');
  assert.deepEqual(finder.find('C:\\g\\proj\\a', []), { root: 'C:\\g\\proj', workspace: false });
  assert.deepEqual(finder.find('D:\\w\\repo', ['C:\\w\\repo']), { root: 'D:\\w\\repo', workspace: false }, 'another drive');
  assert.deepEqual(finder.find('C:\\', []), { root: 'C:\\', workspace: false });
  assert.equal(finder.find('\\w\\repo', ['C:\\w']), undefined, 'rooted but without a drive');
  assert.equal(finder.find('/w/repo', ['C:\\w']), undefined, 'a POSIX path is not absolute here');
});

// ---------- paths below the root ----------

test('subpathOf is the folder below the root, empty at the root, outside it or without a folder', () => {
  assert.equal(subpathOf('/w/repo/.cache/research', '/w/repo', posix), '.cache/research');
  assert.equal(subpathOf('/w/repo', '/w/repo', posix), '');
  assert.equal(subpathOf('/w/repo/', '/w/repo', posix), '');
  assert.equal(subpathOf('/w/repo2', '/w/repo', posix), '', 'sibling prefix');
  assert.equal(subpathOf('/w', '/w/repo', posix), '');
  assert.equal(subpathOf(undefined, '/w/repo', posix), '');
  assert.equal(subpathOf('rel', '/w/repo', posix), '');
  assert.equal(subpathOf('c:\\W\\REPO\\Src\\x', 'C:\\w\\repo', win), 'Src\\x');
  assert.equal(subpathOf('C:\\w\\repo', 'C:\\w\\repo\\', win), '');
});

// ---------- the dim description of a group ----------

test('parentLabel: the home folder is ~, other folders keep their absolute parent', () => {
  const home = '/home/u';
  assert.equal(parentLabel('/home/u/Developer/edot', { home, p: posix }), '~/Developer');
  assert.equal(parentLabel('/home/u/proj', { home, p: posix }), '~');
  assert.equal(parentLabel('/home/u', { home, p: posix }), '/home', 'the home folder itself sits in /home');
  assert.equal(parentLabel('/home/user2/proj', { home, p: posix }), '/home/user2', 'a look-alike of the home folder is not home');
  assert.equal(parentLabel('/mnt/data/proj', { home, p: posix }), '/mnt/data');
  assert.equal(parentLabel('/mnt/data/proj', { p: posix }), '/mnt/data', 'no home known');
  assert.equal(parentLabel('/proj', { home, p: posix }), '/');
  assert.equal(parentLabel('/', { home, p: posix }), '', 'the file system root has no parent');
});

test('parentLabel: a long path keeps its first segment and last two around an ellipsis; the limit is 40 characters', () => {
  const home = '/home/u';
  assert.equal(parentLabel('/home/u/Developer/vibeskoding/familiar/edot/prompting/proj', { home, p: posix }), '~/Developer/…/edot/prompting');
  const seg = (n) => 'x'.repeat(n);
  const at40 = `/home/u/${seg(8)}/${seg(8)}/${seg(8)}/${seg(11)}/proj`;
  assert.equal(parentLabel(at40, { home, p: posix }).length, 40);
  assert.equal(parentLabel(at40, { home, p: posix }), `~/${seg(8)}/${seg(8)}/${seg(8)}/${seg(11)}`, '40 characters: unchanged');
  const at41 = `/home/u/${seg(8)}/${seg(8)}/${seg(8)}/${seg(12)}/proj`;
  assert.equal(parentLabel(at41, { home, p: posix }), `~/${seg(8)}/…/${seg(8)}/${seg(12)}`, '41 characters: shortened');
  const three = `/home/u/${seg(20)}/${seg(20)}/${seg(20)}/proj`;
  assert.equal(parentLabel(three, { home, p: posix }), `~/${seg(20)}/${seg(20)}/${seg(20)}`, 'three segments cannot be shortened');
  assert.equal(parentLabel('/mnt/aaaaaaaaaa/bbbbbbbbbb/cccccccccc/dddddddddd/eeeeeeeeee/proj', { p: posix }), '/mnt/…/dddddddddd/eeeeeeeeee');
});

test('parentLabel: Windows folders (drive letters, backslashes, home in any letter case)', () => {
  const home = 'C:\\Users\\me';
  assert.equal(parentLabel('C:\\Users\\me\\Developer\\edot\\app', { home, p: win }), '~\\Developer\\edot');
  assert.equal(parentLabel('c:\\users\\ME\\app', { home, p: win }), '~');
  assert.equal(parentLabel('D:\\work\\a\\app', { home, p: win }), 'D:\\work\\a');
  assert.equal(parentLabel('D:\\work\\aaaaaaaaaa\\bbbbbbbbbb\\cccccccccc\\dddddddddd\\eeeeeeeeee\\app', { home, p: win }), 'D:\\work\\…\\dddddddddd\\eeeeeeeeee');
  assert.equal(parentLabel('C:\\app', { home, p: win }), 'C:\\');
  assert.equal(parentLabel('C:\\', { home, p: win }), '');
});

// ---------- groups ----------

const groupsOf = (sessions, options = {}) => folderGroups(sessions, { folders: ['/w/repo'], finder: finderFor(fakeFs(['/g/proj'])), now: NOW, ...options });

test('sessions are grouped by root: this window first, then other folders by name, the group without a folder last', () => {
  const sessions = [
    row({ sessionId: 'a', cwd: '/n/solo' }),
    row({ sessionId: 'b', cwd: '/g/proj/x/y' }),
    row({ sessionId: 'c', cwd: '/w/repo/.cache/research' }),
    row({ sessionId: 'd', cwd: undefined }),
    row({ sessionId: 'e', cwd: '/w/repo' }),
    row({ sessionId: 'f', cwd: '/g/proj' }),
  ].map((s) => ({ ...s, name: s.sessionId }));
  const groups = groupsOf(sessions, { home: '/g' });
  assert.deepEqual(groups.map((g) => g.label), ['repo', 'proj', 'solo', UNKNOWN_LABEL]);
  assert.deepEqual(groups.map((g) => [g.workspace, g.unknown, g.count]), [[true, false, 2], [false, false, 2], [false, false, 1], [false, true, 1]]);
  assert.deepEqual(groups[0].items.map((i) => [i.session.sessionId, i.subpath]), [['c', '.cache/research'], ['e', '']]);
  assert.deepEqual(groups[1].items.map((i) => [i.session.sessionId, i.subpath]), [['b', 'x/y'], ['f', '']]);
  assert.deepEqual(groups.map((g) => g.description), ['/w', '~', '/n', '']);
  assert.deepEqual(groups.map((g) => g.root), ['/w/repo', '/g/proj', '/n/solo', '']);
  assert.equal(groups[0].tooltip, '/w/repo\n2 sessions');
  assert.equal(groups[2].tooltip, '/n/solo\n1 session');
  assert.equal(groups[3].tooltip, 'Sessions without a folder\n1 session');
  assert.deepEqual(groups[3].items.map((i) => i.subpath), ['']);
});

test('a session in this window\'s folder costs no file system look-up; the others cost one per directory', () => {
  const fs = fakeFs(['/g/proj']);
  folderGroups([row({ cwd: '/w/repo/a' }), row({ cwd: '/w/repo' })], { folders: ['/w/repo'], finder: finderFor(fs), now: NOW });
  assert.deepEqual(fs.calls, []);
  folderGroups([row({ cwd: '/g/proj/a' }), row({ cwd: '/g/proj/a' }), row({ cwd: '/g/proj/b' })], { folders: ['/w/repo'], finder: finderFor(fs), now: NOW });
  assert.deepEqual(fs.calls, ['/g/proj/a/.git', '/g/proj/.git', '/g/proj/b/.git']);
});

test('a folder that only shares a prefix with this window\'s folder is not grouped with it', () => {
  const groups = groupsOf([row({ cwd: '/w/repo2/x' }), row({ cwd: '/w/repo' })]);
  assert.deepEqual(groups.map((g) => [g.label, g.workspace]), [['repo', true], ['x', false]]);
});

test('rows inside a group keep the order of the compare function they were given', () => {
  const sessions = [row({ sessionId: '1', name: 'b' }), row({ sessionId: '2', name: 'a' }), row({ sessionId: '3', name: 'c' })];
  const byName = (a, b) => a.name.localeCompare(b.name);
  assert.deepEqual(groupsOf(sessions, { compare: byName })[0].items.map((i) => i.session.name), ['a', 'b', 'c']);
  assert.deepEqual(groupsOf(sessions, { compare: (a, b) => byName(b, a) })[0].items.map((i) => i.session.name), ['c', 'b', 'a']);
});

test('two roots with the same folder name stay two groups, told apart by their description', () => {
  const finder = finderFor(fakeFs());
  const sessions = [row({ sessionId: '1', cwd: '/b/y/app' }), row({ sessionId: '2', cwd: '/a/x/app' }), row({ sessionId: '3', cwd: '/a/x/app' })];
  const groups = folderGroups(sessions, { folders: [], finder, now: NOW });
  assert.deepEqual(groups.map((g) => [g.label, g.description, g.count]), [['app', '/a/x', 2], ['app', '/b/y', 1]]);
  assert.deepEqual(groups.map((g) => g.root), ['/a/x/app', '/b/y/app'], 'same label: by full path');
  assert.equal(new Set(groups.map((g) => g.key)).size, 2, 'distinct keys');
  const desc = folderGroups(sessions, { folders: [], finder, now: NOW, sortBy: 'nameDesc' });
  assert.deepEqual(desc.map((g) => g.root), ['/b/y/app', '/a/x/app']);
});

test('Windows roots that differ only in letter case are one group, shown with the first spelling', () => {
  const finder = finderFor(fakeFs(), win);
  const groups = folderGroups([row({ sessionId: '1', cwd: 'C:\\W\\Repo' }), row({ sessionId: '2', cwd: 'c:\\w\\repo' })], { folders: [], finder, now: NOW });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].root, 'C:\\W\\Repo');
  assert.equal(groups[0].key, 'c:\\w\\repo');
  assert.equal(groups[0].label, 'Repo');
  assert.equal(groups[0].description, 'C:\\W');
});

const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

test('a folder name with control characters or bidi overrides is shown clean: label, description, tooltip and sub-folder', () => {
  const evil = 'a\u202eb\u001b[31m';
  const groups = folderGroups([
    row({ sessionId: '1', cwd: `/n/${evil}` }),
    row({ sessionId: '2', cwd: `/g/proj/sub\u202efdp.exe/${evil}/x` }),
    row({ sessionId: '3', cwd: `/${evil}/n/leaf` }),
  ], { folders: [], finder: finderFor(fakeFs(['/g/proj'])), now: NOW, aliases: { '/g/proj': `al\u202eias\u0007` } });
  assert.deepEqual(groups.map((g) => g.label), ['ab[31m', 'alias', 'leaf']);
  for (const g of groups) {
    for (const shown of [g.label, g.name, g.description, ...g.tooltip.split('\n'), ...g.items.map((i) => i.subpath)]) assert.doesNotMatch(shown, UNSAFE, `${g.label}: ${JSON.stringify(shown)}`);
  }
  assert.equal(groups[1].items[0].subpath, 'subfdp.exe/ab[31m/x');
  assert.equal(groups[2].description, '/ab[31m/n');
});

// ---------- order per sort mode ----------

/** Groups: repo (this window, the oldest, completed), alpha, beta, gamma and the unknown one. */
function orderFixture() {
  return [
    row({ sessionId: 'w', cwd: '/w/repo', state: 'done', lastActivity: NOW - 90 * MIN }),
    row({ sessionId: 'a', cwd: '/n/alpha', state: 'stopped', lastActivity: NOW - 30 * MIN }),
    row({ sessionId: 'b', cwd: '/n/beta', state: 'blocked', lastActivity: NOW - 60 * MIN }),
    row({ sessionId: 'b2', cwd: '/n/beta', state: 'done', lastActivity: NOW - 80 * MIN }),
    row({ sessionId: 'g', cwd: '/n/gamma', state: 'working', status: 'busy', lastActivity: NOW - 70 * MIN }),
    row({ sessionId: 'u', cwd: undefined, state: 'blocked', lastActivity: NOW - 5 * MIN }),
  ];
}
const labelsFor = (sortBy) => groupsOf(orderFixture(), { sortBy }).map((g) => g.label);

test('group order by name: label then path; this window first and the unknown group last in both directions', () => {
  assert.deepEqual(labelsFor('nameAsc'), ['repo', 'alpha', 'beta', 'gamma', UNKNOWN_LABEL]);
  assert.deepEqual(labelsFor('nameDesc'), ['repo', 'gamma', 'beta', 'alpha', UNKNOWN_LABEL]);
  assert.deepEqual(labelsFor(undefined), ['repo', 'alpha', 'beta', 'gamma', UNKNOWN_LABEL], 'an unknown setting value falls back to name');
});

test('group order by time: the newest session of the group decides; a working session is "now"', () => {
  assert.deepEqual(labelsFor('timeDesc'), ['repo', 'gamma', 'alpha', 'beta', UNKNOWN_LABEL], 'gamma is working: newest');
  assert.deepEqual(labelsFor('timeAsc'), ['repo', 'beta', 'alpha', 'gamma', UNKNOWN_LABEL]);
});

test('group order by status: the most urgent state in the group decides (needs input, failed, working, in a panel, completed, saved)', () => {
  assert.deepEqual(labelsFor('statusAsc'), ['repo', 'beta', 'alpha', 'gamma', UNKNOWN_LABEL], 'beta needs input; alpha failed; gamma working');
  assert.deepEqual(labelsFor('statusDesc'), ['repo', 'gamma', 'alpha', 'beta', UNKNOWN_LABEL]);
});

test('groups of equal urgency or time fall back to name; a panel row ranks between working and completed', () => {
  const tie = [row({ sessionId: '1', cwd: '/n/zeta', state: 'done' }), row({ sessionId: '2', cwd: '/n/eta', state: 'done' })];
  assert.deepEqual(groupsOf(tie, { sortBy: 'statusAsc' }).map((g) => g.label), ['eta', 'zeta']);
  const panel = [row({ sessionId: '1', cwd: '/n/done', state: 'done' }), row({ sessionId: '2', cwd: '/n/panel', kind: 'interactive', inPanel: true }), row({ sessionId: '3', cwd: '/n/work', state: 'working' })];
  assert.deepEqual(groupsOf(panel, { sortBy: 'statusAsc' }).map((g) => g.label), ['work', 'panel', 'done']);
});

test('no sessions, no groups', () => {
  assert.deepEqual(groupsOf([]), []);
});

// ---------- aliases ----------

test('rootKey: absolute, no trailing separator, lower case on Windows only', () => {
  assert.equal(rootKey('/w/repo', posix), '/w/repo');
  assert.equal(rootKey('/w/repo/', posix), '/w/repo');
  assert.equal(rootKey('/w/Repo', posix), '/w/Repo', 'POSIX paths are case-sensitive');
  assert.equal(rootKey('C:\\W\\Repo\\', win), 'c:\\w\\repo');
  assert.equal(rootKey('c:\\w\\repo', win), rootKey('C:\\W\\REPO', win));
  assert.notEqual(rootKey('/w/repo', posix), rootKey('/w/repo2', posix));
});

test('cleanAlias: trimmed, empty resets, one line, at most 60 characters', () => {
  assert.deepEqual(cleanAlias('  Billing  '), { value: 'Billing' });
  assert.deepEqual(cleanAlias(''), { value: '' });
  assert.deepEqual(cleanAlias('   '), { value: '' });
  assert.deepEqual(cleanAlias(undefined), { value: '' });
  assert.deepEqual(cleanAlias(null), { value: '' });
  assert.deepEqual(cleanAlias('x'.repeat(MAX_ALIAS_CHARS)), { value: 'x'.repeat(MAX_ALIAS_CHARS) }, 'the limit itself');
  assert.match(cleanAlias('x'.repeat(MAX_ALIAS_CHARS + 1)).error, /at most 60/, 'limit + 1');
  assert.deepEqual(cleanAlias('🚀'.repeat(MAX_ALIAS_CHARS)), { value: '🚀'.repeat(MAX_ALIAS_CHARS) }, 'characters, not UTF-16 units');
  assert.match(cleanAlias('🚀'.repeat(MAX_ALIAS_CHARS + 1)).error, /at most 60/);
  for (const multi of ['a\nb', 'a\r\nb', 'a\rb']) assert.match(cleanAlias(multi).error, /one line/, JSON.stringify(multi));
  assert.deepEqual(cleanAlias('\nBilling\n'), { value: 'Billing' }, 'surrounding line breaks are trimmed');
  assert.deepEqual(cleanAlias('Bil\u202eling\u0007'), { value: 'Billing' }, 'control characters and bidi overrides are removed');
  assert.deepEqual(cleanAlias('Équipe 日本'), { value: 'Équipe 日本' });
});

test('an alias replaces the label only: the description and the tooltip keep the real path; groups sort by the alias', () => {
  const finder = finderFor(fakeFs());
  const sessions = [row({ sessionId: '1', cwd: '/n/alpha' }), row({ sessionId: '2', cwd: '/n/zulu' })];
  const plain = folderGroups(sessions, { folders: [], finder, now: NOW });
  assert.deepEqual(plain.map((g) => [g.label, g.name, g.aliased]), [['alpha', 'alpha', false], ['zulu', 'zulu', false]]);
  const named = folderGroups(sessions, { folders: [], finder, now: NOW, aliases: { '/n/zulu': 'Aardvark' } });
  assert.deepEqual(named.map((g) => [g.label, g.name, g.aliased]), [['Aardvark', 'zulu', true], ['alpha', 'alpha', false]]);
  assert.equal(named[0].description, '/n', 'the real parent path');
  assert.equal(named[0].tooltip, '/n/zulu\n1 session', 'the real path');
  assert.equal(named[0].root, '/n/zulu');
});

test('aliases match on the normalised key: Windows case is ignored, a look-alike folder is not aliased', () => {
  const finder = finderFor(fakeFs(), win);
  const groups = folderGroups([row({ sessionId: '1', cwd: 'C:\\W\\Repo' }), row({ sessionId: '2', cwd: 'C:\\W\\Repo2' })], { folders: [], finder, now: NOW, aliases: { [rootKey('c:\\w\\REPO', win)]: 'Mine' } });
  assert.deepEqual(groups.map((g) => [g.label, g.aliased]), [['Mine', true], ['Repo2', false]]);
  const posixGroups = folderGroups([row({ cwd: '/w/repo2' })], { folders: [], finder: finderFor(fakeFs()), now: NOW, aliases: { '/w/repo': 'Mine' } });
  assert.deepEqual(posixGroups.map((g) => [g.label, g.aliased]), [['repo2', false]]);
});

test('the group without a folder cannot be aliased', () => {
  const groups = folderGroups([row({ cwd: undefined })], { folders: [], finder: finderFor(fakeFs()), now: NOW, aliases: { '': 'Nope', '/': 'Nope' } });
  assert.deepEqual(groups.map((g) => [g.label, g.aliased]), [[UNKNOWN_LABEL, false]]);
});
