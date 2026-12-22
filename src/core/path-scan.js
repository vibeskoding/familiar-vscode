'use strict';
// Finds file paths in text, and works out how the panel shows one (docs/chat-panel/design/file-links.md). Platform-neutral: no `vscode`,
// no `fs`, no `path`; the page and the host both use it. The text is untrusted (a reply may be hostile), so the scan is a hand scan with no
// regular expression: it walks the text once, cuts it into words at delimiters and judges each word with a fixed number of passes over that
// word. Time O(length of the text), memory O(number of paths found). A word longer than MAX_WORD is not a path (the longest path an
// operating system takes is 32,767 characters on Windows).

/** The longest word that can be a path: the Windows extended-length limit; every other platform's limit is lower. */
const MAX_WORD = 32767;
/** Extensions that make a bare name (`model.js`) a file; a name with a directory part may carry any short alphanumeric extension. */
const KNOWN_EXT = new Set(('js mjs cjs jsx ts tsx mts cts json jsonc json5 md mdx markdown txt rst css scss sass less html htm xml svg yml yaml toml ini cfg conf env lock log '
  + 'py pyi rb go rs java kt kts swift c h cc cpp hpp cs php sh bash zsh fish ps1 bat cmd sql graphql gql proto vue svelte astro dart lua pl r ex exs erl hs scala clj tf tfvars '
  + 'gradle properties plist csv tsv diff patch map snap vsix png jpg jpeg gif webp ico pdf zip tar gz tgz wasm ipynb gitignore').split(' '));
/** Names of well-known files with no extension (or a leading dot) that count as paths on their own. */
const KNOWN_FILES = new Set(['Dockerfile', 'Makefile', 'Rakefile', 'Gemfile', 'Procfile', 'Vagrantfile', 'LICENSE', 'NOTICE', 'CODEOWNERS', 'Jenkinsfile',
  '.gitignore', '.gitattributes', '.env', '.npmrc', '.nvmrc', '.eslintrc', '.prettierrc', '.editorconfig', '.vscodeignore', '.dockerignore', '.babelrc', '.mailmap']);
/** First directories that make a slash-joined word without an extension (`src/core`) a path. */
const KNOWN_DIRS = new Set(['src', 'lib', 'libs', 'test', 'tests', 'spec', 'docs', 'doc', 'bin', 'dist', 'build', 'out', 'app', 'apps', 'packages', 'scripts', 'tools',
  'media', 'assets', 'public', 'config', 'configs', 'node_modules', 'vendor', 'examples', 'fixtures', 'reviews', 'types', 'static', 'templates', 'cmd', 'internal', 'pkg']);
/** Names of products written with a dot (`Node.js`) that are not files. */
const BRAND_STEMS = new Set(['node', 'next', 'vue', 'react', 'nuxt', 'three', 'd3', 'express', 'chart', 'p5', 'alpine', 'ember', 'backbone', 'angular', 'socket', 'handlebars', 'moment', 'day', 'anime', 'highlight']);
/** Characters that end a word: space-like characters and the quotes and brackets that surround a path in prose. */
const DELIMITERS = new Set([' ', '\t', '\n', '\r', '\f', '\v', '"', "'", '`', '<', '>', ',', ';', '|', '(', ')', '{', '}', '\u00a0', '\u2028', '\u2029', '\u3000', '\u201c', '\u201d', '\u2018', '\u2019']);
const TRAILING = new Set(['.', ',', ';', ':', '!', '?', ')', ']', '}', '>', '"', "'", '*', '\u2026', '\u201d', '\u2019']);
const LEADING = new Set(['[', '*', '@']);

const isDigit = (c) => c >= '0' && c <= '9';
const isLetter = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
const isAlnum = (c) => isDigit(c) || isLetter(c);
/** True for a character a path must not hold: C0 and C1 controls (NUL, newline, escape), the Unicode line and paragraph separators, and bidirectional controls and isolates. */
function unsafeChar(code) {
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029 || (code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069) || code === 0xfeff;
}
function hasUnsafe(text) {
  for (let i = 0; i < text.length; i++) if (unsafeChar(text.charCodeAt(i))) return true;
  return false;
}

/** True for `C:\` or `C:/` at the start of `p` (a Windows drive path). */
const hasDrive = (p) => p.length > 2 && isLetter(p[0]) && p[1] === ':' && (p[2] === '\\' || p[2] === '/');
/**
 * True for a UNC share, a device path or an extended-length path (`\\host\share`, `\\?\C:\x`, `\\.\pipe`, `//host/share`), and for the NT form
 * `\??\UNC\host\share` that Windows reads the same way although it starts with one separator: never opened (it would touch the network or a device).
 */
