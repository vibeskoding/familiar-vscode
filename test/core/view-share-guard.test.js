'use strict';
// Security review 2026-12-25: a folder or pointer that leads to a network share is never asked about (on Windows the look itself sends the user's
// credentials to the share's host). The skills folder is checked before it is listed; a worktree's common folder before the root under it is looked
// at. Windows path rules on a fake file system that records every call.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { skillsOf } = require('../../src/core/skill-list');
const { localRoot } = require('../../src/core/settings-places');

const w = path.win32;
const SHARE = /^\\\\host\\/i;

/** A fake fs: `links` maps a path to its link target, `dirs` and `files` exist; every call is recorded; a call on the share fails the test. */
function fakeFs({ links = {}, dirs = [], files = {} }) {
  const calls = [];
  const touch = (op, p) => {
    calls.push([op, p]);
    if (SHARE.test(p)) throw new Error(`${op} reached the share: ${p}`);
  };
  const stat = (p) => {
    if (links[p]) return { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false };
    if (dirs.includes(p) || /^[A-Z]:\\$/.test(p)) return { isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false, uid: 0 };
    if (files[p] !== undefined) return { isSymbolicLink: () => false, isDirectory: () => false, isFile: () => true, uid: 0 };
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  };
  return {
    calls,
    promises: {
      lstat: async (p) => { touch('lstat', p); return stat(p); },
      stat: async (p) => { touch('stat', p); return stat(p); },
      readlink: async (p) => { touch('readlink', p); return links[p]; },
      realpath: async (p) => { touch('realpath', p); return p; },
      readdir: async (p) => { touch('readdir', p); return []; },
      open: async (p) => { touch('open', p); throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
    },
  };
}

test('skills: a skills folder that is a link to a share is not listed or looked into', async () => {
  const configDir = 'C:\\Users\\me\\.claude';
  const fsApi = fakeFs({ dirs: ['C:\\Users', 'C:\\Users\\me', configDir], links: { 'C:\\Users\\me\\.claude\\skills': '\\\\host\\share\\skills' } });
  const skills = await skillsOf({ configDir, files: [], fsApi, p: w, home: 'C:\\Users\\me' });
  assert.deepEqual(skills, []);
  assert.ok(!fsApi.calls.some(([op]) => op === 'readdir'), JSON.stringify(fsApi.calls));
});

test('local root: a worktree whose common folder is on a share is not followed there', async () => {
  const cwd = '/home/me/wt';
  const fsApi = fakeFs({});
  const p = path.posix;
  const share = '//host/share/repo/.git';
  const reads = { '/home/me/wt/.git': `gitdir: ${share}/worktrees/w`, [`${share}/worktrees/w/commondir`]: '..\n', [`${share}/worktrees/w/gitdir`]: '/home/me/wt/.git' };
  // The pointer of the worktree names a share: nothing on it is asked about, and the folder itself is the answer.
  fsApi.promises.lstat = async (f) => { fsApi.calls.push(['lstat', f]); if (f.startsWith('//')) throw new Error(`reached ${f}`); if (f === '/home/me/wt/.git') return { isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }; throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); };
  const root = await localRoot(cwd, { fsApi, p, home: '/home/me', platform: 'linux', read: async (f) => { if (f.startsWith('//')) throw new Error(`read ${f}`); return reads[f]; } });
  assert.equal(root, cwd);
  assert.ok(!fsApi.calls.some(([, f]) => f.startsWith('//')));
});
