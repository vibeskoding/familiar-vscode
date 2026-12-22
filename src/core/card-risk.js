'use strict';
// The three risk hints under the verbatim input of a card (FC-CRD-10): "Deletes files", "Uses the network", "Outside the project"
// (no `vscode` import). The hints are a guide that is built from the text of a command and the target of a file tool; a missing hint
// never means that a request is safe, and nothing here decides which choice is offered or focused. Complexity: O(length of the
// command), with the command capped by the request size limit; no backtracking pattern runs over unbounded input.
const nodePath = require('path');
const os = require('os');
const ids = require('./ids');

const FILE_TOOLS = Object.freeze({ Write: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path', Read: 'file_path' });
/** Words that run another command; the word after them is the command that counts. */
const PREFIXES = new Set(['sudo', 'doas', 'command', 'env', 'time', 'nice', 'nohup', 'xargs', 'exec', 'then', 'do', 'else', 'builtin', 'ionice', 'timeout']);
const DELETERS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'del', 'erase', 'rd', 'truncate', 'remove-item', 'ri']);
const NETWORK = new Set([
  'curl', 'wget', 'nc', 'ncat', 'netcat', 'ssh', 'scp', 'sftp', 'ftp', 'telnet', 'rsync', 'socat', 'invoke-webrequest', 'invoke-restmethod', 'iwr', 'irm', 'gh', 'aria2c',
]);
/** Commands that reach the network only with one of their sub commands. */
const NETWORK_SUB = Object.freeze({
  git: ['clone', 'fetch', 'pull', 'push', 'ls-remote', 'submodule'],
  npm: ['install', 'i', 'add', 'publish', 'update', 'ci', 'view', 'audit'],
  pnpm: ['install', 'i', 'add', 'publish', 'update', 'dlx'],
  yarn: ['install', 'add', 'publish', 'upgrade', 'dlx'],
  bun: ['install', 'i', 'add', 'update'],
  npx: [''],
  pip: ['install', 'download'],
  pip3: ['install', 'download'],
  cargo: ['install', 'fetch', 'publish', 'update'],
  go: ['get', 'install', 'mod'],
  brew: ['install', 'update', 'upgrade'],
  apt: ['install', 'update', 'upgrade'],
  'apt-get': ['install', 'update', 'upgrade'],
});
const SEGMENT_BREAK = /[;&|\n`()]|\$\(/;
const TOKEN = /"([^"]*)"|'([^']*)'|(\S+)/g;
const URL_IN_TEXT = /\b(?:https?|ftp|ssh|git|s3):\/\/[^\s'"]+/i;
const PATH_WORD = /^(?:\/|~(?:\/|$)|\.{1,2}(?:\/|\\|$)|\$\{?HOME\}?(?:\/|$)|[A-Za-z]:[\\/])/;
const DEV_NULLS = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/stdin', '/dev/tty']);
const REDIRECT_PREFIX = /^\d*[<>]+&?/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

const words = (segment) => [...segment.matchAll(TOKEN)].map((m) => (m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]));
const baseName = (word) => word.replace(/^.*[\\/]/, '').toLowerCase().replace(/\.exe$/, '');

/** The command word and its arguments of one segment: leading assignments and wrapper words are skipped. */
function commandOf(segment) {
  const list = words(segment);
  let at = 0;
  while (at < list.length && (ASSIGNMENT.test(list[at]) || PREFIXES.has(baseName(list[at])) || (list[at].startsWith('-') && at > 0 && PREFIXES.has(baseName(list[at - 1]))))) at += 1;
  return at < list.length ? { name: baseName(list[at]), args: list.slice(at + 1) } : undefined;
}

const GIT_DELETES = /(?:^|[\s;&|])git\s+(?:clean|rm)\b/i;
// Blanks before the redirect stay on its own line: a pattern that lets them cross lines is retried from every blank line.
const EMPTYING_REDIRECT = /(?:^|[;&|\n])[ \t\r]*(?::[ \t\r]*)?>(?!>)\s*[^\s&>|]/;
/** Where one `find` command ends: a shell separator, or a line break that does not lead straight into `-delete`. */
const FIND_BREAK = /[;&|]|\n(?!-delete\b)/;
const FIND_ACTIONS = new Set(['-delete', '-exec', '-execdir']);

/** True when a `find` of the text has `-delete` after it. Two linear steps per command: one pattern for both is retried at every `find`. */
function findDeletes(command) {
  return command.split(FIND_BREAK).some((part) => {
    const found = /(?:^|\s)find\b/i.exec(part);
    return Boolean(found) && /\s-delete\b/i.test(part.slice(found.index + found[0].length));
  });
}

/** True when the shell text removes or empties files or folders. O(length). */
function deletes(command) {
  if (GIT_DELETES.test(command) || EMPTYING_REDIRECT.test(command) || findDeletes(command)) return true;
  return command.split(SEGMENT_BREAK).some((segment) => {
    const cmd = commandOf(segment);
    if (!cmd) return false;
    return DELETERS.has(cmd.name) || (cmd.name === 'find' && cmd.args.some((a) => FIND_ACTIONS.has(a)) && /\brm\b/.test(segment));
  });
}

/** True when the shell text sends or fetches data over a network. */
function usesNetwork(command) {
  if (URL_IN_TEXT.test(command)) return true;
  return command.split(SEGMENT_BREAK).some((segment) => {
    const cmd = commandOf(segment);
    if (!cmd) return false;
    if (NETWORK.has(cmd.name)) return true;
    const subs = NETWORK_SUB[cmd.name];
    if (!subs) return false;
    const sub = cmd.args.find((a) => !a.startsWith('-')) || '';
    return subs.includes(sub);
  });
}

/** The absolute form of a path word, or undefined when the word is not a path we can place (a variable other than HOME, a URL, a flag). */
function placed(word, cwd, home, p) {
  let value = word.replace(REDIRECT_PREFIX, '');
  const eq = value.startsWith('-') ? value.indexOf('=') : -1;
  if (eq > 0) value = value.slice(eq + 1);
  if (!value || value.startsWith('-') || value.includes('://') || DEV_NULLS.has(value) || !PATH_WORD.test(value)) return undefined;
  if (/^\$\{?HOME\}?/.test(value)) value = value.replace(/^\$\{?HOME\}?/, home);
  else if (value === '~' || value.startsWith('~/')) value = home + value.slice(1);
  return p.resolve(cwd, value);
}

/** True when `target` lies outside every one of `folders`. */
const outside = (target, folders, p) => !folders.some((folder) => ids.isInside(target, folder, p));

/** True when a path in the shell text lies outside the session's folders. Relative paths are placed from `cwd`. */
function pathOutside(command, { cwd, folders, home, p }) {
  return command.split(SEGMENT_BREAK).some((segment) => words(segment).some((word) => {
    const target = placed(word, cwd, home, p);
    return target !== undefined && outside(target, folders, p);
  }));
}

/** Characters that draw nothing: removed before the words are read, so `r<zero-width>m` is still `rm` and a path behind a bidi mark is still a path. */
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;

/** The command of a Bash-like request exactly as written, or undefined for another tool. */
function rawCommand(toolName, toolInput) {
  return (toolName === 'Bash' || toolName === 'PowerShell') && typeof toolInput.command === 'string' ? toolInput.command : undefined;
}

/** The command as the hints read it (invisible characters removed), or undefined for another tool. */
function commandText(toolName, toolInput) {
  const command = rawCommand(toolName, toolInput);
  return command === undefined ? undefined : command.replace(INVISIBLE, '');
}

/** The file a file tool writes to, or undefined. */
function targetOf(toolName, toolInput) {
  const key = FILE_TOOLS[toolName];
  return key && typeof toolInput[key] === 'string' ? toolInput[key] : undefined;
}

/**
 * The risk hints of a request, in the fixed order `delete`, `net`, `outside` (at most three keys). `folders` are the session's
 * folders, folders added later included; with none known, the session's `cwd` is the only one. `p` and `home` are test seams.
 */
function risks({ toolName, toolInput, cwd, folders = [], p = nodePath, home = os.homedir() }) {
  const roots = [...new Set([cwd, ...folders].filter((f) => ids.isAbsolutePath(f, p)))];
  const out = [];
  const command = commandText(toolName, toolInput);
  if (command !== undefined && deletes(command)) out.push('delete');
  if (command !== undefined && usesNetwork(command)) out.push('net');
  if (!roots.length) return out;
  const base = ids.isAbsolutePath(cwd, p) ? cwd : roots[0];
  const target = targetOf(toolName, toolInput);
  const farFile = target !== undefined && ids.isAbsolutePath(p.resolve(base, target), p) && outside(p.resolve(base, target), roots, p);
  if (farFile || (command !== undefined && pathOutside(command, { cwd: base, folders: roots, home, p }))) out.push('outside');
  return out;
}

module.exports = { risks, deletes, usesNetwork, targetOf, commandText, rawCommand };
