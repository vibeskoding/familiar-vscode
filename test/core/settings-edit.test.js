'use strict';
// The editable command views' core (docs/command-views.md): pure settings edits, where the local file lives, the scoped writer and the skill list.
// Every file lives in a fake tree under .cache; the real settings are never read or written.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const edit = require('../../src/core/settings-edit');
const { localRoot } = require('../../src/core/settings-places');
const settings = require('../../src/core/claude-settings');
const { skillsOf, frontmatter, widens, overridesOf } = require('../../src/core/skill-list');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const POSIX = process.platform !== 'win32';
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2));
};

// ---------- pure edits ----------

test('list edits: add once, remove every copy, nothing for no change, the input never touched, a key of another shape refused', () => {
  const json = Object.freeze({ permissions: Object.freeze({ allow: Object.freeze(['Read']) }), other: 1 });
  assert.deepEqual(edit.addToList(json, ['permissions', 'allow'], 'Bash(npm test)'), { permissions: { allow: ['Read', 'Bash(npm test)'] }, other: 1 });
  assert.equal(edit.addToList(json, ['permissions', 'allow'], 'Read'), undefined);
  assert.deepEqual(edit.addToList({}, ['permissions', 'deny'], 'Read(./.env)'), { permissions: { deny: ['Read(./.env)'] } });
  assert.deepEqual(edit.removeFromList({ p: { a: ['x', 'y', 'x'] } }, ['p', 'a'], 'x'), { p: { a: ['y'] } });
  assert.equal(edit.removeFromList(json, ['permissions', 'allow'], 'Nope'), undefined);
  assert.equal(edit.removeFromList({}, ['permissions', 'allow'], 'Read'), undefined);
  assert.deepEqual(edit.addToList({ permissions: { allow: 'Read' } }, ['permissions', 'allow'], 'x'), { reason: 'shape' });
  assert.deepEqual(edit.addToList({ permissions: [] }, ['permissions', 'allow'], 'x'), { reason: 'shape' });
  assert.deepEqual(json.permissions.allow, ['Read']);
});

test('set and unset: nested objects made on the way, unchanged value is no change, a non-object on the way is refused', () => {
  assert.deepEqual(edit.setIn({}, ['sandbox', 'enabled'], true), { sandbox: { enabled: true } });
  assert.equal(edit.setIn({ sandbox: { enabled: true } }, ['sandbox', 'enabled'], true), undefined);
  assert.deepEqual(edit.setIn({ sandbox: true }, ['sandbox', 'enabled'], false), { reason: 'shape' });
  assert.deepEqual(edit.setIn({ skillOverrides: { a: 'off' } }, ['skillOverrides', 'ünï-cødé'], 'on'), { skillOverrides: { a: 'off', 'ünï-cødé': 'on' } });
  assert.deepEqual(edit.unsetIn({ a: { b: 1, c: 2 } }, ['a', 'b']), { a: { c: 2 } });
  assert.equal(edit.unsetIn({ a: {} }, ['a', 'b']), undefined);
  assert.equal(edit.getIn({ a: Object.create({ b: 1 }) }, ['a', 'b']), undefined, 'an inherited key is not the file\'s');
});

test('hooks: one added as its own group; one removed only while it is still what was shown; empty groups and events go', () => {
  const added = edit.addHook({}, 'PreToolUse', 'Bash', 'echo hi');
  assert.deepEqual(added, { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] }] } });
  assert.deepEqual(edit.addHook(added, 'Stop', '', 'x').hooks.Stop, [{ hooks: [{ type: 'command', command: 'x' }] }]);
  const two = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'a' }, { type: 'command', command: 'b' }] }] } };
  const is = (command) => (h) => h.command === command;
  assert.deepEqual(edit.removeHook(two, 'Stop', 0, 0, is('a')), { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'b' }] }] } });
  assert.equal(edit.removeHook(two, 'Stop', 0, 0, is('b')), undefined, 'the file changed: not removed at the wrong place');
  assert.equal(edit.removeHook(two, 'Stop', 3, 0, is('a')), undefined);
  assert.equal(edit.removeHook(two, 'Stop', 0, 5, is('a')), undefined);
  assert.deepEqual(edit.removeHook(added, 'PreToolUse', 0, 0, is('echo hi')), { hooks: {} });
  assert.deepEqual(edit.addHook({ hooks: { Stop: {} } }, 'Stop', '', 'x'), { reason: 'shape' });
});

