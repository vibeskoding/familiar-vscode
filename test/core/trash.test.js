'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const trash = require('../../src/core/trash');
const model = require('../../src/core/model');
const h = require('./helpers');

test.after(h.cleanup);

const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';
const OTHER = '7c2d9e10-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
const NOW = Date.UTC(2026, 11, 19, 3, 54, 7, 123);
const MARKER = 'PROVIDER-ENV-MARKER';
const never = () => false;

/** A fake config folder with one full session: transcript, session folder, two jobs, session-env, and unrelated files. */
function fixture({ cwd = path.join(h.REPO, 'work', 'repo') } = {}) {
  const cfg = h.tempDir();
  const enc = model.encodeProjectDir(cwd);
  const put = (rel, body) => {
    const file = path.join(cfg, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return file;
  };
  const files = {
    transcript: put(`projects/${enc}/${SID}.jsonl`, `${JSON.stringify(h.user('hello', { cwd }))}\n`),
    sub: put(`projects/${enc}/${SID}/subagents/a.jsonl`, 'subagent'),
    result: put(`projects/${enc}/${SID}/tool-results/r.txt`, '0123456789'),
    jobA: put('jobs/99ee0aa8/state.json', JSON.stringify({ sessionId: SID, state: 'done', providerEnv: { KEY: MARKER } })),
    jobB: put('jobs/aabbccdd/state.json', JSON.stringify({ resumeSessionId: SID, state: 'done' })),
    jobOther: put('jobs/11223344/state.json', JSON.stringify({ sessionId: OTHER, resumeSessionId: OTHER })),
    jobBroken: put('jobs/deadbeef/state.json', '{broken'),
    jobBig: put('jobs/cafebabe/state.json', JSON.stringify({ sessionId: SID, pad: 'x'.repeat(1024 * 1024 + 10) })),
    draft: put('jobs/.draft-1/state.json', JSON.stringify({ sessionId: SID })),
    pins: put('jobs/pins.json', '[]'),
    env: put(`session-env/${SID}/hook.sh`, 'echo'),
    otherTranscript: put(`projects/${enc}/${OTHER}.jsonl`, 'other session'),
    otherEnv: put(`session-env/${OTHER}/x`, 'x'),
    settings: put('settings.json', '{}'),
  };
  return { cfg, cwd, enc, files };
}

/** Every file below `dir` as relative paths, sorted. */
function tree(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(path.relative(dir, p).split(path.sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

const plan = (f, extra = {}) => trash.planDelete({ configDir: f.cfg, sessionId: SID, cwd: f.cwd, ...extra });

test('planDelete: transcript, session folder, matching jobs and session-env; nothing else; touches nothing', async () => {
  const f = fixture();
  const before = tree(f.cfg);
  const p = await plan(f);
  assert.equal(p.sessionId, SID);
  assert.equal(p.cwd, f.cwd);
  assert.equal(p.trashRoot, path.join(f.cfg, 'trash'));
  assert.deepEqual(p.items.map((i) => [i.kind, i.rel]), [
    ['transcript', `projects/${f.enc}/${SID}.jsonl`],
    ['sessionDir', `projects/${f.enc}/${SID}`],
    ['job', 'jobs/99ee0aa8'],
    ['job', 'jobs/aabbccdd'],
    ['sessionEnv', `session-env/${SID}`],
  ]);
  const byKind = Object.fromEntries(p.items.filter((i) => i.kind !== 'job').map((i) => [i.kind, i]));
  assert.equal(byKind.transcript.from, f.files.transcript);
  assert.equal(byKind.transcript.files, 1);
  assert.equal(byKind.transcript.bytes, fs.statSync(f.files.transcript).size);
  assert.equal(byKind.sessionDir.files, 2);
  assert.equal(byKind.sessionDir.bytes, 'subagent'.length + 10);
  assert.equal(byKind.sessionEnv.files, 1);
  assert.deepEqual(p.items.filter((i) => i.kind === 'job').map((i) => i.rel).sort(), ['jobs/99ee0aa8', 'jobs/aabbccdd']);
  assert.deepEqual(tree(f.cfg), before, 'a dry run changes nothing');
  assert.ok(!JSON.stringify(p).includes(MARKER), 'no provider env in the plan');
});

test('planDelete: explicit job ids are added once, only when they exist; other sessions\' jobs are not taken', async () => {
  const f = fixture();
  const p = await plan(f, { jobIds: ['11223344', '99ee0aa8', 'ffffffff'] });
  const jobs = p.items.filter((i) => i.kind === 'job').map((i) => i.rel.split('/')[1]).sort();
  assert.deepEqual(jobs, ['11223344', '99ee0aa8', 'aabbccdd']);
  const none = await trash.planDelete({ configDir: f.cfg, sessionId: '99999999-9999-4999-8999-999999999999', cwd: f.cwd });
  assert.deepEqual(none.items, []);
  const upper = await trash.planDelete({ configDir: f.cfg, sessionId: SID.toUpperCase(), cwd: f.cwd });
  assert.ok(upper.items.some((i) => i.kind === 'job'), 'job matching ignores the case of the id');
});

test('planDelete: invalid input throws', async () => {
  const f = fixture();
  for (const bad of [{ sessionId: '../x' }, { sessionId: undefined }, { sessionId: `${SID}/..` }, { cwd: 'relative' }, { cwd: '' }, { cwd: `${f.cwd}\0` }, { jobIds: ['zz'] }, { jobIds: ['../x'] }, { jobIds: 'abc' }, { jobIds: [5] }, { configDir: 'rel' }, { configDir: undefined }]) {
    await assert.rejects(trash.planDelete({ configDir: f.cfg, sessionId: SID, cwd: f.cwd, ...bad }), Error, JSON.stringify(bad));
  }
  await assert.rejects(trash.planDelete({ configDir: path.join(f.cfg, 'missing'), sessionId: SID, cwd: f.cwd }), { code: 'ENOENT' });
});

test('executeDelete: refuses while running, before touching anything', async () => {
  const f = fixture();
  const p = await plan(f);
  const before = tree(f.cfg);
  await assert.rejects(trash.executeDelete(p, { isRunning: () => true }), { code: 'ERUNNING' });
  await assert.rejects(trash.executeDelete(p, { isRunning: async () => true }), { code: 'ERUNNING' });
  await assert.rejects(trash.executeDelete(p, {}), TypeError);
  await assert.rejects(trash.executeDelete(p), TypeError);
  assert.deepEqual(tree(f.cfg), before);
  assert.equal(fs.existsSync(path.join(f.cfg, 'trash')), false, 'no trash folder was created');
});

test('executeDelete and restore round trip: items move under their rel path, manifest is written, restore puts everything back', async () => {
  const f = fixture();
  const before = tree(f.cfg);
  const contents = Object.fromEntries(Object.entries(f.files).map(([k, v]) => [k, fs.readFileSync(v, 'utf8')]));
  const p = await plan(f);
  const { trashDir, manifest } = await trash.executeDelete(p, { now: NOW, isRunning: async () => false, title: '日本語 ü 😀 title' });
  assert.equal(path.basename(trashDir), 'familiar-20261219T035407Z');
  assert.equal(path.dirname(trashDir), path.join(f.cfg, 'trash'));
  assert.deepEqual(manifest, {
    version: 1, tool: 'familiar', createdAt: '2026-12-19T03:54:07.123Z', sessionId: SID, cwd: f.cwd, title: '日本語 ü 😀 title',
    items: p.items.map((i) => ({ kind: i.kind, rel: i.rel })),
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(trashDir, 'manifest.json'), 'utf8')), manifest);
  assert.equal(fs.existsSync(f.files.transcript), false);
  assert.equal(fs.existsSync(path.dirname(f.files.jobA)), false);
  assert.equal(fs.readFileSync(path.join(trashDir, 'projects', f.enc, `${SID}.jsonl`), 'utf8'), contents.transcript);
  assert.equal(fs.readFileSync(path.join(trashDir, 'jobs', '99ee0aa8', 'state.json'), 'utf8'), contents.jobA);
  for (const keep of ['jobOther', 'jobBroken', 'jobBig', 'draft', 'pins', 'otherTranscript', 'otherEnv', 'settings']) assert.equal(fs.existsSync(f.files[keep]), true, `${keep} stays`);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(trashDir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(trashDir, 'manifest.json')).mode & 0o777, 0o600);
  }
  assert.equal(fs.existsSync(path.join(trashDir, 'manifest.json.tmp')), false, 'manifest written atomically');

  const entries = await trash.listTrash({ configDir: f.cfg });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].dir, trashDir);
  assert.equal(entries[0].deletedAt, NOW);
  assert.equal(entries[0].title, '日本語 ü 😀 title');
  assert.equal(entries[0].sessionId, SID);
  assert.equal(entries[0].cwd, f.cwd);
  const result = await trash.restore(entries[0], { configDir: f.cfg });
  assert.equal(result.restored, p.items.length);
  assert.deepEqual(tree(f.cfg).filter((x) => !x.startsWith('trash/')), before.filter((x) => !x.startsWith('trash/')));
  for (const [k, v] of Object.entries(f.files)) assert.equal(fs.readFileSync(v, 'utf8'), contents[k], k);
  assert.deepEqual(await trash.listTrash({ configDir: f.cfg }), [], 'a restored entry is no longer listed');
  assert.equal(fs.existsSync(path.join(trashDir, 'restored.json')), true);
  assert.equal(fs.existsSync(path.join(trashDir, 'manifest.json')), false);
  await assert.rejects(trash.restore(trashDir, { configDir: f.cfg }), /no valid manifest/);
});

