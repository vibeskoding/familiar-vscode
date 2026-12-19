'use strict';
// Moving a session to another folder (no `vscode` import). The chat panel only resumes sessions whose project folder is
// the folder open in its window, so a session of another folder is brought over: its transcript is copied into the
// target's project folder with every record's `cwd` pointing at the target, and only when that copy is complete do the
// originals go to Familiar's trash, where Restore Deleted Session can bring them back. The session id stays the same.
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const ids = require('./ids');
const model = require('./model');
const trash = require('./trash');

const CWD_KEY = Buffer.from('"cwd"');
const LF = 0x0a;
const LF_BYTE = Buffer.from([LF]);
const DIR_MODE = 0o700;
const PERMISSION_BITS = 0o777;
// A JSON string token, from its opening quote to its closing one.
const STRING_TOKEN = /"(?:[^"\\]|\\.)*"/y;

function fail(message, code, extra) {
  return Object.assign(new Error(message), { code }, extra);
}

/** The `cwd` a record gets: `to` when `value` is `from` or lies below it (those subfolders do not exist in the target), else `value` unchanged. O(length). */
function mapCwd(value, from, to, p = path) {
  return typeof value === 'string' && ids.isInside(value, from, p) ? to : value;
}

/** `[start, end)` of the string token that is the value of the last top-level `cwd` key of the JSON object text `raw` (valid JSON; nested `cwd` keys are skipped). O(length). */
function cwdSpan(raw) {
  let depth = 0;
  let prev = '';
  let key;
  let span;
  let i = 0;
  while (i < raw.length) {
    const c = raw[i];
    if (c === '"') {
      STRING_TOKEN.lastIndex = i;
      const token = STRING_TOKEN.exec(raw)[0];
      if (depth === 1 && prev === ':' && key === 'cwd') span = [i, i + token.length];
      else if (depth === 1 && (prev === '{' || prev === ',')) key = token.includes('\\') ? JSON.parse(token) : token.slice(1, -1);
      prev = c;
      i += token.length;
      continue;
    }
    if (c === '{' || c === '[') depth += 1;
    else if (c === '}' || c === ']') depth -= 1;
    if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') prev = c;
    i += 1;
  }
  return span;
}

/**
 * One transcript record (UTF-8 bytes, without its line break) with its top-level `cwd` mapped by `mapCwd`. Returns the
 * very same Buffer when nothing changes: no `cwd`, not valid JSON, not an object, `cwd` not a string, or a value outside
 * `from`. Otherwise only the bytes of the `cwd` string differ. O(length) time and space.
 */
function rewriteLine(line, from, to, p = path) {
  if (!line.includes(CWD_KEY)) return line;
  const raw = line.toString('utf8');
  let record;
  try {
    record = JSON.parse(raw);
  } catch {
    return line;
  }
  if (!record || typeof record !== 'object' || Array.isArray(record)) return line;
  const mapped = mapCwd(record.cwd, from, to, p);
  if (mapped === record.cwd) return line;
  const [start, end] = cwdSpan(raw);
  return Buffer.from(raw.slice(0, start) + JSON.stringify(mapped) + raw.slice(end), 'utf8');
}

/**
 * A stream transform (for `pipeline`): the bytes of a transcript in, the same bytes out with `rewriteLine` applied to
 * every line. A line is held whole while it is assembled, so memory is O(longest line + chunk); `stats` counts lines.
 */
function rewriter(from, to, stats) {
  return async function* rewrite(source) {
    let carry = [];
    for await (const chunk of source) {
      const out = [];
      let at = 0;
      for (let nl = chunk.indexOf(LF, at); nl >= 0; nl = chunk.indexOf(LF, at)) {
        const line = Buffer.concat([...carry, chunk.subarray(at, nl)]);
        const next = rewriteLine(line, from, to);
        stats.lines += 1;
        if (next !== line) stats.rewritten += 1;
        out.push(next, LF_BYTE);
        carry = [];
        at = nl + 1;
      }
      carry.push(chunk.subarray(at));
      if (out.length) yield Buffer.concat(out);
    }
    const last = Buffer.concat(carry);
    if (last.length) {
      const next = rewriteLine(last, from, to);
      stats.lines += 1;
      if (next !== last) stats.rewritten += 1;
      yield next;
    }
  };
}

