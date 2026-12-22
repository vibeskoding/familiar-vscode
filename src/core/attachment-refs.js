'use strict';
// Which of the files Familiar wrote for pictures and dropped files (`paste-<hex>.<ext>`, `drop-<hex>/`) are old, and which transcripts still name
// them (no `vscode` import). A sent message holds only the path of such a file, so deleting one that a transcript names loses the picture.
// Complexity: listing is O(files); the search streams each transcript once, O(bytes), holding one chunk, and stops when every name is found.
const fs = require('fs');
const path = require('path');

const OWN_NAME = /^(?:paste-[0-9a-f]{16}\.(?:png|jpg|gif|webp)|drop-[0-9a-f]{16})$/;
const NAMES_IN_TEXT = /paste-[0-9a-f]{16}\.(?:png|jpg|gif|webp)|drop-[0-9a-f]{16}/g;
/** Characters carried over to the next chunk, so a name cut at a chunk end is still seen: longer than any name. */
const OVERLAP = 64;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The names in `dir` that Familiar wrote and that are at least `keepDays` old. */
async function expired(dir, { now, keepDays }) {
  if (!dir) return [];
  const names = (await fs.promises.readdir(dir).catch(() => [])).filter((n) => OWN_NAME.test(n));
  const stats = await Promise.all(names.map((n) => fs.promises.stat(path.join(dir, n)).catch(() => undefined)));
  return names.filter((_, i) => stats[i] && now - stats[i].mtimeMs >= keepDays * DAY_MS);
}

/** Every transcript under `configDir` as `sessionId -> file`, or undefined when they cannot be listed (then nothing is known to be unused). */
async function sessionFiles(configDir) {
  if (!configDir) return undefined;
  const base = path.join(configDir, 'projects');
  try {
    const found = new Map();
    for (const project of await fs.promises.readdir(base, { withFileTypes: true })) {
      if (!project.isDirectory()) continue;
      const folder = path.join(base, project.name);
      for (const name of await fs.promises.readdir(folder)) if (name.endsWith('.jsonl')) found.set(name.slice(0, -'.jsonl'.length), path.join(folder, name));
    }
    return found;
  } catch {
    return undefined;
  }
}

/** `name -> sessionId` for each of `names` that a transcript of `sessions` mentions. Rejects when one cannot be read. */
async function referencedBy(sessions, names) {
  const wanted = new Set(names);
  const found = new Map();
  for (const [sessionId, file] of sessions) {
    if (!wanted.size) break;
    let carry = '';
    for await (const chunk of fs.createReadStream(file, 'latin1')) {
      const text = carry + chunk;
      for (const [name] of text.matchAll(NAMES_IN_TEXT)) if (wanted.delete(name)) found.set(name, sessionId);
      if (!wanted.size) break;
      carry = text.slice(-OVERLAP);
    }
  }
  return found;
}

module.exports = { expired, sessionFiles, referencedBy };