test('executeDelete: two deletes in the same second get unique folders; the title is cleaned', async () => {
  const f = fixture();
  const first = await trash.executeDelete(await plan(f), { now: NOW, isRunning: never, title: 'a\nb\u001b[0m' });
  fs.writeFileSync(f.files.transcript, 'again');
  const second = await trash.executeDelete(await plan(f), { now: NOW, isRunning: never });
  assert.equal(path.basename(first.trashDir), 'familiar-20261219T035407Z');
  assert.equal(path.basename(second.trashDir), 'familiar-20261219T035407Z-1');
  assert.equal(first.manifest.title, 'a b[0m');
  assert.equal(second.manifest.title, '');
  assert.equal((await trash.listTrash({ configDir: f.cfg })).length, 2);
});

test('executeDelete: nothing to delete, and a plan that was tampered with, are refused', async () => {
  const f = fixture();
  const p = await plan(f);
  const empty = { ...p, items: [] };
  await assert.rejects(trash.executeDelete(empty, { isRunning: never }), /Nothing to delete/);
  const outside = path.join(h.tempDir(), 'victim.txt');
  fs.writeFileSync(outside, 'keep');
  const tampered = [
    { ...p, items: [{ ...p.items[0], from: outside }] },
    { ...p, items: [{ ...p.items[0], rel: '../../victim.txt', from: outside }] },
    { ...p, items: [{ ...p.items[0], kind: 'job' }] },
    { ...p, items: [{ ...p.items[0], kind: 'nope' }] },
    { ...p, items: [{ kind: 'sessionEnv', rel: `session-env/${OTHER}`, from: path.join(f.cfg, 'session-env', OTHER) }] },
    { ...p, trashRoot: path.join(f.cfg, 'not-trash') },
    { ...p, trashRoot: 'relative/trash' },
    { ...p, sessionId: '../x' },
    { ...p, items: 'nope' },
    null,
  ];
  for (const bad of tampered) await assert.rejects(trash.executeDelete(bad, { isRunning: never }), /Invalid delete plan/);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep');
  assert.equal(fs.existsSync(f.files.transcript), true);
});

