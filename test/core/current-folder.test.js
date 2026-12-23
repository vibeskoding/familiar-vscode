'use strict';
// The folder a session works in now, from the end of its transcript: the newest record that names one, not a sub-agent's, never a `cwd` inside a tool's
// input, records longer than the first window, a half-written last line, Unicode, and what reads as nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { currentFolder, folderOf, FIRST_BYTES } = require('../../src/core/current-folder');
const { tempDir, cleanup, writeJsonl } = require('./helpers');

test.after(cleanup);

/** A folder as this platform writes it: Windows paths carry a drive, without which they are refused. */
const abs = (p) => path.resolve(p);
const at = (s) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const rec = (cwd, s, extra = {}) => ({ type: 'assistant', timestamp: at(s), message: { role: 'assistant', content: [] }, ...extra, cwd });
function file(lines) {
  const f = path.join(tempDir('test-cur-'), 's.jsonl');
  writeJsonl(f, lines);
  return f;
}

test('the newest record with a folder wins: the session started in one folder and moved into another', async () => {
  const f = file([rec(abs('/w/vibeskoding'), 1), rec(abs('/w/vibeskoding/familiar-vscode'), 2), { type: 'summary' }]);
  assert.deepEqual(await currentFolder(f), { cwd: abs('/w/vibeskoding/familiar-vscode'), at: Date.parse(at(2)) });
});

test('a sub-agent record, a relative folder and a cwd inside a tool input do not count', async () => {
  const tool = { type: 'assistant', timestamp: at(4), message: { role: 'assistant', content: [{ type: 'tool_use', name: 'x', input: { cwd: abs('/evil') } }] } };
  const f = file([rec(abs('/a'), 1), rec(abs('/side'), 2, { isSidechain: true }), rec('relative/dir', 3), tool]);
  assert.equal((await currentFolder(f)).cwd, abs('/a'));
});

test('records longer than the first window: the folder is found before them and inside them; a half-written last line is skipped', async () => {
  const big = 'x'.repeat(FIRST_BYTES * 3);
  assert.equal((await currentFolder(file([rec(abs('/early'), 1), { type: 'user', message: { content: big } }]))).cwd, abs('/early'));
  assert.equal((await currentFolder(file([rec(abs('/early'), 1), rec(abs('/big'), 2, { note: big })]))).cwd, abs('/big'), 'the folder sits at the end of a long record');
  const f = file([rec(abs('/whole'), 1)]);
  fs.appendFileSync(f, '{"type":"assistant","cwd":"/half');
  assert.equal((await currentFolder(f)).cwd, abs('/whole'));
});

test('Unicode folders; no folder, an empty file and a missing file read as nothing', async () => {
  assert.equal((await currentFolder(file([rec(abs('/w/日本語 ü'), 1)]))).cwd, abs('/w/日本語 ü'));
  assert.equal(await currentFolder(file([{ type: 'summary' }])), undefined);
  assert.equal(await currentFolder(file([])), undefined);
  assert.equal(await currentFolder(path.join(tempDir('test-cur-gone-'), 'no.jsonl')), undefined);
});

test('folderOf: the transcript\'s folder when known, else the job\'s', () => {
  assert.equal(folderOf({ current: '/now', state: { cwd: '/job' } }), '/now');
  assert.equal(folderOf({ state: { cwd: '/job' } }), '/job');
  assert.equal(folderOf({ state: {} }), undefined);
});