const isNetworkPath = (p) => (p.length > 1 && (p[0] === '\\' || p[0] === '/') && (p[1] === '\\' || p[1] === '/')) || /^[\\/]\?\?[\\/]/.test(p);
/** True for an absolute path of either platform. */
const isAbsolute = (p) => (p[0] === '/' && !isNetworkPath(p)) || hasDrive(p);

/** `{ line, col, cut }` of a `:12`, `:12:5` suffix at the end of `word` (`cut` is where the suffix starts), or undefined. */
function colonSuffix(word) {
  let end = word.length;
  let i = end;
  while (i > 0 && isDigit(word[i - 1])) i--;
  if (i === end || i === 0 || word[i - 1] !== ':') return undefined;
  let line = Number(word.slice(i, end));
  let col;
  let cut = i - 1;
  // `:line:col`: the number before is the line, this one the column.
  end = cut;
  i = end;
  while (i > 0 && isDigit(word[i - 1])) i--;
  if (i < end && i > 0 && word[i - 1] === ':') {
    col = line;
    line = Number(word.slice(i, end));
    cut = i - 1;
  }
  // `:12-20`: a range; the line is its start.
  return { line, col, cut };
}

/** `{ line, col }` of a `#L10`, `#L10-20`, `#L10-L20` or `#L10C5` anchor (the text after `#`), or an empty object. */
function anchorLine(anchor) {
  if (anchor[0] !== 'L' || !isDigit(anchor[1] || '')) return {};
  let i = 1;
  while (i < anchor.length && isDigit(anchor[i])) i++;
  const line = Number(anchor.slice(1, i));
  if (anchor[i] === 'C' && isDigit(anchor[i + 1] || '')) {
    let j = i + 1;
    while (j < anchor.length && isDigit(anchor[j])) j++;
    return { line, col: Number(anchor.slice(i + 1, j)) };
  }
  return { line };
}

/** The extension of the last segment `name` (without its dot), or '' when it has none; a leading dot alone is not an extension. */
function extOf(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1) : '';
}

/** True when the segment is only digits and dots (`1.2.3`, `3.14`): a number, never a file. */
function isNumberLike(name) {
  for (let i = 0; i < name.length; i++) if (!isDigit(name[i]) && name[i] !== '.') return false;
  return name.length > 0;
}

/** True when `ext` is 1 to 8 letters or digits with at least one letter (`js`, `mp3`; not `4`). */
function plausibleExt(ext) {
  if (ext.length < 1 || ext.length > 8) return false;
  let letter = false;
  for (let i = 0; i < ext.length; i++) {
    if (!isAlnum(ext[i])) return false;
    if (isLetter(ext[i])) letter = true;
  }
  return letter;
}

/** True when a first segment looks like a host name (`example.com`): a dot, a letter-only top level of two or more letters that is not a file extension. */
function looksLikeHost(segment) {
  const dot = segment.lastIndexOf('.');
  if (dot <= 0 || segment[0] === '.') return false;
  const tld = segment.slice(dot + 1);
  if (tld.length < 2 || KNOWN_EXT.has(tld.toLowerCase())) return false;
  for (let i = 0; i < tld.length; i++) if (!isLetter(tld[i])) return false;
  return true;
}

/** True for a pattern (`*.txt`, `file?.log`): it names no one path. */
const isGlob = (p) => p.indexOf('*') >= 0 || p.indexOf('?') >= 0;

/**
 * Judge a path-shaped base (no line suffix, no anchor). Returns true when it is a path the panel links. Rules, in order:
 * no `@` before the first slash (an address), no `://` or other colon (a URL, a host:port), no network or device form; then an absolute path
 * needs two segments or a known extension; `./` and `../` always count; a trailing slash counts; a word with a slash needs a known extension
 * or a plausible one with a directory part, a known first directory or a leading `.` or `~`; a bare word needs a known extension or file name.
 */