/** The trash entry directory of a delete done at `now`. */
async function deleteAt(f, now, title = 't') {
  return trash.executeDelete(await plan(f), { now, isRunning: never, title });
}

test('listTrash: newest first; foreign, invalid and oversized manifests are skipped', async () => {
  const f = fixture();
  const old = await deleteAt(f, NOW - 60000, 'older');
  fs.writeFileSync(f.files.transcript, JSON.stringify(h.user('again')));
  const newer = await deleteAt(f, NOW, 'newer');
  const root = path.join(f.cfg, 'trash');
  const good = JSON.parse(fs.readFileSync(path.join(newer.trashDir, 'manifest.json'), 'utf8'));
  const forge = (name, manifest, raw) => {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, 'manifest.json'), raw === undefined ? JSON.stringify(manifest) : raw);
  };
  forge('familiar-20261219T000001Z', { ...good, tool: 'other' });
  forge('familiar-20261219T000002Z', { ...good, version: 2 });
  forge('familiar-20261219T000003Z', { ...good, sessionId: '../x' });
  forge('familiar-20261219T000004Z', { ...good, cwd: 'relative' });
  forge('familiar-20261219T000005Z', { ...good, items: [{ kind: 'transcript', rel: '../../x' }] });
  forge('familiar-20261219T000006Z', { ...good, items: [{ kind: 'transcript', rel: '/etc/passwd' }] });
  forge('familiar-20261219T000007Z', { ...good, items: [{ kind: 'transcript', rel: 'C:\\x' }] });
  forge('familiar-20261219T000008Z', { ...good, items: [{ kind: 'job', rel: `projects/${f.enc}/x` }] });
  forge('familiar-20261219T000009Z', { ...good, items: [] });
  forge('familiar-20261219T000010Z', { ...good, createdAt: 'yesterday' });
  forge('familiar-20261219T000011Z', { ...good, title: 5 });
  forge('familiar-20261219T000012Z', undefined, '{not json');
  forge('familiar-20261219T000013Z', undefined, JSON.stringify({ ...good, pad: 'x'.repeat(1024 * 1024 + 1) }));
  forge('familiar-20261219T000014Z', { ...good, items: [{ kind: 'sessionEnv', rel: `session-env/${OTHER}` }] });
  forge('not-familiar-20261219T000015Z', good);
  forge('familiar-notatimestamp', good);
  fs.mkdirSync(path.join(root, 'familiar-20261219T000016Z'));
  fs.writeFileSync(path.join(root, 'familiar-20261219T000017Z'), 'a file, not a folder');
  const entries = await trash.listTrash({ configDir: f.cfg });
  assert.deepEqual(entries.map((e) => e.title), ['newer', 'older']);
  assert.equal(entries[0].dir, newer.trashDir);
  assert.equal(entries[1].dir, old.trashDir);
  assert.deepEqual(await trash.listTrash({ configDir: path.join(f.cfg, 'nowhere') }), []);
  await assert.rejects(trash.listTrash({ configDir: 'relative' }), /absolute/);
});

