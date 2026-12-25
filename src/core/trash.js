'use strict';
// Reversible session deletion (no `vscode` import): a session's files move into `<configDir>/trash/familiar-<UTC>/`
// next to a manifest, and can be moved back. The manifest is untrusted input on restore (any local process may write
// it): every item is checked against a fixed shape, joined with `safeJoin`, and re-checked against real paths.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ids = require('./ids');
const model = require('./model');
const sources = require('./sources');
const text = require('./text');
const { mapLimit } = require('./util');

const KINDS = new Set(['transcript', 'sessionDir', 'job', 'sessionEnv', 'fileHistory', 'tasks']);
const KIND_LABEL = {
  transcript: 'transcript', sessionDir: 'session folder', job: 'background job', sessionEnv: 'session environment', fileHistory: 'file history', tasks: 'task list',
};
const HISTORY_NOTE = 'The shared prompt history (history.jsonl) also holds other sessions and stays.';
const TRASH_NAME = /^familiar-\d{8}T\d{6}Z(?:-\d+)?$/;
const ENCODED_DIR = /^[A-Za-z0-9-]+$/;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_ITEMS = 10000;
const MAX_JOB_DIRS = 5000;
const MAX_PROJECT_DIRS = 5000;
const MAX_TRASH_DIRS = 10000;
const MAX_WALK_FILES = 100000;
const MAX_TITLE_CHARS = 200;
const CONCURRENCY = 16;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const MAX_SUFFIX = 1000;
const MANIFEST = 'manifest.json';
const RESTORED = 'restored.json';
const KIB = 1024;
const SCRATCH = 'tmp';

function fail(message, code, extra) {
  return Object.assign(new Error(message), { code }, extra);
}

/** The path segments of an item below the config folder (and below the trash folder, which mirrors it). */
function segmentsOf(kind, { enc, sessionId, jobId }) {
  switch (kind) {
    case 'transcript': return ['projects', enc, `${sessionId}.jsonl`];
    case 'sessionDir': return ['projects', enc, sessionId];
    case 'job': return ['jobs', jobId];
    case 'fileHistory': return ['file-history', sessionId];
    case 'tasks': return ['tasks', sessionId];
    default: return ['session-env', sessionId];
  }
}

/** True when `rel` (`/`-separated) has exactly the shape Familiar writes for `kind` of session `sessionId`. */
function relMatches(kind, rel, sessionId) {
  const parts = rel.split('/');
  const sid = sessionId.toLowerCase();
  switch (kind) {
    case 'transcript': return parts.length === 3 && parts[0] === 'projects' && ENCODED_DIR.test(parts[1]) && parts[2].toLowerCase() === `${sid}.jsonl`;
    case 'sessionDir': return parts.length === 3 && parts[0] === 'projects' && ENCODED_DIR.test(parts[1]) && parts[2].toLowerCase() === sid;
    case 'job': return parts.length === 2 && parts[0] === 'jobs' && ids.isJobId(parts[1]);
    case 'sessionEnv': return parts.length === 2 && parts[0] === 'session-env' && parts[1].toLowerCase() === sid;
    case 'fileHistory': return parts.length === 2 && parts[0] === 'file-history' && parts[1].toLowerCase() === sid;
    case 'tasks': return parts.length === 2 && parts[0] === 'tasks' && parts[1].toLowerCase() === sid;
    default: return false;
  }
}

/** True when `dir` (existing) resolves, through every symlink, to a place inside `realBase`. */
async function realInside(dir, realBase, fsp = fs.promises) {
  try {
    return ids.isInside(await fsp.realpath(dir), realBase);
  } catch {
    return false;
  }
}

/** The nearest existing ancestor of `p` (or `p` itself). */
async function nearestExisting(p, fsp) {
  let cur = p;
  for (;;) {
    try {
      await fsp.lstat(cur);
      return cur;
    } catch {
      const up = path.dirname(cur);
      if (up === cur) return cur;
      cur = up;
    }
  }
}

/** Throws unless the folder that would hold `target` resolves inside `realBase`: a symlinked parent must not lead a move out of it. */
async function assertParentInside(target, realBase, fsp) {
  if (!await realInside(await nearestExisting(path.dirname(target), fsp), realBase, fsp)) {
    throw fail('Refusing to move: a folder on the path leads outside the Claude config folder', 'EOUTSIDE');
  }
}

