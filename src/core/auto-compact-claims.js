'use strict';
// Which "Prompt is too long" errors Familiar already answered with `/compact`, and which compaction boundaries came of that (no `vscode` import).
// One small file per error in a folder every window shares (the extension's global storage), created with `wx`, so exactly one window ever sends for one
// error, whatever is reopened or reloaded. A claim holds `{ key, boundary, failed }`; no message text. Without a folder the claims live in memory.
// claim and write are O(1); list is O(claims in the folder).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const NAME_CHARS = 32;
const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, NAME_CHARS);

function createClaims(dir) {
  const memory = new Map();
  const nameOf = (sessionId, key) => `${hash(sessionId)}.${hash(key)}.json`;

  async function put(name, claim, flag) {
    if (!dir) {
      if (flag === 'wx' && memory.has(name)) return false;
      memory.set(name, claim);
      return true;
    }
    try {
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
      await fs.promises.writeFile(path.join(dir, name), JSON.stringify(claim), { flag, mode: 0o600 });
      return true;
    } catch (err) {
      return err && err.code === 'EEXIST' ? false : undefined;
    }
  }

  return {
    /** True when this caller is the first to claim the error. Anything else, a folder that cannot be written included, is false: nothing is sent. */
    claim: async (sessionId, key) => (await put(nameOf(sessionId, key), { key, boundary: null, failed: false }, 'wx')) === true,
    /** As `claim`, but says why not: 'ours' (claimed now), 'taken' (someone has it) or 'unavailable' (the folder cannot be written). */
    async take(sessionId, key) {
      const made = await put(nameOf(sessionId, key), { key }, 'wx');
      if (made === undefined) return 'unavailable';
      return made ? 'ours' : 'taken';
    },
    /** Whether anyone claimed it; a folder that cannot be read counts as claimed, because only a free claim lets something be typed. */
    async has(sessionId, key) {
      const name = nameOf(sessionId, key);
      if (!dir) return memory.has(name);
      return fs.promises.access(path.join(dir, name)).then(() => true, (err) => !(err && err.code === 'ENOENT'));
    },
    /** Remove the claims older than `maxAgeMs`. O(claims in the folder). */
    async sweep(maxAgeMs, now = Date.now()) {
      if (!dir) return;
      for (const name of await fs.promises.readdir(dir).catch(() => [])) {
        const file = path.join(dir, name);
        const st = name.endsWith('.json') ? await fs.promises.lstat(file).catch(() => undefined) : undefined;
        if (st && st.isFile() && now - st.mtimeMs > maxAgeMs) await fs.promises.unlink(file).catch(() => undefined);
      }
    },
    /** Give a claim back: nothing was done under it. */
    async release(sessionId, key) {
      const name = nameOf(sessionId, key);
      if (!dir) memory.delete(name);
      else await fs.promises.unlink(path.join(dir, name)).catch(() => undefined);
    },
    /** The compaction for `key` ended: at `boundary` (its uuid), or without one (`failed`). */
    settle: async (sessionId, key, { boundary = null, failed = false } = {}) => (await put(nameOf(sessionId, key), { key, boundary, failed }, 'w')) === true,
    /** Every claim of the session. */
    async list(sessionId) {
      const prefix = `${hash(sessionId)}.`;
      if (!dir) return [...memory].filter(([name]) => name.startsWith(prefix)).map(([, claim]) => claim);
      const names = (await fs.promises.readdir(dir).catch(() => [])).filter((name) => name.startsWith(prefix));
      const claims = await Promise.all(names.map((name) => fs.promises.readFile(path.join(dir, name), 'utf8').then(JSON.parse).catch(() => null)));
      return claims.filter((c) => c && typeof c.key === 'string');
    },
  };
}

module.exports = { createClaims };
