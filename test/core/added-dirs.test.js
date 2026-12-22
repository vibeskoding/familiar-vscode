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

const ODD = '/work/b dir ünï (x)';

test('a record of /add-dir or of a removal names the folder, colour codes, spaces and Unicode kept', () => {
  assert.deepEqual(dirs.changeOfLine(added(ODD)), { path: ODD, present: true });
  assert.deepEqual(dirs.changeOfLine(removed(ODD)), { path: ODD, present: false });
  assert.deepEqual(dirs.changeOfLine(record('Added /a as a working directory and saved to local settings')), { path: '/a', present: true });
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
  assert.deepEqual(dirs.flagDirs(['--name', 'x', '--add-dir', '/a', '/b c', '--model', 'm', '--add-dir=/d', '--add-dir', 'rel', 7]), ['/a', '/b c', '/d']);
  assert.deepEqual(dirs.flagDirs(undefined), []);
  assert.deepEqual(dirs.flagDirs([]), []);
});

test('the log reads incrementally: a half-written line waits, a shorter or another file starts over', async () => {
  const dir = tempDir('added-dirs-');
  const file = path.join(dir, 's.jsonl');
  const half = added('/two');
  fs.writeFileSync(file, `${added('/one')}\n${half.slice(0, 40)}`);
  const log = new dirs.DirLog();
  assert.deepEqual([...await log.read(file)], [['/one', true]]);
  fs.appendFileSync(file, `${half.slice(40)}\n${'x'.repeat(200000)}\n${removed('/one')}\n`);
  assert.deepEqual([...await log.read(file)], [['/two', true], ['/one', false]]);
  fs.writeFileSync(file, `${added('/three')}\n`);
  assert.deepEqual([...await log.read(file)], [['/three', true]], 'truncated: read again');
  const moved = path.join(dir, 'moved.jsonl');
  fs.writeFileSync(moved, `${added('/four')}\n`);
  assert.deepEqual([...await log.read(moved)], [['/four', true]], 'another file (a /cd): read again');
});

test('the list: flags and records, a removed folder is gone, settings add their own rows, the primary folder is left out', async () => {
  const root = tempDir('added-dirs-list-');
  const configDir = path.join(root, 'config');
  const cwd = path.join(root, 'pro ject');
  fs.mkdirSync(path.join(configDir, 'jobs', 'abcd1234'), { recursive: true });
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(configDir, 'jobs', 'abcd1234', 'state.json'), JSON.stringify({ respawnFlags: ['--add-dir', '/gone', '/kept'] }));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { additionalDirectories: ['../shared', '/kept', cwd] } }));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.json'), '{not json');
  const file = path.join(root, 's.jsonl');
  fs.writeFileSync(file, `${added('/new')}\n${removed('/gone')}\n`);
  const rows = await dirs.listDirs({ log: new dirs.DirLog(), file, cwd, jobId: 'abcd1234', configDir });
  assert.deepEqual(rows, [{ path: '/kept', source: 'session' }, { path: '/new', source: 'session' }, { path: path.join(root, 'shared'), source: 'settings' }]);
});

test('no job, no file and no settings: an empty list, not an error', async () => {
  const root = tempDir('added-dirs-none-');
  assert.deepEqual(await dirs.listDirs({ log: new dirs.DirLog(), file: undefined, cwd: undefined, jobId: undefined, configDir: root }), []);
});
