'use strict';
// Every file of this checkout that a set of files loads, directly or through others (their literal relative `require` calls), so a release
// check can watch what code depends on instead of a list kept by hand. The barrel `src/core/index.js` is followed only for the names a file
// takes from it (`const { host, ids } = require('../core')`); taken whole, for all of them. A `require` in a comment only adds a file.
// Time O(total size of the files).
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const BARREL = 'src/core/index.js';
const REQUIRE = /(?:const\s*(\{[^}]*\}|[\w$]+)\s*=\s*)?require\(\s*['"](\.{1,2}(?:\/[^'"]*)?)['"]\s*\)/g;
const ENTRY = /^\s*(?:'([^']+)'|([\w$]+)):\s*require\('(\.\/[^']+)'\)/gm;

const readFile = (file) => (fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file, 'utf8') : undefined);

/** `{ name: file }` of the modules the barrel hands out. */
function barrelEntries(text) {
  return Object.fromEntries([...String(text || '').matchAll(ENTRY)].map((m) => [m[1] || m[2], path.posix.join('src/core', `${m[3]}.js`)]));
}

/** The file a `require` of `spec` in `from` loads, relative to the root. */
function resolve(from, spec, read, root) {
  const base = path.posix.join(path.posix.dirname(from), spec).replace(/\/$/, '');
  const names = [base, `${base}.js`, `${base}.json`, `${base}/index.js`];
  return names.find((name) => read(path.join(root, name)) !== undefined) || `${base}.js`;
}

/** The files `file` loads itself. */
function loadedBy(file, read, root) {
  const out = [];
  for (const [, taken, spec] of String(read(path.join(root, file)) || '').matchAll(REQUIRE)) {
    const target = resolve(file, spec, read, root);
    out.push(target);
    if (target !== BARREL) continue;
    const entries = barrelEntries(read(path.join(root, BARREL)));
    const names = taken && taken.startsWith('{') ? taken.slice(1, -1).split(',').map((n) => n.split(':')[0].trim()).filter(Boolean) : Object.keys(entries);
    out.push(...names.map((name) => entries[name]).filter(Boolean));
  }
  return out;
}

/** The sorted list of `entries` and everything they load. `read(absoluteFile)` is a seam: the text, or undefined for no such file. */
function localClosure(entries, { root = ROOT, read = readFile } = {}) {
  const seen = new Set(entries);
  const queue = [...seen];
  while (queue.length) {
    const file = queue.pop();
    // The barrel loads everything; what a file takes from it was followed at that file.
    if (file === BARREL) continue;
    for (const next of loadedBy(file, read, root)) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen].sort();
}

module.exports = { localClosure };