// ---------- where the local file lives ----------

test('local root: the repository root, the main checkout of a worktree, the folder itself outside a repository, at the home and on Windows', async () => {
  const dir = tempDir('test-places-');
  const repo = path.join(dir, 'repo');
  const sub = path.join(repo, 'a', 'b');
  fs.mkdirSync(path.join(repo, '.git', 'worktrees', 'w'), { recursive: true });
  fs.mkdirSync(sub, { recursive: true });
  assert.equal(await localRoot(sub, { home: path.join(dir, 'home') }), repo);
  const wt = path.join(dir, 'wt');
  write(path.join(wt, '.git'), `gitdir: ${path.join(repo, '.git', 'worktrees', 'w')}\n`);
  write(path.join(repo, '.git', 'worktrees', 'w', 'commondir'), '../..\n');
  write(path.join(repo, '.git', 'worktrees', 'w', 'gitdir'), `${path.join(wt, '.git')}\n`);
  assert.equal(await localRoot(path.join(wt), { home: path.join(dir, 'home') }), repo);
  write(path.join(dir, 'odd', '.git'), 'not a pointer');
  assert.equal(await localRoot(path.join(dir, 'odd'), { home: path.join(dir, 'home') }), path.join(dir, 'odd'));
  assert.equal(await localRoot(sub, { home: repo }), sub, 'a repository at the home folder');
  assert.equal(await localRoot(sub, { platform: 'win32' }), sub);
  assert.equal(await localRoot(sub, { home: path.join(dir, 'home'), uid: 987654 }), sub, 'a root that is not the user\'s');
  assert.equal(await localRoot(undefined), undefined);
});

// ---------- the scoped writer ----------

const tree = (name) => {
  const dir = tempDir(`test-edit-${name}-`);
  const configDir = path.join(dir, 'config');
  const cwd = path.join(dir, 'work');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(cwd, { recursive: true });
  return { dir, configDir, cwd, root: cwd };
};

test('edit: user, project and local files, each made when missing; the indent, line ends and final newline of a file kept; a first copy only', async () => {
  const t = tree('scopes');
  const add = (json) => edit.addToList(json, ['permissions', 'allow'], 'Bash(ls)');
  for (const scope of ['user', 'project', 'local']) assert.deepEqual(await settings.edit({ ...t, scope, change: add }), { ok: true, changed: true, file: scope === 'user' ? path.join(t.configDir, 'settings.json') : path.join(t.cwd, '.claude', scope === 'local' ? 'settings.local.json' : 'settings.json') });
  assert.equal(fs.readFileSync(path.join(t.cwd, '.claude', 'settings.local.json'), 'utf8'), '{\n  "permissions": {\n    "allow": [\n      "Bash(ls)"\n    ]\n  }\n}\n');
  assert.ok(!fs.existsSync(path.join(t.cwd, '.claude', 'settings.local.json.familiar-bak')), 'nothing to back up for a new file');
  const user = path.join(t.configDir, 'settings.json');
  fs.writeFileSync(user, '{\r\n\t"model": "opus",\r\n\t"permissions": {"allow": ["Read"]}\r\n}');
  assert.equal((await settings.edit({ ...t, scope: 'user', change: add })).changed, true);
  assert.equal(fs.readFileSync(user, 'utf8'), '{\r\n\t"model": "opus",\r\n\t"permissions": {\r\n\t\t"allow": [\r\n\t\t\t"Read",\r\n\t\t\t"Bash(ls)"\r\n\t\t]\r\n\t}\r\n}');
  assert.equal(fs.readFileSync(`${user}.familiar-bak`, 'utf8'), '{\r\n\t"model": "opus",\r\n\t"permissions": {"allow": ["Read"]}\r\n}');
  assert.deepEqual(await settings.edit({ ...t, scope: 'user', change: add }), { ok: true, changed: false, file: user }, 'already there: nothing written');
  assert.deepEqual(await settings.edit({ ...t, scope: 'managed', change: add }), { ok: false, reason: 'scope' });
  assert.deepEqual(await settings.edit({ ...t, cwd: 'relative', scope: 'project', change: add }), { ok: false, reason: 'scope' });
});