test('restore: refuses when any target exists, lists the conflicts, moves nothing, overwrites nothing', async () => {
  const f = fixture();
  const { trashDir } = await deleteAt(f, NOW);
  fs.mkdirSync(path.dirname(f.files.transcript), { recursive: true });
  fs.writeFileSync(f.files.transcript, 'NEWER FILE');
  fs.mkdirSync(path.join(f.cfg, 'jobs', '99ee0aa8'), { recursive: true });
  const trashBefore = tree(path.join(f.cfg, 'trash'));
  await assert.rejects(trash.restore(trashDir, { configDir: f.cfg }), (e) => {
    assert.equal(e.code, 'ECONFLICT');
    assert.deepEqual(e.conflicts.slice().sort(), [f.files.transcript, path.join(f.cfg, 'jobs', '99ee0aa8')].sort());
    return true;
  });
  assert.equal(fs.readFileSync(f.files.transcript, 'utf8'), 'NEWER FILE');
  assert.deepEqual(tree(path.join(f.cfg, 'trash')), trashBefore, 'nothing left the trash');
  assert.equal(fs.existsSync(path.join(f.cfg, 'session-env', SID)), false);
  assert.equal((await trash.listTrash({ configDir: f.cfg })).length, 1, 'still restorable');
});

test('restore: a tampered manifest never moves files elsewhere', async () => {
  const f = fixture();
  const { trashDir } = await deleteAt(f, NOW);
  const outside = h.tempDir();
  const victim = path.join(outside, 'victim.txt');
  fs.writeFileSync(victim, 'keep me');
  const manifestFile = path.join(trashDir, 'manifest.json');
  const good = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const tamper = [
    [{ kind: 'transcript', rel: '../../victim.txt' }],
    [{ kind: 'transcript', rel: path.relative(trashDir, victim).split(path.sep).join('/') }],
    [{ kind: 'transcript', rel: victim.split(path.sep).join('/') }],
    [{ kind: 'job', rel: 'jobs/../../x' }],
    [{ kind: 'sessionEnv', rel: 'settings.json' }],
    [{ kind: 'transcript', rel: `projects/..\\..\\x/${SID}.jsonl` }],
    [{ kind: 'transcript', rel: `projects/x\0y/${SID}.jsonl` }],
    [{ kind: 'transcript', rel: `projects/${f.enc}/${SID}.jsonl/../../../x` }],
  ];
  for (const items of tamper) {
    fs.writeFileSync(manifestFile, JSON.stringify({ ...good, items }));
    await assert.rejects(trash.restore(trashDir, { configDir: f.cfg }), /no valid manifest/, JSON.stringify(items));
  }
  assert.equal(fs.readFileSync(victim, 'utf8'), 'keep me');
  assert.deepEqual(fs.readdirSync(outside), ['victim.txt']);
  fs.writeFileSync(manifestFile, JSON.stringify(good));
  for (const bad of [path.join(f.cfg, 'projects'), path.join(f.cfg, 'trash'), path.dirname(f.cfg), 'relative', path.join(f.cfg, 'trash', 'other-name'), path.join(trashDir, 'projects'), undefined, null, {}]) {
    await assert.rejects(trash.restore(bad, { configDir: f.cfg }), Error, String(bad));
  }
  await assert.rejects(trash.restore(trashDir, { configDir: 'relative' }), /absolute/);
  const result = await trash.restore({ dir: trashDir }, { configDir: f.cfg });
  assert.equal(result.restored, good.items.length, 'the untouched manifest still restores');
});

