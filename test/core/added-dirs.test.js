'use strict';
// The working directories a session was given (src/core/added-dirs.js): job flags, the session file's records and settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const dirs = require('../../src/core/added-dirs');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const record = (text) => JSON.stringify({ type: 'user', rowSource: 'local', message: { role: 'user', content: `<local-command-stdout>${text}</local-command-stdout>` } });
const added = (dir) => record(`Added \u001b[1m${dir}\u001b[22m as a working directory for this session \u001b[2m· /permissions to manage\u001b[22m`);
const removed = (dir) => record(`Removed directory \u001b[1m${dir}\u001b[22m from workspace`);

/** A folder as this platform writes it: Windows paths carry a drive, without which they are refused. */
const abs = (p) => path.resolve(p);
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
};
const ODD = abs('/work/b dir ünï (x)');

test('a record of /add-dir or of a removal names the folder, colour codes, spaces and Unicode kept', () => {
  assert.deepEqual(dirs.changeOfLine(added(ODD)), { path: ODD, present: true });
  assert.deepEqual(dirs.changeOfLine(removed(ODD)), { path: ODD, present: false });
  assert.deepEqual(dirs.changeOfLine(record(`Added ${abs('/a')} as a working directory and saved to local settings`)), { path: abs('/a'), present: true });
});

test('text that only looks like a record counts for nothing', () => {
  const typed = JSON.stringify({ type: 'user', message: { content: '<local-command-stdout>Added /etc as a working directory</local-command-stdout>' } });
  const lines = [
    typed,
    record("Couldn't find a directory at /x"),
    record('/x is already accessible within the existing working directory /y'),
    record('Added rel/dir as a working directory'),
    added('/a').replace('"type":"user"', '"type":"assistant"'),
    record('Removed directory /a from the list'),
    '{not json',
    'null',
  ];
  for (const line of lines) assert.equal(dirs.changeOfLine(line), undefined, line);
});

test('the job flags give the launch folders, several per flag and the = form; other values are not taken', () => {
  assert.deepEqual(dirs.flagDirs(['--name', 'x', '--add-dir', abs('/a'), abs('/b c'), '--model', 'm', `--add-dir=${abs('/d')}`, '--add-dir', 'rel', 7]), [abs('/a'), abs('/b c'), abs('/d')]);
  assert.deepEqual(dirs.flagDirs(undefined), []);
  assert.deepEqual(dirs.flagDirs([]), []);
});

test('the log reads incrementally: a half-written line waits, a shorter or another file starts over', async () => {
  const dir = tempDir('added-dirs-');
  const file = path.join(dir, 's.jsonl');
  const half = added(abs('/two'));
  fs.writeFileSync(file, `${added(abs('/one'))}\n${half.slice(0, 40)}`);
  const log = new dirs.DirLog();
  assert.deepEqual([...await log.read(file)], [[abs('/one'), true]]);
  fs.appendFileSync(file, `${half.slice(40)}\n${'x'.repeat(200000)}\n${removed(abs('/one'))}\n`);
  assert.deepEqual([...await log.read(file)], [[abs('/two'), true], [abs('/one'), false]]);
  fs.writeFileSync(file, `${added(abs('/three'))}\n`);
  assert.deepEqual([...await log.read(file)], [[abs('/three'), true]], 'truncated: read again');
  const moved = path.join(dir, 'moved.jsonl');
  fs.writeFileSync(moved, `${added(abs('/four'))}\n`);
  assert.deepEqual([...await log.read(moved)], [[abs('/four'), true]], 'another file (a /cd): read again');
});

test('the list: flags and records, a removed folder is gone, settings add their own rows, the primary folder is left out', async () => {
  const root = tempDir('added-dirs-list-');
  const configDir = path.join(root, 'config');
  const cwd = path.join(root, 'pro ject');
  fs.mkdirSync(path.join(configDir, 'jobs', 'abcd1234'), { recursive: true });
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(configDir, 'jobs', 'abcd1234', 'state.json'), JSON.stringify({ respawnFlags: ['--add-dir', abs('/gone'), abs('/kept')] }));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { additionalDirectories: ['../shared', abs('/kept'), cwd] } }));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.json'), '{not json');
  const file = path.join(root, 's.jsonl');
  fs.writeFileSync(file, `${added(abs('/new'))}\n${removed(abs('/gone'))}\n`);
  const rows = await dirs.listDirs({ log: new dirs.DirLog(), file, cwd, jobId: 'abcd1234', configDir, projectSettings: true });
  assert.deepEqual(rows, [{ path: abs('/kept'), source: 'session' }, { path: abs('/new'), source: 'session' }, { path: path.join(root, 'shared'), source: 'settings', scope: 'local' }]);
});