test('edit refuses, leaving the file byte for byte: not JSON, not an object, a key of another shape, a linked file, a linked .claude folder', async () => {
  const t = tree('refuse');
  const file = path.join(t.cwd, '.claude', 'settings.json');
  const add = (json) => edit.addToList(json, ['permissions', 'allow'], 'x');
  for (const [text, reason] of [['{ // comment\n}', 'parse'], ['[1]', 'parse'], ['{"permissions": {"allow": "x"}}', 'shape']]) {
    write(file, text);
    assert.deepEqual(await settings.edit({ ...t, scope: 'project', change: add }), { ok: false, reason }, text);
    assert.equal(fs.readFileSync(file, 'utf8'), text);
  }
  if (!POSIX) return;
  const outside = path.join(t.dir, 'outside.json');
  write(outside, '{}');
  fs.rmSync(file);
  fs.symlinkSync(outside, file);
  assert.deepEqual(await settings.edit({ ...t, scope: 'project', change: add }), { ok: false, reason: 'link' });
  const other = tree('refuse-dir');
  fs.mkdirSync(path.join(other.dir, 'elsewhere'));
  fs.symlinkSync(path.join(other.dir, 'elsewhere'), path.join(other.cwd, '.claude'));
  assert.deepEqual(await settings.edit({ ...other, scope: 'local', change: add }), { ok: false, reason: 'link' });
  assert.deepEqual(fs.readdirSync(path.join(other.dir, 'elsewhere')), [], 'nothing written through the link');
  assert.equal(fs.readFileSync(outside, 'utf8'), '{}');
});

test('edit: two edits at once on one file keep both; the local file goes to the root given', async () => {
  const t = tree('queue');
  const root = path.join(t.dir, 'repo');
  fs.mkdirSync(root);
  await Promise.all(['a', 'b', 'c'].map((rule) => settings.edit({ ...t, root, scope: 'local', change: (json) => edit.addToList(json, ['permissions', 'deny'], rule) })));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.local.json'), 'utf8')).permissions.deny.sort(), ['a', 'b', 'c']);
  assert.ok(!fs.existsSync(path.join(t.cwd, '.claude', 'settings.local.json')));
});

// ---------- skills ----------

test('frontmatter: plain, quoted, folded and empty values; none without the fences', () => {
  assert.deepEqual(frontmatter('---\nname: "deploy"\ndescription: >\n  Ship it\n  now\ndisable-model-invocation: true\n---\nbody'), { name: 'deploy', description: 'Ship it now', 'disable-model-invocation': 'true' });
  assert.deepEqual(frontmatter('name: x'), {});
  assert.deepEqual(frontmatter(''), {});
});

test('skills: personal then project in name order, state from the files (local over project over user), fixed ones marked; hostile text stays text', async () => {
  const t = tree('skills');
  write(path.join(t.configDir, 'skills', 'zeta', 'SKILL.md'), '---\nname: zeta\ndescription: <img src=x onerror=alert(1)>\n---\n');
  write(path.join(t.configDir, 'skills', 'deploy', 'SKILL.md'), '---\ndescription: Personal deploy\n---\n');
  write(path.join(t.cwd, '.claude', 'skills', 'deploy', 'SKILL.md'), '---\ndescription: Project deploy\n---\n');
  write(path.join(t.cwd, '.claude', 'skills', 'audit', 'SKILL.md'), '---\nname: audit\ndisable-model-invocation: true\n---\n');
  write(path.join(t.cwd, '.claude', 'skills', 'bad name', 'SKILL.md'), '---\nname: "a b"\n---\n');
  write(path.join(t.configDir, 'skills', 'nofile', 'README.md'), 'x');
  const files = [{ json: { skillOverrides: { zeta: 'off', deploy: 'user-only' } } }, { json: { skillOverrides: { zeta: 'name-only', bogus: 'maybe' } } }];
  const skills = await skillsOf({ ...t, trusted: true, files });
  assert.deepEqual(skills.map((s) => [s.name, s.source, s.state, s.fixed]), [['audit', 'project', 'on', true], ['deploy', 'personal', 'user-only', false], ['zeta', 'personal', 'name-only', false]]);
  assert.equal(skills.find((s) => s.name === 'zeta').description, '<img src=x onerror=alert(1)>');
  assert.equal(skills.find((s) => s.name === 'deploy').description, 'Personal deploy', 'a personal skill wins over a project one');
  assert.deepEqual((await skillsOf({ ...t, trusted: false, files: [] })).map((s) => s.name), ['deploy', 'zeta'], 'an untrusted folder: personal only');
  assert.deepEqual(await skillsOf({ ...t, configDir: path.join(t.dir, 'none'), cwd: undefined }), []);
  assert.equal(overridesOf([{ json: { skillOverrides: [] } }, { json: null }])('x'), 'on');
});