function plausible(base) {
  if (!base || isNetworkPath(base) || isGlob(base)) return false;
  const flat = base.indexOf('\\') < 0 ? base : base.split('\\').join('/');
  const drive = hasDrive(base);
  const colon = flat.indexOf(':');
  if (colon >= 0 && !(drive && colon === 1)) return false;
  if (flat.indexOf('@') >= 0 && (flat.indexOf('/') < 0 || flat.indexOf('@') < flat.indexOf('/'))) return false;
  const slash = flat.lastIndexOf('/');
  const last = flat.slice(slash + 1);
  const ext = extOf(last);
  const known = KNOWN_EXT.has(ext.toLowerCase()) || KNOWN_FILES.has(last);
  const absolute = flat[0] === '/' || drive;
  if (absolute) {
    const body = drive ? flat.slice(3) : flat.slice(1);
    if (!body) return false;
    return body.indexOf('/') >= 0 || known || (plausibleExt(ext) && !isNumberLike(last));
  }
  if (flat.startsWith('./') || flat.startsWith('../')) return flat.length > (flat[1] === '/' ? 2 : 3);
  // A second separator after `~/` is no home path: joined to the home it can name a network share.
  if (flat.startsWith('~/')) return flat.length > 2 && flat[2] !== '/';
  if (slash < 0) {
    if (KNOWN_FILES.has(flat)) return true;
    if (flat[0] === '.') return KNOWN_FILES.has(flat);
    return KNOWN_EXT.has(ext.toLowerCase()) && !BRAND_STEMS.has(flat.slice(0, flat.lastIndexOf('.')).toLowerCase());
  }
  const first = flat.slice(0, flat.indexOf('/'));
  if (!first || looksLikeHost(first) || isNumberLike(first)) return false;
  if (last === '') {
    for (let i = 0; i < flat.length; i++) if (isLetter(flat[i])) return true;
    return false;
  }
  if (isNumberLike(last)) return false;
  return known || (plausibleExt(ext) && ext.length >= 1) || KNOWN_DIRS.has(first) || first[0] === '.';
}

/**
 * Judge one word. `word` has no delimiter in it and no trailing punctuation. Returns `{ path, line, col, suffix }` (`path` as written, `suffix` the
 * text after it: `:12:5`, `#L10-20`, `#install`) or undefined when the word is not a path.
 */
function judge(word, accept = plausible) {
  if (word.length < 2 || word.length > MAX_WORD || hasUnsafe(word)) return undefined;
  let base = word;
  let line;
  let col;
  const hash = word.indexOf('#');
  if (hash > 0) {
    base = word.slice(0, hash);
    ({ line, col } = anchorLine(word.slice(hash + 1)));
  } else if (hash === 0) {
    return undefined;
  } else {
    const found = colonSuffix(word);
    if (found) {
      base = word.slice(0, found.cut);
      line = found.line;
      col = found.col;
    }
  }
  if (!accept(base)) return undefined;
  const out = { path: base, suffix: word.slice(base.length) };
  if (line !== undefined) out.line = line;
  if (col !== undefined) out.col = col;
  return out;
}

/** `judge` for a word with the punctuation of prose around it removed (the front `[` `*` `@` and the back `.` `,` `)` and the like). */
function trimmed(text, from, to) {
  let a = from;
  let b = to;
  while (a < b && LEADING.has(text[a])) a++;
  // Looked for once, inside the word only: a search back from every trailing `]` reads the whole text again each time.
  const open = text.slice(a, b).indexOf('[');
  while (b > a && TRAILING.has(text[b - 1])) {
    // A closing bracket that matches one inside the word belongs to it (`[id]`).
    if (text[b - 1] === ']' && open >= 0 && a + open < b) break;
    // `dir/*` is a glob, not the folder.
    if (text[b - 1] === '*' && text[b - 2] === '/') break;
    b--;
  }
  return { a, b };
}

/**
 * The paths in `text`, in order: `[{ start, end, path, line?, col?, suffix }]` with `text.slice(start, end)` the path as written plus its suffix. Time
 * O(text.length). A word that is not a path, or holds a control, bidirectional or NUL character, or names a network or device share, is skipped.
 */
function scanPaths(text) {
  const out = [];
  const length = text.length;
  let i = 0;
  while (i < length) {
    if (DELIMITERS.has(text[i])) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < length && !DELIMITERS.has(text[j])) j++;
    if (j - i <= MAX_WORD + 64) {
      const { a, b } = trimmed(text, i, j);
      const hit = b > a ? judge(text.slice(a, b)) : undefined;
      if (hit) out.push({ start: a, end: b, ...hit });
    }
    i = j;
  }
  return out;
}

/** The path of `text` when the whole of it (trimmed) is one path, else undefined: the test for an inline code span. */
function pathOf(text) {
  const t = String(text).trim();
  if (!t || t.length > MAX_WORD + 64) return undefined;
  for (let i = 0; i < t.length; i++) if (DELIMITERS.has(t[i])) return undefined;
  const { a, b } = trimmed(t, 0, t.length);
  if (a !== 0 || b !== t.length) return undefined;
  const hit = judge(t);
  return hit ? { start: 0, end: t.length, ...hit } : undefined;
}

// ---------- display ----------

/** True when `p` is a Windows path (a drive letter or a backslash): compared without case, with `\` and `/` the same. */
const isWindows = (p) => hasDrive(p) || (p.indexOf('\\') >= 0 && p.indexOf('/') < 0);