test('restore: a trash entry whose folder was replaced by a link out of the config folder is refused', async (t) => {
  const f = fixture();
  const { trashDir } = await deleteAt(f, NOW);
  const outside = h.tempDir();
  fs.renameSync(trashDir, path.join(outside, 'real'));
  try {
    fs.symlinkSync(path.join(outside, 'real'), trashDir, 'junction');
  } catch {
    fs.renameSync(path.join(outside, 'real'), trashDir);
    t.skip('cannot create links on this system');
    return;
  }
  assert.deepEqual(await trash.listTrash({ configDir: f.cfg }), [], 'a link is not a trash folder');
  await assert.rejects(trash.restore(trashDir, { configDir: f.cfg }), Error);
  assert.equal(fs.existsSync(f.files.transcript), false, 'nothing was moved out of the linked folder');
});

test('symlinks: a link inside the session folder or as the session folder moves as itself and never touches its target', async (t) => {
  const f = fixture();
  const outside = h.tempDir();
  const victim = path.join(outside, 'victim.txt');
  fs.writeFileSync(victim, 'outside data');
  const linkPath = path.join(f.cfg, 'projects', f.enc, SID, 'escape');
  try {
    fs.symlinkSync(outside, linkPath, 'junction');
  } catch {
    t.skip('cannot create links on this system');
    return;
  }
  const p = await plan(f);
  const dir = p.items.find((i) => i.kind === 'sessionDir');
  assert.equal(dir.files, 3, 'the link counts as one entry; its target is not walked');
  const { trashDir } = await trash.executeDelete(p, { now: NOW, isRunning: never });
  assert.equal(fs.readFileSync(victim, 'utf8'), 'outside data');
  assert.deepEqual(fs.readdirSync(outside), ['victim.txt']);
  assert.equal(fs.lstatSync(path.join(trashDir, 'projects', f.enc, SID, 'escape')).isSymbolicLink(), true, 'moved as a link');
  await trash.restore(trashDir, { configDir: f.cfg });
  assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'outside data');
});