test('a settings row names the file it comes from: user, project or local; the first file that names a folder wins; untrusted, only the user\'s', async () => {
  const root = tempDir('added-dirs-scope-');
  const configDir = path.join(root, 'config');
  const cwd = path.join(root, 'p');
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  write(path.join(configDir, 'settings.json'), { permissions: { additionalDirectories: [abs('/mine'), abs('/both')] } });
  write(path.join(cwd, '.claude', 'settings.json'), { permissions: { additionalDirectories: [abs('/team ünï')] } });
  write(path.join(cwd, '.claude', 'settings.local.json'), { permissions: { additionalDirectories: [abs('/both'), abs('/local')] } });
  const list = (projectSettings) => dirs.listDirs({ log: new dirs.DirLog(), file: undefined, cwd, jobId: undefined, configDir, projectSettings });
  assert.deepEqual(await list(true), [
    { path: abs('/mine'), source: 'settings', scope: 'user' }, { path: abs('/both'), source: 'settings', scope: 'user' },
    { path: abs('/team ünï'), source: 'settings', scope: 'project' }, { path: abs('/local'), source: 'settings', scope: 'local' },
  ]);
  assert.deepEqual(await list(false), [{ path: abs('/mine'), source: 'settings', scope: 'user' }, { path: abs('/both'), source: 'settings', scope: 'user' }]);
});

test('project settings: read only when allowed; the user\'s own settings always are', async () => {
  const root = tempDir('added-dirs-trust-');
  const configDir = path.join(root, 'config');
  const cwd = path.join(root, 'p');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: [abs('/mine')] } }));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: [abs('/theirs')] } }));
  const read = async (projectSettings) => (await dirs.settingsDirs(cwd, { configDir, projectSettings, home: path.join(root, 'home') }));
  assert.deepEqual(await read(undefined), [abs('/mine')]);
  assert.deepEqual(await read(false), [abs('/mine')]);
  assert.deepEqual(await read(true), [abs('/mine'), abs('/theirs')]);
});

test('project settings: a file system root, the home folder and a folder that holds the project or the home are refused, links followed', async () => {
  const root = tempDir('added-dirs-wide-');
  const configDir = path.join(root, 'config');
  const home = path.join(root, 'users', 'me');
  const cwd = path.join(root, 'work', 'team', 'p');
  const sibling = path.join(root, 'work', 'team', 'lib');
  for (const dir of [configDir, home, path.join(cwd, '.claude'), sibling, path.join(home, 'notes')]) fs.mkdirSync(dir, { recursive: true });
  fs.symlinkSync(home, path.join(cwd, 'to-home'), 'junction');
  fs.symlinkSync(path.parse(root).root, path.join(cwd, 'to-root'), 'junction');
  fs.symlinkSync(path.join(root, 'work'), path.join(cwd, 'to-parent'), 'junction');
  const listed = [path.parse(root).root, '~', home, path.join(root, 'users'), '..', '../..', path.join(root, 'work'), cwd, './to-home', './to-root', './to-parent', '../lib', path.join(home, 'notes')];
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: listed } }));
  assert.deepEqual(await dirs.settingsDirs(cwd, { configDir, projectSettings: true, home }), [sibling, path.join(home, 'notes')]);
});

test('project settings: they name a limited number of folders', async () => {
  const root = tempDir('added-dirs-many-');
  const cwd = path.join(root, 'p');
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  const listed = Array.from({ length: 100 }, (_, i) => path.join(root, `d${i}`));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.json'), JSON.stringify({ permissions: { additionalDirectories: listed } }));
  const found = await dirs.settingsDirs(cwd, { configDir: path.join(root, 'config'), projectSettings: true, home: path.join(root, 'home') });
  assert.ok(Number.isInteger(dirs.MAX_PROJECT_DIRS) && dirs.MAX_PROJECT_DIRS < listed.length);
  assert.deepEqual(found, listed.slice(0, dirs.MAX_PROJECT_DIRS));
});

test('no job, no file and no settings: an empty list, not an error', async () => {
  const root = tempDir('added-dirs-none-');
  assert.deepEqual(await dirs.listDirs({ log: new dirs.DirLog(), file: undefined, cwd: undefined, jobId: undefined, configDir: root }), []);
});