/** Write the rewritten copy of `src` to `tmp` (created exclusively, same permissions and times as `src`) and flush it to disk. */
async function writeCopy(fsImpl, src, tmp, st, from, to, stats) {
  const fsp = fsImpl.promises;
  const out = fsImpl.createWriteStream(tmp, { flags: 'wx', mode: st.mode & PERMISSION_BITS });
  try {
    await pipeline(fsImpl.createReadStream(src), rewriter(from, to, stats), out);
    await fsp.utimes(tmp, st.atime, st.mtime);
    const handle = await fsp.open(tmp, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch (err) {
    // EEXIST means the exclusive create failed: the file in the way is not this call's, so it stays.
    if (err.code !== 'EEXIST') await fsp.rm(tmp, { force: true });
    throw err;
  }
}

/** The paths a move reads and writes: the source and target project folders and the files in them. */
function namesOf(configDir, sessionId, from, to) {
  const projects = path.join(configDir, 'projects');
  const srcDir = path.join(projects, model.encodeProjectDir(from));
  const dstDir = path.join(projects, model.encodeProjectDir(to));
  return {
    srcDir,
    dstDir,
    srcFile: path.join(srcDir, `${sessionId}.jsonl`),
    srcSide: path.join(srcDir, sessionId),
    dstFile: path.join(dstDir, `${sessionId}.jsonl`),
    dstSide: path.join(dstDir, sessionId),
    tmp: path.join(dstDir, `${sessionId}.jsonl.tmp`),
  };
}

/** Throws unless the arguments are valid values; nothing is read or written. */
function validate({ configDir, sessionId, from, to, isRunning }) {
  if (typeof isRunning !== 'function') throw new TypeError('moveSession needs an isRunning() check');
  if (!ids.isAbsolutePath(configDir)) throw new Error('configDir must be an absolute path');
  if (!ids.isSessionId(sessionId)) throw new Error('Not a valid session id');
  if (!ids.isAbsolutePath(from) || !ids.isAbsolutePath(to)) throw new Error('The folders must be absolute paths');
  if (model.encodeProjectDir(from) === model.encodeProjectDir(to)) throw fail('Both folders share one project folder', 'ESAME');
}

/** The checks before anything is written: nothing runs, the transcript is there, no folder leaves the config folder, the target is free. */
async function checkMove({ configDir, isRunning }, names, fsp) {
  if (await isRunning()) throw fail('The session is still running; stop it first', 'ERUNNING');
  const st = await fsp.lstat(names.srcFile).catch(() => undefined);
  if (!st || !st.isFile()) throw fail('The transcript is not in the project folder of the source folder', 'ENOENT');
  const realConfig = await fsp.realpath(configDir);
  if (!await trash.realInside(names.srcDir, realConfig, fsp)) throw fail('The project folder leads outside the Claude config folder', 'EOUTSIDE');
  for (const target of [names.dstFile, names.dstSide, names.tmp]) {
    if (await trash.exists(fsp, target)) throw fail(`${path.basename(target)} already exists in the target project folder`, 'EEXIST');
  }
  return { st, realConfig };
}

/** The new copies this call made, removed again (exactly those) when a later step fails. */
async function discard(paths, fsp) {
  for (const p of [...paths].reverse()) await fsp.rm(p, { recursive: true, force: true }).catch(() => undefined);
}

/** Copy the session's side folder into the target project folder; the new folder is claimed with an exclusive mkdir and listed in `made` at once. */
async function copySide(names, made, fsp) {
  await fsp.mkdir(names.dstSide);
  made.push(names.dstSide);
  for (const name of await fsp.readdir(names.srcSide)) {
    await fsp.cp(path.join(names.srcSide, name), path.join(names.dstSide, name), { recursive: true, errorOnExist: true, force: false, dereference: false, verbatimSymlinks: true });
  }
}

/** Move the original transcript (and side folder) to Familiar's trash with its manifest; `isRunning` is asked once more right before. */
function trashOriginals({ configDir, sessionId, from, now, isRunning, title }, sideFolder, fsp) {
  const enc = model.encodeProjectDir(from);
  const rels = [[`projects/${enc}/${sessionId}.jsonl`, 'transcript'], ...(sideFolder ? [[`projects/${enc}/${sessionId}`, 'sessionDir']] : [])];
  const items = rels.map(([rel, kind]) => ({ kind, rel, from: ids.safeJoin(configDir, rel.split('/')) }));
  const plan = { sessionId, cwd: from, trashRoot: path.join(configDir, 'trash'), items };
  return trash.executeDelete(plan, { now, isRunning, title, fsp });
}

/**
 * Move session `sessionId` from folder `from` to folder `to` (absolute paths of the machine the config folder is on).
 * In order: refuse when `isRunning()` (required; sync or async) says it runs, or when the target already has the
 * session (code `EEXIST`), changing nothing; stream the transcript, line by line, into `<target project>/<id>.jsonl.tmp`
 * with each record's top-level `cwd` mapped (`mapCwd`: equal to `from` or below it becomes `to`; any other value, a
 * missing `cwd` and a line that is not JSON stay byte for byte); rename it into place without replacing anything; copy the
 * session's side folder `<id>/` when there is one; and only then move the original transcript and side folder to
 * Familiar's trash (`trash.executeDelete`, so they stay restorable). A failure after the copy started removes the
 * copies this call made and leaves the originals where they are.
 * Time O(B) for B transcript bytes: each byte is read, scanned for a line break and written once, and a record whose
 * `cwd` changes is parsed once more. Space O(L + 64 KiB) for L the longest record (no whole-file read). The side folder
 * is copied entry by entry, O(files in it); the trash step renames two entries, O(1).
 * Resolves `{ target, trashDir, sideFolder, lines, rewritten }`; `fsImpl` is the `fs` module (tests pass a wrapper).
 */
async function moveSession({ configDir, sessionId, from, to, isRunning, title, now = Date.now(), fsImpl = fs }) {
  validate({ configDir, sessionId, from, to, isRunning });
  const fsp = fsImpl.promises;
  const names = namesOf(configDir, sessionId, from, to);
  const { st, realConfig } = await checkMove({ configDir, isRunning }, names, fsp);
  await fsp.mkdir(names.dstDir, { recursive: true, mode: DIR_MODE });
  if (!await trash.realInside(names.dstDir, realConfig, fsp)) throw fail('The target project folder leads outside the Claude config folder', 'EOUTSIDE');
  const stats = { lines: 0, rewritten: 0 };
  await writeCopy(fsImpl, names.srcFile, names.tmp, st, from, to, stats);
  const made = [];
  try {
    await trash.moveEntry(names.tmp, names.dstFile, fsp);
    made.push(names.dstFile);
    const sideFolder = await trash.exists(fsp, names.srcSide);
    if (sideFolder) await copySide(names, made, fsp);
    const { trashDir } = await trashOriginals({ configDir, sessionId, from, now, isRunning, title }, sideFolder, fsp);
    return { target: names.dstFile, trashDir, sideFolder, lines: stats.lines, rewritten: stats.rewritten };
  } catch (err) {
    await fsp.rm(names.tmp, { force: true }).catch(() => undefined);
    await discard(made, fsp);
    throw err;
  }
}

module.exports = { moveSession, rewriteLine, mapCwd };