test('symlinks: the session folder itself being a link is moved as the link; a link above an item is refused', async (t) => {
  const f = fixture();
  const outside = h.tempDir();
  fs.mkdirSync(path.join(outside, 'precious'));
  fs.writeFileSync(path.join(outside, 'precious', 'data.txt'), 'precious');
  fs.rmSync(path.join(f.cfg, 'projects', f.enc, SID), { recursive: true });
  const sessionDirLink = path.join(f.cfg, 'projects', f.enc, SID);
  try {
    fs.symlinkSync(path.join(outside, 'precious'), sessionDirLink, 'junction');
  } catch {
    t.skip('cannot create links on this system');
    return;
  }
  const p = await plan(f);
  assert.equal(p.items.find((i) => i.kind === 'sessionDir').files, 1);
  const { trashDir } = await trash.executeDelete(p, { now: NOW, isRunning: never });
  assert.equal(fs.readFileSync(path.join(outside, 'precious', 'data.txt'), 'utf8'), 'precious');
  assert.equal(fs.lstatSync(path.join(trashDir, 'projects', f.enc, SID)).isSymbolicLink(), true);

  const g = fixture();
  const elsewhere = h.tempDir();
  fs.mkdirSync(path.join(elsewhere, SID));
  fs.writeFileSync(path.join(elsewhere, SID, 'x'), 'x');
  fs.rmSync(path.join(g.cfg, 'session-env'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(g.cfg, 'session-env'), 'junction');
  await assert.rejects(plan(g), { code: 'EOUTSIDE' });
  assert.equal(fs.readFileSync(path.join(elsewhere, SID, 'x'), 'utf8'), 'x');
  const linkedProjects = fixture();
  const realProjects = h.tempDir();
  fs.renameSync(path.join(linkedProjects.cfg, 'projects'), path.join(realProjects, 'projects'));
  fs.symlinkSync(path.join(realProjects, 'projects'), path.join(linkedProjects.cfg, 'projects'), 'junction');
  await assert.rejects(plan(linkedProjects), { code: 'EOUTSIDE' });
});

/** `fs.promises` where `rename` is replaced by `rename`. */
const withRename = (rename) => ({ ...fs.promises, rename });
const exdev = () => Object.assign(new Error('cross-device'), { code: 'EXDEV' });

test('EXDEV: across file systems the items are copied without following links, then the source is removed', async (t) => {
  const f = fixture();
  const outside = h.tempDir();
  fs.writeFileSync(path.join(outside, 'victim.txt'), 'outside');
  let link = false;
  try {
    fs.symlinkSync(outside, path.join(f.cfg, 'projects', f.enc, SID, 'escape'), 'junction');
    link = true;
  } catch {
    t.diagnostic('no links on this system: the link case is skipped');
  }
  const contents = Object.fromEntries(['transcript', 'sub', 'result', 'jobA', 'jobB', 'env'].map((k) => [k, fs.readFileSync(f.files[k], 'utf8')]));
  const renames = [];
  const fsp = withRename(async (from, to) => {
    if (from.endsWith('.tmp') || from.endsWith('manifest.json')) return fs.promises.rename(from, to);
    renames.push([from, to]);
    throw exdev();
  });
  const p = await plan(f);
  const { trashDir } = await trash.executeDelete(p, { now: NOW, isRunning: never, fsp });
  assert.ok(renames.length >= p.items.length, 'every item tried rename first');
  assert.equal(fs.existsSync(f.files.transcript), false);
  assert.equal(fs.existsSync(path.dirname(f.files.jobA)), false);
  assert.equal(fs.existsSync(path.join(f.cfg, 'projects', f.enc, SID)), false);
  assert.equal(fs.readFileSync(path.join(trashDir, 'projects', f.enc, `${SID}.jsonl`), 'utf8'), contents.transcript);
  assert.equal(fs.readFileSync(path.join(trashDir, 'projects', f.enc, SID, 'subagents', 'a.jsonl'), 'utf8'), contents.sub);
  assert.equal(fs.readFileSync(path.join(trashDir, 'session-env', SID, 'hook.sh'), 'utf8'), contents.env);
  if (link) {
    assert.equal(fs.lstatSync(path.join(trashDir, 'projects', f.enc, SID, 'escape')).isSymbolicLink(), true, 'copied as a link');
    assert.equal(fs.readFileSync(path.join(outside, 'victim.txt'), 'utf8'), 'outside', 'the link target is untouched');
  }
  assert.equal((await trash.listTrash({ configDir: f.cfg })).length, 1);
  await trash.restore(trashDir, { configDir: f.cfg, fsp });
  for (const k of ['transcript', 'sub', 'result', 'jobA', 'jobB', 'env']) assert.equal(fs.readFileSync(f.files[k], 'utf8'), contents[k], k);
});

test('EXDEV: a copy that fails leaves the source in place and no half-copied target', async () => {
  const f = fixture();
  const p = await plan(f);
  const fsp = { ...fs.promises, rename: async () => { throw exdev(); }, cp: async (from, to) => { fs.mkdirSync(to, { recursive: true }); throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } };
  await assert.rejects(trash.executeDelete(p, { now: NOW, isRunning: never, fsp }), (e) => e.code === 'ENOSPC' && /everything moved so far was put back/.test(e.message));
  assert.equal(fs.readFileSync(f.files.transcript, 'utf8').length > 0, true);
  assert.equal(fs.existsSync(path.join(f.cfg, 'trash', 'familiar-20261219T035407Z')), false, 'the empty trash folder was removed');
});

test('a failure part-way puts the earlier moves back and says which could not be restored', async () => {
  const f = fixture();
  const p = await plan(f);
  const failOn = path.dirname(f.files.jobB);
  const fsp = withRename(async (from, to) => {
    if (from === failOn) throw Object.assign(new Error('boom'), { code: 'EIO' });
    return fs.promises.rename(from, to);
  });
  const before = tree(f.cfg);
  await assert.rejects(trash.executeDelete(p, { now: NOW, isRunning: never, fsp }), (e) => e.code === 'EIO' && /Could not move jobs\/aabbccdd/.test(e.message) && /put back/.test(e.message) && e.stuck.length === 0);
  assert.deepEqual(tree(f.cfg), before, 'everything is where it was, no trash folder left');
  const stubborn = withRename(async (from, to) => {
    if (from === failOn) throw Object.assign(new Error('boom'), { code: 'EIO' });
    if (to === f.files.transcript) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
    return fs.promises.rename(from, to);
  });
  await assert.rejects(trash.executeDelete(p, { now: NOW, isRunning: never, fsp: stubborn }), (e) => {
    assert.deepEqual(e.stuck, [`projects/${f.enc}/${SID}.jsonl`]);
    assert.match(e.message, /could not be moved back: projects\//);
    return true;
  });
  assert.equal(fs.existsSync(path.join(f.cfg, 'trash', 'familiar-20261219T035407Z', 'projects', f.enc, `${SID}.jsonl`)), true, 'the stuck item is still reachable in the trash folder');
});

test('a manifest that cannot be written rolls the moves back', async () => {
  const f = fixture();
  const p = await plan(f);
  const fsp = { ...fs.promises, writeFile: async () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } };
  const before = tree(f.cfg);
  await assert.rejects(trash.executeDelete(p, { now: NOW, isRunning: never, fsp }), (e) => e.code === 'ENOSPC' && /manifest/.test(e.message));
  assert.deepEqual(tree(f.cfg), before);
});

test('restore: a failure part-way moves the restored items back into the trash', async () => {
  const f = fixture();
  const { trashDir } = await deleteAt(f, NOW);
  const fsp = withRename(async (from, to) => {
    if (to === path.join(f.cfg, 'jobs', 'aabbccdd')) throw Object.assign(new Error('boom'), { code: 'EIO' });
    return fs.promises.rename(from, to);
  });
  await assert.rejects(trash.restore(trashDir, { configDir: f.cfg, fsp }), (e) => e.code === 'EIO' && /put back/.test(e.message));
  assert.equal(fs.existsSync(f.files.transcript), false);
  assert.equal((await trash.listTrash({ configDir: f.cfg })).length, 1, 'still listed and restorable');
  await trash.restore(trashDir, { configDir: f.cfg });
  assert.equal(fs.existsSync(f.files.transcript), true);
});

test('restore: an item missing from the trash folder is reported before anything moves', async () => {
  const f = fixture();
  const { trashDir } = await deleteAt(f, NOW);
  fs.rmSync(path.join(trashDir, 'session-env'), { recursive: true });
  await assert.rejects(trash.restore(trashDir, { configDir: f.cfg }), { code: 'EMISSING' });
  assert.equal(fs.existsSync(f.files.transcript), false, 'nothing was moved');
});

test('formatBytes and formatPlan: short lines, the rest as "and N more"', () => {
  assert.equal(trash.formatBytes(0), '0 B');
  assert.equal(trash.formatBytes(1023), '1023 B');
  assert.equal(trash.formatBytes(1024), '1.0 KB');
  assert.equal(trash.formatBytes(1536), '1.5 KB');
  assert.equal(trash.formatBytes(Math.round(1.2 * 1024 * 1024)), '1.2 MB');
  assert.equal(trash.formatBytes(5 * 1024 ** 3), '5.0 GB');
  assert.equal(trash.formatBytes(undefined), '0 B');
  const item = (kind, bytes, files, from = '/c/x') => ({ kind, bytes, files, from, rel: 'x' });
  const p = { items: [item('transcript', Math.round(1.2 * 1024 * 1024), 1), item('sessionDir', 3 * 1024, 12), item('job', 10, 1, '/c/jobs/99ee0aa8'), item('sessionEnv', 0, 1)] };
  assert.deepEqual(trash.formatPlan(p), ['transcript · 1.2 MB', 'session folder · 12 files · 3.0 KB', 'background job 99ee0aa8 · 10 B', 'session environment · 0 B']);
  const many = { items: Array.from({ length: 20 }, () => item('job', 1, 1)) };
  const lines = trash.formatPlan(many);
  assert.equal(lines.length, 12);
  assert.equal(lines[11], 'and 9 more');
  assert.equal(trash.formatPlan(many, { maxLines: 20 }).length, 20);
  assert.equal(trash.formatPlan(many, { maxLines: 19 }).length, 19);
  assert.deepEqual(trash.formatPlan(many, { maxLines: 19 }).slice(-1), ['and 2 more']);
  assert.deepEqual(trash.formatPlan(many, { maxLines: 1 }), ['and 20 more']);
  assert.deepEqual(trash.formatPlan(many, { maxLines: 0 }), ['and 20 more']);
  assert.deepEqual(trash.formatPlan({ items: [] }), []);
});