/** Size in bytes and file count of an entry; directories are walked with lstat (links are not followed), at most 100,000 files. */
async function measure(root, st) {
  if (!st.isDirectory()) return { bytes: st.size, files: 1 };
  let bytes = 0;
  let files = 0;
  const stack = [root];
  while (stack.length && files < MAX_WALK_FILES) {
    const dir = stack.pop();
    const names = await fs.promises.readdir(dir).catch(() => []);
    const stats = await mapLimit(names, CONCURRENCY, async (n) => {
      const p = path.join(dir, n);
      return fs.promises.lstat(p).then((s) => ({ s, p }), () => undefined);
    });
    for (const e of stats.filter(Boolean)) {
      if (e.s.isDirectory()) {
        stack.push(e.p);
      } else {
        files += 1;
        bytes += e.s.size;
      }
    }
  }
  return { bytes, files };
}

/** Ids of the background jobs whose state.json says they run `sessionId` (`resumeSessionId` counts only for a record with no `sessionId`). Bounded: 5,000 job folders, 1 MiB per state file; unreadable ones are skipped. */
async function jobsOfSession(configDir, sessionId) {
  const names = (await fs.promises.readdir(path.join(configDir, 'jobs')).catch(() => [])).filter(ids.isJobId).sort().slice(0, MAX_JOB_DIRS);
  const sid = sessionId.toLowerCase();
  const same = (v) => typeof v === 'string' && v.toLowerCase() === sid;
  const hits = await mapLimit(names, CONCURRENCY, async (id) => {
    const read = await sources.readJobState(configDir, id);
    return read && read.job && same(read.job.sessionId || read.job.resumeSessionId) ? id : undefined;
  });
  return hits.filter(Boolean);
}

/** Project folder names (encoded cwds) that may hold the session: the one for `cwd`, the one of `file`, and every folder found, at most 5,000. */
async function projectFolders(configDir, enc, fileEnc) {
  const found = (await fs.promises.readdir(path.join(configDir, 'projects')).catch(() => [])).filter((n) => ENCODED_DIR.test(n)).sort().slice(0, MAX_PROJECT_DIRS);
  const known = new Set(found.map((n) => n.toLowerCase()));
  const extra = [enc, fileEnc].filter((e) => e && !known.has(e.toLowerCase()));
  return [...new Set([...extra, ...found])];
}

/** The project folder name of `file` when it is `<configDir>/projects/<folder>/<sessionId>.jsonl`; throws for any other path. */
function folderOfListedFile(configDir, file, sessionId) {
  const resolved = ids.isAbsolutePath(file) ? path.resolve(file) : '';
  const folder = path.dirname(resolved);
  const ok = resolved && path.dirname(folder) === path.join(configDir, 'projects') && ENCODED_DIR.test(path.basename(folder))
    && path.basename(resolved).toLowerCase() === `${sessionId.toLowerCase()}.jsonl`;
  if (!ok) throw new Error('Not a transcript of this session');
  return path.basename(folder);
}

/** One plan item when the entry exists (lstat: a link counts as itself); undefined when it does not. */
async function describeItem(configDir, realConfig, kind, parts) {
  const rel = parts.join('/');
  const from = ids.safeJoin(configDir, parts);
  let st;
  try {
    st = await fs.promises.lstat(from);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return undefined;
    throw err;
  }
  await assertParentInside(from, realConfig, fs.promises);
  return { kind, from, rel, ...await measure(from, st) };
}

/**
 * Dry run: what deleting `sessionId` (started in `cwd`) would move to the trash. Touches nothing. Items, whichever exist:
 * every transcript and session folder of that id under `projects/*` (the folder for `cwd`, the folder of the listed
 * `file`, and every other project folder), each job in `jobIds` plus each job whose state.json names the session, the
 * session-env, file-history and tasks folders of that id. The shared prompt history stays (HISTORY_NOTE). Throws for an
 * invalid id, folder or `file`, or a path that leaves `configDir`.
 * O(project folders + job folders + files in the session's folders), each bounded (5,000 / 5,000 / 100,000).
 */
