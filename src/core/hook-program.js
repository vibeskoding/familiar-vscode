'use strict';
// The editor's program as a hook names it (no `vscode` import): a link in Familiar's hook/bin folder. VS Code Server puts its commit in the program's
// path, so installed settings name the link and each start repoints it. The guard of hook-settings.js runs, and checks, the link's target.
// O(depth of the path).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const programSafety = require('./program-safety');

const LINK_NAME = 'familiar-editor';
const linkOf = (hookDir) => path.join(hookDir, LINK_NAME);

/**
 * Point the link of `hookDir` at the real file of `execPath`, atomically. Resolves the link, or undefined when it does not name that program:
 * Windows, a program that is missing or that another user could replace (`risk`), or a link that cannot be written. An old link then stays as it was.
 */
async function point(hookDir, execPath, { risk = programSafety.programRisk, platform = process.platform } = {}) {
  if (platform === 'win32') return undefined;
  const link = linkOf(hookDir);
  const temporary = `${link}.${crypto.randomBytes(6).toString('hex')}`;
  try {
    const target = await programSafety.resolved(execPath);
    await fs.promises.access(target, fs.constants.X_OK);
    if (await risk(target)) return undefined;
    if (await fs.promises.readlink(link).catch(() => undefined) === target) return link;
    await fs.promises.symlink(target, temporary);
    await fs.promises.rename(temporary, link);
    return link;
  } catch {
    await fs.promises.rm(temporary, { force: true }).catch(() => undefined);
    return undefined;
  }
}

module.exports = { linkOf, point };
