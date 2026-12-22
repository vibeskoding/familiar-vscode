'use strict';
// Whether a program may be named in a hook that runs for every session from then on (no `vscode` import; CWE-426, CWE-379): a path another user
// could create or replace would run their program. Refused: an AppImage mount, a temporary folder, and a file or folder above it that belongs to,
// or can be written by, someone other than this user or root. O(depth of the path).
const fs = require('fs');
const os = require('os');
const path = require('path');

const RISKS = Object.freeze(['appimage', 'temp', 'owner', 'writable']);
const GROUP_WRITE = 0o020;
const OTHER_WRITE = 0o002;
/** macOS `admin`: its members can become root, and a copied application is usually writable by it. */
const MAC_ADMIN_GID = 80;

/** `file` with every link of its existing part resolved; a part that does not exist is kept as written. */
async function resolved(file) {
  try {
    return await fs.promises.realpath(file);
  } catch {
    const parent = path.dirname(file);
    return parent === file ? file : path.join(await resolved(parent), path.basename(file));
  }
}

const inside = (file, dir) => file === dir || file.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** True when nobody but `user` belongs to the group `gid`: the private group of a user (Linux), whose write bit gives nobody else anything. */
async function privateGroup(gid, user, files = { group: '/etc/group', passwd: '/etc/passwd' }) {
  try {
    const [groups, users] = await Promise.all([fs.promises.readFile(files.group, 'utf8'), fs.promises.readFile(files.passwd, 'utf8')]);
    const entry = groups.split('\n').map((line) => line.split(':')).find((fields) => Number(fields[2]) === gid);
    if (!entry || (entry[3] || '').split(',').some((name) => name && name !== user)) return false;
    return !users.split('\n').map((line) => line.split(':')).some((fields) => Number(fields[3]) === gid && fields[0] !== user);
  } catch {
    return false;
  }
}

/** Why the folder or file with status `st` lets someone else change it, or undefined. */
async function riskOf(st, { uid, gid, user, platform }) {
  if (st.uid !== uid && st.uid !== 0) return 'owner';
  if (st.mode & OTHER_WRITE) return 'writable';
  if (!(st.mode & GROUP_WRITE) || st.gid === 0 || (platform === 'darwin' && st.gid === MAC_ADMIN_GID)) return undefined;
  return st.gid === gid && await privateGroup(gid, user) ? undefined : 'writable';
}

/**
 * The risk of running `file` from now on: one of RISKS, or undefined. A missing file is judged by its place (a mount that is gone can be made again by
 * someone else). `env`, `tmpDirs`, `stat` and the identity are seams for tests.
 */
async function programRisk(file, {
  env = process.env, tmpDirs = [os.tmpdir(), '/tmp', '/var/tmp'], platform = process.platform, stat = fs.promises.stat,
  uid = process.getuid(), gid = process.getgid(), user = os.userInfo().username,
} = {}) {
  if (env.APPIMAGE || env.APPDIR) return 'appimage';
  const real = await resolved(file);
  const temporary = await Promise.all(tmpDirs.map(resolved));
  if (temporary.some((dir) => inside(real, dir))) return 'temp';
  for (let at = real; ; at = path.dirname(at)) {
    const st = await stat(at).catch(() => undefined);
    const risk = st && await riskOf(st, { uid, gid, user, platform });
    if (risk) return risk;
    if (path.dirname(at) === at) return undefined;
  }
}

module.exports = { RISKS, resolved, privateGroup, programRisk };