async function planDelete({ configDir, sessionId, cwd, jobIds = [], file }) {
  if (!ids.isAbsolutePath(configDir)) throw new Error('configDir must be an absolute path');
  if (!ids.isSessionId(sessionId)) throw new Error('Not a valid session id');
  if (!ids.isAbsolutePath(cwd)) throw new Error('cwd must be an absolute path');
  if (!Array.isArray(jobIds) || !jobIds.every(ids.isJobId)) throw new Error('Not a valid job id');
  const fileEnc = file === undefined ? undefined : folderOfListedFile(configDir, file, sessionId);
  const realConfig = await fs.promises.realpath(configDir);
  const folders = await projectFolders(configDir, model.encodeProjectDir(cwd), fileEnc);
  const jobs = [...new Set([...jobIds, ...await jobsOfSession(configDir, sessionId)])];
  const wanted = [
    ...folders.map((enc) => ['transcript', segmentsOf('transcript', { enc, sessionId })]),
    ...folders.map((enc) => ['sessionDir', segmentsOf('sessionDir', { enc, sessionId })]),
    ...jobs.map((jobId) => ['job', segmentsOf('job', { jobId })]),
    ...['sessionEnv', 'fileHistory', 'tasks'].map((kind) => [kind, segmentsOf(kind, { sessionId })]),
  ];
  const items = (await mapLimit(wanted, CONCURRENCY, ([kind, parts]) => describeItem(configDir, realConfig, kind, parts))).filter(Boolean);
  return { sessionId, cwd, items, trashRoot: path.join(configDir, 'trash') };
}

/** `plan` re-validated (it is data in a variable, not trusted code): `{ configDir, items }` or a throw. */
function checkPlan(plan) {
  if (!plan || !ids.isSessionId(plan.sessionId) || !ids.isAbsolutePath(plan.cwd) || !ids.isAbsolutePath(plan.trashRoot)) throw new Error('Invalid delete plan');
  if (path.basename(plan.trashRoot) !== 'trash' || !Array.isArray(plan.items) || plan.items.length > MAX_ITEMS) throw new Error('Invalid delete plan');
  const configDir = path.dirname(plan.trashRoot);
  for (const item of plan.items) {
    const ok = item && KINDS.has(item.kind) && ids.isSafeRel(item.rel) && relMatches(item.kind, item.rel, plan.sessionId);
    if (!ok || path.resolve(String(item.from)) !== ids.safeJoin(configDir, item.rel.split('/'))) throw new Error('Invalid delete plan');
  }
  return { configDir, items: plan.items };
}

/** `familiar-<UTC YYYYMMDDTHHMMSSZ>[-n]`: the stamp of `now`. */
function trashName(now) {
  return `familiar-${new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`;
}

