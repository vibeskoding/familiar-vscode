'use strict';
// The licence texts of everything inside the bundled Mermaid file (mermaid.min.js is prebuilt, and the library's own notices file names
// only code ported into its source). The list comes from the file's source map, and from the maps of @mermaid-js/parser, whose chunks
// carry their own bundled packages. A package without a licence text fails the build. Node only: build.js and its test.
const fs = require('fs');
const path = require('path');

const MODULES = 'node_modules';
const MAP = path.join(MODULES, 'mermaid', 'dist', 'mermaid.min.js.map');
const PARSER_CHUNKS = path.join(MODULES, '@mermaid-js', 'parser', 'dist', 'chunks', 'mermaid-parser.core');
/** Texts kept here for a bundled package that is not installed (or not in the bundled major version): `<name>@<major>.txt`, `/` as `+`. */
const KEPT = path.join('src', 'webview', 'renderers', 'mermaid', 'licenses');
/** Bundled inside another package's prebuilt file, so no map names them: vscode-uri (in the parser), and what it carries. */
const INSIDE_PREBUILT = Object.freeze([['vscode-uri', '?']]);
const LICENSE_NAME = /^(licen[cs]e|copying)/i;

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const major = (version) => version.split('.')[0];

/** `[name, version]` of a source map path inside node_modules (version `?` when the path does not say), or undefined. */
function packageOf(source) {
  const from = source.lastIndexOf(`${MODULES}/`);
  if (from < 0) return undefined;
  const [first, second] = source.slice(from + MODULES.length + 1).split('/');
  const name = first.startsWith('@') ? `${first}/${second}` : first;
  const store = /\.pnpm\/([^/]+?)@([^@_/(]+)/.exec(source);
  return [name, store && store[1].replace('+', '/') === name ? store[2] : '?'];
}

/** Every bundled package as sorted `[name, version]` pairs. O(sources). */
function bundledPackages(maps = [MAP, ...fs.readdirSync(PARSER_CHUNKS).filter((f) => f.endsWith('.map')).map((f) => path.join(PARSER_CHUNKS, f))]) {
  const found = new Map(INSIDE_PREBUILT.map(([name, version]) => [`${name}@${version}`, [name, version]]));
  for (const map of maps) {
    for (const source of readJson(map).sources) {
      const pair = packageOf(source);
      if (pair) found.set(pair.join('@'), pair);
    }
  }
  return [...found.values()].sort((a, b) => a.join('@').localeCompare(b.join('@')));
}

/** Every installed package folder by name, nested ones included. O(installed packages). */
function installed(dir = MODULES, found = new Map()) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    if (entry.name.startsWith('@')) {
      installed(path.join(dir, entry.name), found);
      continue;
    }
    const folder = path.join(dir, entry.name);
    const manifest = path.join(folder, 'package.json');
    if (fs.existsSync(manifest)) {
      const { name, version } = readJson(manifest);
      if (name && version) found.set(name, [...(found.get(name) || []), { folder, version }]);
    }
    const nested = path.join(folder, MODULES);
    if (fs.existsSync(nested)) installed(nested, found);
  }
  return found;
}

/** The licence file of `name` at `version`: installed at that version, else at that major, else the text kept here. Throws without one. */
function licenseFile(name, version, folders, kept = KEPT) {
  const candidates = folders.get(name) || [];
  const match = candidates.find((c) => c.version === version) || candidates.find((c) => version === '?' || major(c.version) === major(version));
  const own = match && fs.readdirSync(match.folder).find((f) => LICENSE_NAME.test(f));
  if (own) return path.join(match.folder, own);
  const file = path.join(kept, `${name.replace('/', '+')}@${version === '?' ? 'any' : major(version)}.txt`);
  if (fs.existsSync(file)) return file;
  throw new Error(`no licence text for the bundled package ${name}@${version}: add ${file}`);
}

/** `[[heading, file]]` for every bundled package, the shape of build.js `licenses`. */
function notices(packages = bundledPackages(), folders = installed()) {
  return packages.map(([name, version]) => {
    const file = licenseFile(name, version, folders);
    return [version === '?' ? name : `${name} ${version}`, file];
  });
}

module.exports = { bundledPackages, installed, licenseFile, notices, packageOf };