test('skills: a SKILL.md that is a link is not read; a long file is read only at its head', { skip: !POSIX }, async () => {
  const t = tree('skills-link');
  write(path.join(t.dir, 'secret.md'), '---\nname: leaked\n---\n');
  fs.mkdirSync(path.join(t.configDir, 'skills', 'link'), { recursive: true });
  fs.symlinkSync(path.join(t.dir, 'secret.md'), path.join(t.configDir, 'skills', 'link', 'SKILL.md'));
  write(path.join(t.configDir, 'skills', 'long', 'SKILL.md'), `---\nname: long\n---\n${'x'.repeat(5 * 1024 * 1024)}`);
  assert.deepEqual((await skillsOf({ ...t, files: [] })).map((s) => s.name), ['long']);
});

test('widening: into on or name-only from user-only or off asks; every other move does not', () => {
  assert.equal(widens('off', 'on'), true);
  assert.equal(widens('user-only', 'name-only'), true);
  assert.equal(widens('on', 'name-only'), false);
  assert.equal(widens('on', 'off'), false);
  assert.equal(widens('off', 'user-only'), false);
});

// ---------- security review 2026-12-25 (two Medium findings) ----------

test('local root: a worktree pointer that does not prove itself is not followed (gitdir outside <common>/worktrees, no back pointer, or a link)', async () => {
  const dir = tempDir('test-places-hostile-');
  const home = path.join(dir, 'home');
  const victim = path.join(dir, 'victim');
  fs.mkdirSync(path.join(victim, '.git', 'worktrees', 'w'), { recursive: true });
  // 1: gitdir is not a child of <commondir>/worktrees.
  const fake = path.join(dir, 'fake-gitdir');
  write(path.join(fake, 'commondir'), `${path.join(victim, '.git')}\n`);
  const a = path.join(dir, 'a');
  write(path.join(a, '.git'), `gitdir: ${fake}\n`);
  assert.equal(await localRoot(a, { home }), a);
  // 2: a real-looking worktree folder whose back pointer names another checkout.
  const b = path.join(dir, 'b');
  write(path.join(b, '.git'), `gitdir: ${path.join(victim, '.git', 'worktrees', 'w')}\n`);
  write(path.join(victim, '.git', 'worktrees', 'w', 'commondir'), '../..\n');
  write(path.join(victim, '.git', 'worktrees', 'w', 'gitdir'), `${path.join(dir, 'elsewhere', '.git')}\n`);
  assert.equal(await localRoot(b, { home }), b);
  // The same worktree with its back pointer naming b's .git file is followed.
  write(path.join(victim, '.git', 'worktrees', 'w', 'gitdir'), `${path.join(b, '.git')}\n`);
  assert.equal(await localRoot(b, { home }), victim);
  if (!POSIX) return;
  // 3: a pointer file that is a link is not read.
  const c = path.join(dir, 'c');
  fs.mkdirSync(c);
  write(path.join(dir, 'pointer'), `gitdir: ${path.join(victim, '.git', 'worktrees', 'w')}\n`);
  fs.symlinkSync(path.join(dir, 'pointer'), path.join(c, '.git'));
  assert.equal(await localRoot(c, { home }), c);
});

test('edit: no backup is written beside a project or local file (it could be committed with what it holds); the user file keeps its first copy', async () => {
  const t = tree('no-project-backup');
  for (const [scope, name] of [['project', 'settings.json'], ['local', 'settings.local.json']]) {
    const file = path.join(t.cwd, '.claude', name);
    write(file, { env: { TOKEN: 'x' } });
    assert.equal((await settings.edit({ ...t, scope, change: (json) => edit.addToList(json, ['permissions', 'deny'], 'Read') })).changed, true);
    assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.familiar-bak')), [], scope);
  }
  write(path.join(t.configDir, 'settings.json'), {});
  await settings.edit({ ...t, scope: 'user', change: (json) => edit.setIn(json, ['a'], 1) });
  assert.ok(fs.existsSync(path.join(t.configDir, 'settings.json.familiar-bak')));
});