/** Create the trash folder exclusively (mode 0700); a clash within the same second gets `-1`, `-2`, ... */
async function makeTrashDir(configDir, now, fsp) {
  const root = path.join(configDir, 'trash');
  await fsp.mkdir(root, { recursive: true, mode: DIR_MODE });
  const base = trashName(now);
  for (let n = 0; n < MAX_SUFFIX; n += 1) {
    const dir = path.join(root, n ? `${base}-${n}` : base);
    try {
      await fsp.mkdir(dir, { mode: DIR_MODE });
      return dir;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  throw new Error('Could not create a unique trash folder');
}

const EXCLUSIVE_COPY = fs.constants.COPYFILE_EXCL;

function exists(fsp, p) {
  return fsp.lstat(p).then(() => true, () => false);
}

/** Rename onto a name that must not exist yet (a small race remains where nothing better is available). */
async function renameIfAbsent(from, to, fsp) {
  if (await exists(fsp, to)) throw fail(`${path.basename(to)} already exists`, 'EEXIST');
  await fsp.rename(from, to);
}

/** A file: hard link then unlink (the link fails when the target exists, where rename would replace it); across file systems an exclusive copy. */
async function moveFile(from, to, fsp) {
  try {
    await fsp.link(from, to);
  } catch (err) {
    if (err.code === 'EEXIST') throw err;
    if (err.code !== 'EXDEV') return renameIfAbsent(from, to, fsp);
    try {
      await fsp.copyFile(from, to, EXCLUSIVE_COPY);
    } catch (copyErr) {
      if (copyErr.code !== 'EEXIST') await fsp.rm(to, { force: true });
      throw copyErr;
    }
  }
  await removeSource(from, to, fsp);
}

/** Unlink the source after its new name exists; if that fails (a locked file on Windows), remove the new name this call created and say nothing moved. */
async function removeSource(from, to, fsp) {
  try {
    await fsp.unlink(from);
  } catch (err) {
    await fsp.unlink(to).catch(() => undefined);
    throw fail(`${path.basename(from)} was not moved: it could not be removed from its old place (${err.code || 'error'})`, err.code, { cause: err });
  }
}

/** A symbolic link moves as the link itself: a new link with the same text (exclusive), then the old one is removed. */
async function moveLink(from, to, fsp, platform) {
  if (platform === 'win32') return renameIfAbsent(from, to, fsp);
  await fsp.symlink(await fsp.readlink(from), to);
  return removeSource(from, to, fsp);
}

// Codes a folder rename gets when its target exists and is not replaced (Windows: EPERM or EACCES; POSIX: ENOTEMPTY or EEXIST).
const RENAME_ONTO_EXISTING = new Set(['EPERM', 'EACCES', 'ENOTEMPTY', 'EEXIST']);

/**
 * A folder: the target name is claimed with an exclusive mkdir (POSIX), then renamed over; across file systems copied into
 * it, links as links. Windows cannot rename over a folder, so there the target is checked first and a rename that fails
 * because the target appeared meanwhile is reported as EEXIST, like on POSIX.
 */
async function moveFolder(from, to, fsp, platform) {
  const claimed = platform !== 'win32';
  if (claimed) await fsp.mkdir(to);
  else if (await exists(fsp, to)) throw fail(`${path.basename(to)} already exists`, 'EEXIST');
  try {
    await fsp.rename(from, to);
    return;
  } catch (err) {
    if (err.code !== 'EXDEV') {
      if (claimed) await fsp.rmdir(to).catch(() => undefined);
      else if (RENAME_ONTO_EXISTING.has(err.code) && await exists(fsp, to)) throw fail(`${path.basename(to)} already exists`, 'EEXIST', { cause: err });
      throw err;
    }
  }
  if (!claimed) await fsp.mkdir(to);
  try {
    for (const name of await fsp.readdir(from)) {
      await fsp.cp(path.join(from, name), path.join(to, name), { recursive: true, errorOnExist: true, force: false, dereference: false, verbatimSymlinks: true });
    }
  } catch (err) {
    await fsp.rm(to, { recursive: true, force: true });
    throw err;
  }
  await fsp.rm(from, { recursive: true, force: true });
}

/**
 * Move one entry (a file, folder or link, as itself) to a name that does not exist: never replaces a target, and only
 * removes what this call created (a failed copy's partial target, the claimed empty folder). Throws EEXIST when the
 * target appeared meanwhile. `platform` defaults to this process's (tests pass `win32` to exercise the Windows path).
 */
async function moveEntry(from, to, fsp, platform = process.platform) {
  const st = await fsp.lstat(from);
  if (st.isDirectory()) return moveFolder(from, to, fsp, platform);
  if (st.isSymbolicLink()) return moveLink(from, to, fsp, platform);
  return moveFile(from, to, fsp);
}

/** Put moved pairs back, newest first; returns the `rel` of every pair that could not be moved back. */
async function undoMoves(done, fsp) {
  const stuck = [];
  for (const pair of [...done].reverse()) {
    try {
      await moveEntry(pair.to, pair.from, fsp);
    } catch {
      stuck.push(pair.rel);
    }
  }
  return stuck;
}

/** Move every `{ from, to }` pair in order, creating the folders above `to`; on a failure the earlier moves are undone and the error says which could not be. */
async function moveAll(pairs, fsp, parentMode) {
  const done = [];
  for (const pair of pairs) {
    try {
      await fsp.mkdir(path.dirname(pair.to), { recursive: true, mode: parentMode });
      await moveEntry(pair.from, pair.to, fsp);
      done.push(pair);
    } catch (err) {
      const stuck = await undoMoves(done, fsp);
      const tail = stuck.length ? `could not be moved back: ${stuck.join(', ')}` : 'everything moved so far was put back';
      throw fail(`Could not move ${pair.rel} (${err.code || 'error'}); ${tail}`, err.code, { cause: err, stuck });
    }
  }
  return done;
}

async function writeJsonAtomic(file, value, fsp) {
  const tmp = `${file}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2), { mode: FILE_MODE, flag: 'wx' });
  try {
    await fsp.rename(tmp, file);
  } catch (err) {
    await fsp.rm(tmp, { force: true });
    throw err;
  }
}

/**
 * Move each of `moves` (`{ from, rel }`: an entry and its `/`-separated place below the config folder, mirrored in the trash
 * folder) into a new trash folder, then write its manifest (`fields` plus `version`, `tool`, `createdAt`, `items`). On a failure
 * everything moved so far is put back (best effort) and the error says what could not be. The manifest is written last: a crash
 * in between leaves the files in the new folder without a manifest (found by hand, never deleted). Returns `{ trashDir, manifest }`.
 */
async function trashMoves({ configDir, moves, items, fields, now, fsp }) {
  const trashDir = await makeTrashDir(configDir, now, fsp);
  const pairs = moves.map((m) => ({ from: m.from, to: ids.safeJoin(trashDir, m.rel.split('/')), rel: m.rel }));
  const done = await moveAll(pairs, fsp, DIR_MODE).catch(async (err) => {
    if (!err.stuck || !err.stuck.length) await fsp.rm(trashDir, { recursive: true, force: true });
    throw err;
  });
  const manifest = { version: 1, tool: 'familiar', createdAt: new Date(now).toISOString(), ...fields, items };
  try {
    await writeJsonAtomic(path.join(trashDir, MANIFEST), manifest, fsp);
  } catch (err) {
    const stuck = await undoMoves(done, fsp);
    if (!stuck.length) await fsp.rm(trashDir, { recursive: true, force: true });
    throw fail(`Could not write the trash manifest (${err.code || 'error'}); ${stuck.length ? `could not be moved back: ${stuck.join(', ')}` : 'nothing was moved'}`, err.code, { cause: err, stuck });
  }
  return { trashDir, manifest };
}

/**
 * Move the plan's items into a new trash folder and write its manifest. Throws while the session still runs
 * (`isRunning`, sync or async, is required). On a failure everything moved so far is put back (best effort).
 * Returns `{ trashDir, manifest }` (see `trashMoves`).
 */
async function executeDelete(plan, { now = Date.now(), isRunning, title, fsp = fs.promises } = {}) {
  if (typeof isRunning !== 'function') throw new TypeError('executeDelete needs an isRunning() check');
  if (await isRunning()) throw fail('The session is still running; stop it first', 'ERUNNING');
  const { configDir, items } = checkPlan(plan);
  if (!items.length) throw new Error('Nothing to delete');
  const realConfig = await fsp.realpath(configDir);
  for (const item of items) await assertParentInside(item.from, realConfig, fsp);
  return trashMoves({
    configDir, now, fsp, moves: items.map((i) => ({ from: i.from, rel: i.rel })), items: items.map((i) => ({ kind: i.kind, rel: i.rel })),
    fields: { sessionId: plan.sessionId, cwd: plan.cwd, title: text.cleanDisplay(title, MAX_TITLE_CHARS) },
  });
}

/** True when `dir` holds at least one entry; reads one entry, never the whole folder. O(1). */
async function hasEntries(dir, fsp) {
  const handle = await fsp.opendir(dir);
  try {
    return Boolean(await handle.read());
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * The scratch entry `jobs/<jobId>/tmp` when there is something to keep: a folder with at least one entry, or a file or link
 * (a link counts as itself and is never followed). Undefined when the job folder is missing or is not a real folder (a link),
 * or `tmp` is missing or an empty folder. O(1): one entry is read, nothing is walked.
 */
async function scratchOf(configDir, jobId, fsp) {
  const jobDir = ids.safeJoin(configDir, ['jobs', jobId]);
  const jst = await fsp.lstat(jobDir).catch(() => undefined);
  if (!jst || !jst.isDirectory()) return undefined;
  const from = path.join(jobDir, SCRATCH);
  const st = await fsp.lstat(from).catch(() => undefined);
  if (!st || (st.isDirectory() && !await hasEntries(from, fsp))) return undefined;
  return from;
}

/**
 * The session id that stands for a job whose state names no session: all zeros but the version and variant digits, so it is recognisably made up,
 * with 12 hex digits of the job id's SHA-256 last, so the same job always gets the same one. A manifest needs a session id; restoring a `job` item
 * does not use it.
 */
const syntheticSessionId = (jobId) => `00000000-0000-4000-8000-${crypto.createHash('sha256').update(String(jobId).toLowerCase()).digest('hex').slice(0, 12)}`;

/**
 * Session id, folder and title of a job for its trash manifest, from its state.json. A state that names no session (none, or an id that is not one)
 * gets the synthetic owner (independent review F8, 2026-12-25): refusing it made Dismiss and Remove All fail for such a job.
 */
async function scratchOwner(configDir, jobId, cwd) {
  const read = await sources.readJobState(configDir, jobId);
  const job = (read && read.job) || {};
  const sessionId = [job.sessionId, job.resumeSessionId].find(ids.isSessionId) || syntheticSessionId(jobId);
  const folder = [job.cwd, cwd].find((c) => ids.isAbsolutePath(c)) || configDir;
  const name = typeof job.name === 'string' && job.name.trim() ? job.name : `job ${jobId}`;
  return { sessionId, cwd: folder, title: text.cleanDisplay(`${name} (scratch files of job ${jobId})`, MAX_TITLE_CHARS) };
}

/**
 * Keep the scratch files of background job `jobId` before `claude rm` erases its folder: `jobs/<jobId>/tmp` moves (as itself:
 * a link stays a link) into a new trash entry whose one item is the job folder `jobs/<jobId>`, so **Restore Deleted Session…**
 * puts it back as `jobs/<jobId>/tmp` (a job folder with no state.json is not listed by the CLI: checked with 2.1.357, 2026-12-25).
 * Resolves undefined, touching nothing, when there is nothing to keep (see `scratchOf`); else `{ trashDir, manifest, from }`.
 * Throws when the files cannot be kept (the caller must then not remove the job). O(1) file operations on one file system.
 */
async function keepJobScratch({ configDir, jobId, cwd, now = Date.now(), fsp = fs.promises }) {
  if (!ids.isAbsolutePath(configDir)) throw new Error('configDir must be an absolute path');
  if (!ids.isJobId(jobId)) throw new Error('Not a valid job id');
  const from = await scratchOf(configDir, jobId, fsp);
  if (!from) return undefined;
  await assertParentInside(from, await fsp.realpath(configDir), fsp);
  const fields = await scratchOwner(configDir, jobId, cwd);
  const rel = `jobs/${jobId}`;
  const kept = await trashMoves({ configDir, now, fsp, moves: [{ from, rel: `${rel}/${SCRATCH}` }], items: [{ kind: 'job', rel }], fields });
  return { ...kept, from };
}

/**
 * Undo `keepJobScratch` when the job was not removed after all: move the scratch back while its job folder still exists and has
 * no `tmp` again, then drop the trash entry (only what `keepJobScratch` made). Best effort: when anything is in the way the
 * entry stays, restorable. Resolves true when the files are back.
 */
async function returnJobScratch(kept, { fsp = fs.promises } = {}) {
  const jobDir = path.dirname(kept.from);
  const jst = await fsp.lstat(jobDir).catch(() => undefined);
  if (!jst || !jst.isDirectory() || await exists(fsp, kept.from)) return false;
  const rel = kept.manifest.items[0].rel;
  const held = ids.safeJoin(kept.trashDir, rel.split('/'));
  try {
    await moveEntry(path.join(held, SCRATCH), kept.from, fsp);
  } catch {
    return false;
  }
  await fsp.unlink(path.join(kept.trashDir, MANIFEST)).catch(() => undefined);
  for (const dir of [held, path.dirname(held), kept.trashDir]) await fsp.rmdir(dir).catch(() => undefined);
  return true;
}

/**
 * `remove()` (the caller's `claude rm <jobId>`) with the job's scratch files kept first (`keepJobScratch`). When they cannot
 * be kept, `remove` is not called and the error says why. When `remove` fails, or the job folder is still there after it (the
 * CLI kept the job; it erases the folder before it exits, checked with 2.1.357, 2026-12-25), the files go back (`returnJobScratch`).
 * Resolves what `remove` resolves; rejects with its error, which also says the files stay in the trash when they could not go back.
 */
async function removeJobKeepingScratch({ configDir, jobId, cwd, remove, now = Date.now(), fsp = fs.promises }) {
  let kept;
  try {
    kept = await keepJobScratch({ configDir, jobId, cwd, now, fsp });
  } catch (err) {
    throw fail(`Job ${jobId} was not removed: its scratch files (tmp) could not be moved to Familiar's trash (${err.code || err.message})`, err.code, { cause: err });
  }
  let result;
  try {
    result = await remove();
  } catch (err) {
    if (!kept || await returnJobScratch(kept, { fsp })) throw err;
    // The job made a new tmp meanwhile: the moved files stay in the trash, and the user is told where.
    throw fail(`${String(err.message).replace(/[.\s]+$/, '')}. Its scratch files (tmp) stay in Familiar's trash: Restore Deleted Session… brings them back`, err.code, { cause: err });
  }
  if (kept) await returnJobScratch(kept, { fsp });
  return result;
}

/** The manifest as Familiar keeps it, or undefined when it breaks the schema. */
function validManifest(m) {
  if (!m || typeof m !== 'object' || m.version !== 1 || m.tool !== 'familiar') return undefined;
  if (typeof m.createdAt !== 'string' || !Number.isFinite(Date.parse(m.createdAt)) || typeof m.title !== 'string') return undefined;
  if (!ids.isSessionId(m.sessionId) || !ids.isAbsolutePath(m.cwd)) return undefined;
  if (!Array.isArray(m.items) || !m.items.length || m.items.length > MAX_ITEMS) return undefined;
  const items = [];
  for (const i of m.items) {
    if (!i || !KINDS.has(i.kind) || !ids.isSafeRel(i.rel) || !relMatches(i.kind, i.rel, m.sessionId)) return undefined;
    items.push({ kind: i.kind, rel: i.rel });
  }
  return { version: 1, tool: 'familiar', createdAt: m.createdAt, sessionId: m.sessionId, cwd: m.cwd, title: text.cleanDisplay(m.title, MAX_TITLE_CHARS), items };
}

/** The validated manifest of a trash folder, or undefined (missing, a link, over 1 MiB, malformed, not Familiar's). */
async function readManifest(dir, fsp = fs.promises) {
  try {
    const file = path.join(dir, MANIFEST);
    const st = await fsp.lstat(file);
    if (!st.isFile() || st.size > MAX_MANIFEST_BYTES) return undefined;
    return validManifest(JSON.parse(await fsp.readFile(file, 'utf8')));
  } catch {
    return undefined;
  }
}

/** Familiar's trash entries, newest first: `{ dir, name, sessionId, cwd, title, createdAt, deletedAt, items, manifest }`; folders with an invalid or missing manifest are skipped. The newest `limit` (10,000) folders are looked at. */
async function listTrash({ configDir, limit = MAX_TRASH_DIRS }) {
  if (!ids.isAbsolutePath(configDir)) throw new Error('configDir must be an absolute path');
  const root = path.join(configDir, 'trash');
  const names = (await fs.promises.readdir(root).catch(() => [])).filter((n) => TRASH_NAME.test(n)).sort().reverse().slice(0, limit);
  const entries = await mapLimit(names, CONCURRENCY, async (name) => {
    const dir = path.join(root, name);
    const st = await fs.promises.lstat(dir).catch(() => undefined);
    const manifest = st && st.isDirectory() ? await readManifest(dir) : undefined;
    if (!manifest) return undefined;
    const { sessionId, cwd, title, createdAt, items } = manifest;
    return { dir, name, sessionId, cwd, title, createdAt, deletedAt: Date.parse(createdAt), items, manifest };
  });
  return entries.filter(Boolean).sort((a, b) => (b.deletedAt - a.deletedAt) || b.name.localeCompare(a.name));
}

/** Move `pairs` back after the checks: every source exists and stays inside the trash folder, no target exists, no parent leaves the config folder. */
async function checkRestore(pairs, realConfig, realTrash, fsp) {
  const conflicts = [];
  for (const pair of pairs) {
    const src = await fsp.lstat(pair.from).catch(() => undefined);
    if (!src) throw fail(`Missing in the trash: ${pair.rel}`, 'EMISSING');
    if (!await realInside(path.dirname(pair.from), realTrash, fsp)) throw fail('Refusing to restore: the trash folder leads outside itself', 'EOUTSIDE');
    await assertParentInside(pair.to, realConfig, fsp);
    if (await fsp.lstat(pair.to).then(() => true, () => false)) conflicts.push(pair.to);
  }
  if (conflicts.length) throw fail(`Cannot restore: ${conflicts.length} target(s) already exist`, 'ECONFLICT', { conflicts });
}

/**
 * Move a trash entry's items back to where they came from. `entryOrDir` is a listTrash entry or a trash folder path;
 * the manifest is read again from disk and validated. Refuses (code `ECONFLICT`, `.conflicts`) when any target exists,
 * moving nothing; never overwrites. On success manifest.json becomes restored.json, so the entry is no longer listed.
 */
async function restore(entryOrDir, { configDir, fsp = fs.promises }) {
  if (!ids.isAbsolutePath(configDir)) throw new Error('configDir must be an absolute path');
  const dir = path.resolve(String(typeof entryOrDir === 'string' ? entryOrDir : entryOrDir && entryOrDir.dir));
  const root = path.join(configDir, 'trash');
  if (path.dirname(dir) !== root || !TRASH_NAME.test(path.basename(dir))) throw new Error('Not a Familiar trash folder');
  const manifest = await readManifest(dir, fsp);
  if (!manifest) throw new Error('The trash entry has no valid manifest');
  const [realConfig, realTrash] = await Promise.all([fsp.realpath(configDir), fsp.realpath(dir)]);
  if (!ids.isInside(realTrash, realConfig)) throw fail('Refusing to restore: the trash folder leads outside the config folder', 'EOUTSIDE');
  const pairs = manifest.items.map((i) => {
    const parts = i.rel.split('/');
    return { from: ids.safeJoin(dir, parts), to: ids.safeJoin(configDir, parts), rel: i.rel };
  });
  await checkRestore(pairs, realConfig, realTrash, fsp);
  const done = await moveAll(pairs, fsp, undefined);
  try {
    await fsp.rename(path.join(dir, MANIFEST), path.join(dir, RESTORED));
  } catch (err) {
    const stuck = await undoMoves(done, fsp);
    throw fail(`Could not finish the restore (${err.code || 'error'})${stuck.length ? `; could not be moved back: ${stuck.join(', ')}` : ''}`, err.code, { cause: err, stuck });
  }
  return { restored: manifest.items.length, items: manifest.items };
}

/** `1.2 MB` style size (1024-based, one decimal from KB up). */
function formatBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Number(bytes) || 0;
  let i = 0;
  while (value >= KIB && i < units.length - 1) {
    value /= KIB;
    i += 1;
  }
  return i === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[i]}`;
}

/** Short lines for a confirm dialog: `transcript · 1.2 MB`, ..., then `and N more` when there are more items than `maxLines`. */
function formatPlan(plan, { maxLines = 12 } = {}) {
  const limit = Math.max(1, Math.floor(maxLines));
  const lines = plan.items.map((i) => {
    const count = i.files > 1 ? ` · ${i.files} files` : '';
    return `${KIND_LABEL[i.kind]}${i.kind === 'job' ? ` ${path.basename(i.from)}` : ''}${count} · ${formatBytes(i.bytes)}`;
  });
  if (lines.length <= limit) return lines;
  return [...lines.slice(0, limit - 1), `and ${lines.length - (limit - 1)} more`];
}

module.exports = {
  planDelete, executeDelete, listTrash, restore, formatPlan, formatBytes, moveEntry, keepJobScratch, returnJobScratch, removeJobKeepingScratch, HISTORY_NOTE,
};