/** The segments of `p` after `.` and `..` are resolved lexically (a `..` at the top is dropped), with `\` read as `/`. O(length). */
function segments(p) {
  const out = [];
  for (const part of p.split(/[\\/]/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out;
}

/** The part of absolute `abs` under absolute `base` as segments, or undefined when `abs` is not inside it. */
function below(abs, base) {
  if (!base || !isAbsolute(base)) return undefined;
  const fold = isWindows(abs) || isWindows(base);
  const same = fold ? (x, y) => x.toLowerCase() === y.toLowerCase() : (x, y) => x === y;
  const a = segments(abs);
  const b = segments(base);
  if (hasDrive(abs) !== hasDrive(base) || a.length < b.length) return undefined;
  for (let i = 0; i < b.length; i++) if (!same(a[i], b[i])) return undefined;
  return a.slice(b.length);
}

/**
 * A candidate the word rules above do not accept (`src/vscode`, `docs/chat-panel`): one word with a slash or backslash, a letter or digit, and no URL,
 * network or device form. The panel links a candidate only when the host finds it (file-links.js), so a wrong guess stays plain text. O(length).
 */
function loosePlausible(base) {
  // A second separator after `~` is no home path: joined to the home it can name a network share.
  if (/^~[\\/]{2}/.test(base)) return false;
  if (isNetworkPath(base) || isGlob(base) || (base.indexOf('/') < 0 && base.indexOf('\\') < 0)) return false;
  const colon = base.indexOf(':');
  if (colon >= 0 && !(colon === 1 && hasDrive(base))) return false;
  for (let i = 0; i < base.length; i++) if (isAlnum(base[i]) || base.charCodeAt(i) > 0x7f) return true;
  return false;
}

/** `pathOf` for an inline code span: the same answer, else a loose candidate. O(length). */
function codePathOf(text) {
  const found = pathOf(text);
  if (found) return found;
  const t = String(text).trim();
  if (t.length > MAX_WORD) return undefined;
  for (let i = 0; i < t.length; i++) if (DELIMITERS.has(t[i])) return undefined;
  const hit = judge(t, loosePlausible);
  return hit ? { start: 0, end: t.length, ...hit } : undefined;
}

/** True for the file part of a Markdown link: any local name, but no scheme, host, network or device form, or pattern. O(length). */
function linkPlausible(base) {
  if (!base || isNetworkPath(base) || isGlob(base) || /^~[\\/]{2}/.test(base)) return false;
  const colon = base.indexOf(':');
  return colon < 0 || (colon === 1 && hasDrive(base));
}

/**
 * The local path of a Markdown link target `href` (`[x](docs/a%20b.md#L3)`), as `judge` gives it, or undefined: an address, an anchor or a share is
 * not one. The host still checks that the file exists before the panel links it. O(length).
 */
function linkPathOf(href) {
  let text = String(href);
  try {
    text = decodeURIComponent(text);
  } catch {
    // A stray `%` is part of the name.
  }
  return judge(text, linkPlausible);
}

/**
 * How the panel shows `written` (a path as the text wrote it): relative to `cwd` when it lies inside it, `~/…` when it lies under `home` but
 * outside the project, else exactly as written. A relative path is never changed. Pure; O(length).
 */
function displayPath(written, { cwd, home } = {}) {
  if (!isAbsolute(written)) return written;
  const inside = below(written, cwd);
  if (inside) return inside.length ? inside.join('/') : '.';
  const underHome = below(written, home);
  if (underHome && underHome.length) return `~/${underHome.join('/')}`;
  return written;
}

/** The length of `text` without trailing separators. O(trailing run). */
function trimEnd(text) {
  let n = text.length;
  while (n > 1 && (text[n - 1] === '/' || text[n - 1] === '\\')) n--;
  return n;
}

/** The absolute path the tooltip shows for `written`: absolute as is, `~` against `home`, a relative one joined to `cwd` (lexically; the host resolves symlinks when the file is checked). */
function absoluteOf(written, { cwd, home } = {}) {
  if (isAbsolute(written)) return written;
  const sep = cwd && cwd.indexOf('\\') >= 0 && cwd.indexOf('/') < 0 ? '\\' : '/';
  if (written.startsWith('~/')) return home ? `${home.slice(0, trimEnd(home))}${sep}${written.slice(2)}` : written;
  if (!cwd || !isAbsolute(cwd)) return written;
  const root = hasDrive(cwd) ? cwd.slice(0, 2) : '';
  const joined = segments(`${cwd}/${written}`);
  const rest = root ? joined.slice(1) : joined;
  return root ? `${root}${sep}${rest.join(sep)}` : `/${rest.join('/')}`;
}

module.exports = { scanPaths, pathOf, codePathOf, linkPathOf, displayPath, absoluteOf, isAbsolute, isNetworkPath, hasUnsafe, MAX_WORD, KNOWN_EXT };
