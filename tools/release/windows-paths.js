'use strict';
// A test that hands "/w" to a function that wants an absolute folder passes on Linux and macOS and fails on Windows, where a path needs a
// drive (`core/ids.js`, `isAbsolutePath`). The 2.2.0 release PR was the first Windows run of such a test. This check finds it on any system.
//
// Narrow on purpose: most "/w" literals in the tests are only text (a transcript's `cwd`, a label) and work everywhere. Reported is a
// Unix-only literal that reaches a function of `src/` which THROWS on a folder that is not absolute; the list of those functions is read from
// `src/` itself, so it cannot fall behind the code. Not reported: a literal inside `path.resolve(...)`, a call that chooses its own path
// flavour or platform (it then behaves the same everywhere), and a test whose first line names `win32` or `POSIX` (skipped there). The literal
// may be written in the call or be a `const` of the same file.
// Time O(total size of src and test), space O(size of one file).
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const UNIX_ONLY = /^(['"`])\/(?!\/)/;
const DECLARATION = /^(?:async )?function\*? (\w+)\(([^\n]*)\) \{$/gm;
const GUARD = /!(?:ids\.)?isAbsolutePath\(([\w.]+)[^\n]*?(?:\) throw\b|\) \{\s*\n\s*throw\b)/g;
/** A parameter by which the caller chooses the path rules: `p = path`, `platform = process.platform`. */
const FLAVOUR = /=\s*(?:path|process\.platform)$/;
const OPENERS = '([{';
const CLOSERS = ')]}';

/** The index just after the string that opens at `text[at]`. O(length of the string). */
function pastString(text, at) {
  const quote = text[at];
  for (let i = at + 1; i < text.length; i += 1) {
    if (text[i] === '\\') i += 1;
    else if (text[i] === quote) return i + 1;
  }
  return text.length;
}

/** The comma-separated parts of the bracketed list that starts after an opener at `text[from - 1]`, trimmed. O(length of the list). */
function partsOf(text, from) {
  const parts = [];
  let depth = 0;
  let start = from;
  let i = from;
  while (i < text.length) {
    const c = text[i];
    if (c === '\'' || c === '"' || c === '`') {
      i = pastString(text, i);
      continue;
    }
    if (text.startsWith('//', i)) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
      continue;
    }
    if (OPENERS.includes(c)) depth += 1;
    else if (CLOSERS.includes(c)) {
      if (depth === 0) break;
      depth -= 1;
    } else if (c === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
    i += 1;
  }
  parts.push(text.slice(start, i).trim());
  return parts.filter(Boolean);
}

/** Where the folder `name` of a guard sits in the parameter list: `{ index, key }`, or undefined when it is not a parameter. */
function placeOf(params, name) {
  const [head, member] = name.split('.');
  for (const [index, param] of params.entries()) {
    if (param.startsWith('{')) {
      const keys = partsOf(param, 1).map((part) => part.split(/[=:]/)[0].trim());
      if (keys.includes(head)) return { index, key: head };
    } else if (param.split('=')[0].trim() === head) {
      return { index, key: member };
    }
  }
  return undefined;
}

/**
 * `Map(function name → { places: [{ index, key }], flavour })`: the arguments of `sources` (file texts) that throw unless they are absolute
 * folders, and the position of the parameter that chooses the path rules (-1: the function has none).
 */
function strictArguments(sources) {
  const strict = new Map();
  for (const text of sources) {
    const declarations = [...text.matchAll(DECLARATION)];
    for (const [at, found] of declarations.entries()) {
      const [, name, parameters] = found;
      const body = text.slice(found.index, declarations[at + 1] ? declarations[at + 1].index : text.length);
      const params = partsOf(parameters, 0);
      const places = [...body.matchAll(GUARD)].map((guard) => placeOf(params, guard[1])).filter(Boolean);
      if (places.length) strict.set(name, { places, flavour: params.findIndex((param) => FLAVOUR.test(param)) });
    }
  }
  return strict;
}

/** The text of the value an argument (or its property `key`) has, or undefined when the call does not spell it out. */
function valueOf(argument, key) {
  if (argument === undefined) return undefined;
  if (!key) return argument;
  if (!argument.startsWith('{')) return undefined;
  for (const part of partsOf(argument, 1)) {
    if (part === key) return key;
    const named = part.startsWith(`${key}:`) ? part.slice(key.length + 1).trim() : undefined;
    if (named !== undefined) return named;
  }
  return undefined;
}

/** True when `at` lies in a string or a line comment of its own line: sample code, not a call. O(length of the line). */
function quoted(text, at) {
  let i = text.lastIndexOf('\n', at) + 1;
  while (i < at) {
    if (text.startsWith('//', i)) return true;
    if (text[i] === '\'' || text[i] === '"' || text[i] === '`') {
      i = pastString(text, i);
      if (i > at) return true;
    } else {
      i += 1;
    }
  }
  return false;
}

/** True when the test around `at` says in its first line that Windows does not run it. */
function skippedOnWindows(text, at) {
  const start = text.lastIndexOf('\ntest(', at);
  if (start < 0) return false;
  return /win32|posix/i.test(text.slice(start + 1, text.indexOf('\n', start + 1)));
}

/** The Unix-only folders of one test file, as `{ line, call, literal }`. */
function unixFolders(text, strict) {
  if (!strict.size) return [];
  const constants = new Map([...text.matchAll(/^\s*const (\w+) = (['"`]\/[^\n]*?['"`]);/gm)].map((m) => [m[1], m[2]]));
  const calls = new RegExp(`(?<!function )\\b(${[...strict.keys()].join('|')})\\(`, 'g');
  const found = [];
  for (const call of text.matchAll(calls)) {
    const args = partsOf(text, call.index + call[0].length);
    const { places, flavour } = strict.get(call[1]);
    if ((flavour >= 0 && args.length > flavour) || quoted(text, call.index) || skippedOnWindows(text, call.index)) continue;
    for (const { index, key } of places) {
      const written = valueOf(args[index], key);
      const literal = constants.get(written) || written;
      if (literal && UNIX_ONLY.test(literal)) found.push({ line: text.slice(0, call.index).split('\n').length, call: call[1], literal });
    }
  }
  return found;
}

const textsUnder = (root, pattern) => fs.globSync(pattern, { cwd: root }).sort().map((file) => ({ file: file.split(path.sep).join('/'), text: fs.readFileSync(path.join(root, file), 'utf8') }));

/** The problems of the tree at `root`, one sentence per Unix-only folder. */
function checkWindowsPaths(root = ROOT) {
  const strict = strictArguments(textsUnder(root, 'src/**/*.js').map((s) => s.text));
  if (!strict.size) return ['the Windows path check found no function in src/ that wants an absolute folder: its pattern no longer matches the code'];
  return textsUnder(root, 'test/**/*.js').flatMap(({ file, text }) => unixFolders(text, strict).map(({ line, call, literal }) => (
    `${file}:${line} passes ${literal} to ${call}(), which wants an absolute folder and refuses it on Windows; write path.resolve(${literal})`)));
}

module.exports = { checkWindowsPaths, strictArguments, unixFolders };
