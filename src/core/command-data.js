'use strict';
// What the views of /permissions, /hooks, /mcp, /config and /memory read (no `vscode` import). Reads only; nothing
// is ever written here. Nothing that can hold a secret leaves this module: no `env` or header value, no token, no command line, no URL path or
// query, except in the `review` of a project's .mcp.json server (a file shared with the repository), and there only values the report's redaction
// finds nothing in. A permission rule, a matcher and a name go through the report's redaction. Project files are read only for a trusted folder and
// never through a link that leaves it (claude-settings.js, safe-path.js). O(files + entries), every file bounded.
const fs = require('fs');
const os = require('os');
const path = require('path');
const settings = require('./claude-settings');
const { filesWithin } = require('./safe-path');
const crypto = require('crypto');
const { redactReport, HIDDEN: SECRET_MARK } = require('./redact');
const { showHidden, hasHidden } = require('./text');

/** The CLI's state file holds every project it saw, so it is far larger than a settings file. */
const STATE_MAX_BYTES = 32 * 1024 * 1024;
const RULE_KINDS = Object.freeze(['allow', 'ask', 'deny']);
const PROGRAM = /^[A-Za-z0-9_.@-]{1,64}$/;
/** Settings whose value is a plain switch, size or name; every other key is shown by name only. */
const SHOWN_KEYS = new Set([
  'model', 'effortLevel', 'theme', 'outputStyle', 'language', 'autoCompactWindow', 'autoCompactEnabled', 'autoMemoryEnabled', 'alwaysThinkingEnabled',
  'verbose', 'cleanupPeriodDays', 'includeCoAuthoredBy', 'fastMode', 'ultracode', 'promptCacheTtl', 'switchModelsOnFlag', 'editorMode', 'tui', 'autoUpdatesChannel',
]);
/** How many folders above the session's own are searched for a CLAUDE.md, as the CLI walks up. */
const MAX_PARENTS = 40;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/** A value as a view shows it: hidden characters as `<U+XXXX>` marks (so the shown text is what is there), then secrets masked. */
const clean = (value) => redactReport(showHidden(String(value)));
/** The hash that names a raw value for a change, so an entry is matched exactly and never by its masked text. */
const fingerprint = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
/** Printable ASCII and the space: nothing else can be told from a look-alike on the page. */
const ASCII_TEXT = /^[\x20-\x7e]*$/;
/**
 * Whether `text` is shown exactly as written: printable ASCII only (a non-ASCII letter can be a look-alike of another), no `${` (the CLI expands
 * it in an MCP entry, mcp.md), no space at either end or doubled (a page collapses them), and nothing the redaction masks. O(length).
 */
const shownExactly = (text) => typeof text === 'string' && ASCII_TEXT.test(text) && !text.includes('${') && !/^ | $| {2}/.test(text) && !hasHidden(text) && clean(text) === text;

async function readObject(file, maxBytes) {
  try {
    const value = JSON.parse(await settings.boundedText(file, maxBytes ? { maxBytes } : {}));
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const exists = (file, fsApi) => fsApi.promises.stat(file).then((st) => st.isFile(), () => false);

/** The files of `cwd` that may be read: inside a trusted folder, and not a link out of it. */
const projectFiles = async (cwd, trusted, names, { fsApi, p, home }) => (cwd && trusted === true ? filesWithin(names.map((n) => p.join(cwd, n)), [cwd, home], { fsApi, p }) : []);

/**
 * The settings files that exist, in the CLI's order (user, project, local): `[{ scope, file, json }]`; `json` is undefined for a file that
 * cannot be read as an object. `trusted` allows the project's two.
 */
async function settingsFiles({ configDir, cwd, root, trusted = false, fsApi = fs, p = path, home = os.homedir() }) {
  const [mine] = await filesWithin([p.join(configDir, 'settings.json')], [configDir, home], { fsApi, p });
  const user = mine && await settings.targetOf(mine, configDir);
  const found = [];
  if (user && await exists(user, fsApi)) found.push({ scope: 'user', file: user });
  // The local file sits at the repository's root (settings-places.js); one an older CLI left in the folder itself is still read.
  // In reading order, later over earlier: the root's local file wins over an older one in the folder (settings.md: "the root file's value applies").
  const own = [['project', cwd, p.join('.claude', 'settings.json')], ['local', cwd, p.join('.claude', 'settings.local.json')], ['local', root || cwd, p.join('.claude', 'settings.local.json')]]
    .filter(([, dir]) => dir).map(([scope, dir, name]) => [scope, p.join(dir, name)]);
  const reachable = new Set(cwd && trusted === true ? await filesWithin(own.map(([, file]) => file), [cwd, root, home].filter(Boolean), { fsApi, p }) : []);
  const seen = new Set([user]);
  for (const [scope, file] of own) {
    // The user's own file is not the project's when the session runs in the home folder.
    if (reachable.has(file) && !seen.has(file) && await exists(file, fsApi)) found.push({ scope, file });
    seen.add(file);
  }
  return Promise.all(found.map(async (f) => ({ ...f, json: await readObject(f.file) })));
}

/**
 * `[{ kind, scope, file, rule, index, fingerprint, exact }]` of the allow, ask and deny lists, and the default mode each file sets. `file` and `index`
 * are where the rule was read and `fingerprint` the hash of its raw text, so a change edits that very entry (the shown text is redacted); `exact` is
 * true when the shown text is the raw text (`shownExactly`).
 */
function permissionsOf(files) {
  const rules = [];
  const modes = [];
  for (const { scope, file, json } of files) {
    const p = json && isObject(json.permissions) ? json.permissions : {};
    for (const kind of RULE_KINDS) (Array.isArray(p[kind]) ? p[kind] : []).forEach((rule, index) => { if (typeof rule === 'string') rules.push({ kind, scope, file, rule: clean(rule), index, fingerprint: fingerprint(rule), exact: shownExactly(rule) }); });
    if (typeof p.defaultMode === 'string') modes.push({ scope, mode: clean(p.defaultMode) });
  }
  return { rules, modes };
}

/**
 * `[{ scope, file, event, matcher, type }]`: one entry per hook handler, and nothing of what it runs (owner, 2026-12-25: the /hooks view shows event,
 * matcher and type only; the settings file shows the rest). Event and matcher pass the hidden-character marks and the redaction. O(hooks).
 */
function hooksOf(files) {
  const out = [];
  for (const { scope, file, json } of files) {
    const hooks = json && isObject(json.hooks) ? json.hooks : {};
    for (const [event, groups] of Object.entries(hooks)) {
      for (const group of Array.isArray(groups) ? groups : []) {
        if (!isObject(group)) continue;
        for (const h of Array.isArray(group.hooks) ? group.hooks : []) {
          out.push({ scope, file, event: clean(event), matcher: typeof group.matcher === 'string' ? clean(group.matcher) : '', type: isObject(h) && typeof h.type === 'string' && PROGRAM.test(h.type) ? h.type : 'other' });
        }
      }
    }
  }
  return out;
}

/** A program path or name as a stdio entry names it: no space, no `=`, no quote. */
const PROGRAM_PATH = /^[A-Za-z0-9_@%+:,./~\\-]{1,4096}$/;

/** The transports a `url` entry may declare (mcp.md, read 2026-12-25; `streamable-http` is an alias of `http`). */
const REMOTE = Object.freeze({ http: 'http', 'streamable-http': 'http', sse: 'sse', ws: 'ws' });

/**
 * A server entry as the CLI reads it (mcp.md, read 2026-12-25): no `type`, or `stdio`, is a stdio server that runs `command`; `http` (or
 * `streamable-http`), `sse` and `ws` connect to `url`. `{ transport, target, ambiguous }`: `target` is the program's file name or the address's host,
 * as a list shows it. An entry the CLI would skip or could read two ways (a `url` with no type, fields of the other transport, an unknown type,
 * nothing plain to run) is `ambiguous`.
 */
function resolveServer(raw) {
  const entry = isObject(raw) ? raw : {};
  const has = (key) => entry[key] !== undefined;
  const type = entry.type === undefined ? 'stdio' : entry.type;
  if (type === 'stdio') {
    const program = typeof entry.command === 'string' ? entry.command.trim() : '';
    const base = path.basename(program);
    const plain = PROGRAM_PATH.test(program) && showHidden(program) === program && !redactReport(program).includes(SECRET_MARK);
    return { transport: 'stdio', target: PROGRAM.test(base) ? clean(base) : '', ambiguous: !plain || has('url') };
  }
  const transport = typeof type === 'string' && Object.prototype.hasOwnProperty.call(REMOTE, type) ? REMOTE[type] : undefined;
  let host = '';
  try {
    host = typeof entry.url === 'string' ? new URL(entry.url).hostname : '';
  } catch {
    host = '';
  }
  if (!transport) return { transport: 'other', target: '', ambiguous: true };
  return { transport, target: host ? clean(host) : '', ambiguous: !host || has('command') || has('args') };
}

/**
 * The keys an entry may hold for its Approve question to show all of it (mcp.md, read 2026-12-25): any other key (`headersHelper`, `oauth`,
 * `timeout`, `alwaysLoad`, an unknown one) is not shown, so such an entry is approved in the terminal.
 */
const REVIEW_KEYS = Object.freeze({ stdio: new Set(['type', 'command', 'args', 'env']), remote: new Set(['type', 'url', 'headers']) });
/** The schemes each remote transport connects with. */
const SCHEMES = Object.freeze({ http: ['http:', 'https:'], sse: ['http:', 'https:'], ws: ['ws:', 'wss:'] });
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,255}$/;
/** An HTTP header name (RFC 9110 token). */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,256}$/;
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;
const isStrings = (value) => Array.isArray(value) && value.every((v) => typeof v === 'string');
const isStringMap = (value, name) => isObject(value) && Object.entries(value).every(([k, v]) => name.test(k) && typeof v === 'string');

/** The rows of a stdio entry, or undefined when a field is not of its type: the program, each argument, each environment variable. */
function stdioRows({ command, args = [], env = {} }) {
  if (typeof command !== 'string' || !PROGRAM_PATH.test(command) || !isStrings(args) || args.includes('') || !isStringMap(env, ENV_NAME)) return undefined;
  return [{ field: 'command', text: command }, ...args.map((text, i) => ({ field: 'arg', n: i + 1, of: args.length, text })), ...Object.entries(env).map(([k, v]) => ({ field: 'env', text: `${k}=${v}`, parts: [k, v] }))];
}

/**
 * The rows of a remote entry, or undefined: the address only when it is printable ASCII, has no user part, uses a scheme of its transport and is
 * written as the URL parser writes it back (so no host, port or path is read other than shown); then each header.
 */
function remoteRows({ url, headers = {} }, transport) {
  if (typeof url !== 'string' || !PRINTABLE_ASCII.test(url) || !isStringMap(headers, HEADER_NAME)) return undefined;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const canonical = parsed.href === url || (parsed.pathname === '/' && !parsed.search && !parsed.hash && parsed.href === `${url}/`);
  if (!canonical || !SCHEMES[transport].includes(parsed.protocol) || parsed.username || parsed.password) return undefined;
  return [{ field: 'url', text: url }, ...Object.entries(headers).map(([k, v]) => ({ field: 'header', text: `${k}: ${v}`, parts: [k, v] }))];
}

/**
 * What an Approve question shows of a project server: `{ transport, rows: [{ field, text, n?, of? }] }` with every value of the entry, each shown
 * exactly as written, or undefined when that is not possible (a key outside its transport's list, a field of the wrong type, a `${` expansion, a
 * value with a hidden, look-alike or masked character or loose spaces): fail closed, the entry is then approved in the terminal. O(entry size).
 */
function reviewOf(raw) {
  if (!isObject(raw)) return undefined;
  const type = raw.type === undefined ? 'stdio' : raw.type;
  const transport = type === 'stdio' ? 'stdio' : typeof type === 'string' && Object.prototype.hasOwnProperty.call(REMOTE, type) ? REMOTE[type] : undefined;
  if (!transport || !Object.keys(raw).every((key) => REVIEW_KEYS[transport === 'stdio' ? 'stdio' : 'remote'].has(key))) return undefined;
  const rows = transport === 'stdio' ? stdioRows(raw) : remoteRows(raw, transport);
  if (!rows || !rows.every((r) => shownExactly(r.text) && (r.parts || []).every(shownExactly))) return undefined;
  return { transport, rows: rows.map(({ parts, ...r }) => r) };
}

/**
 * A server as the views list it. A project server (from .mcp.json, which the repository controls) also carries `fingerprint`, the hash of its whole
 * raw entry, and its `review` when every value can be shown (`reviewOf`): Approve is offered only with a review and acts only on that very entry.
 */
function serverOf(name, raw, scope) {
  const { transport, target, ambiguous } = resolveServer(raw);
  // `key` is the name as the file writes it, kept only when it is exactly what is shown: a name whose shown form dropped or masked a character is
  // never used to act (it could name another server).
  const shown = clean(name);
  const review = scope === 'project' && !ambiguous ? reviewOf(raw) : undefined;
  return {
    name: shown, ...(shown === name ? { key: name } : {}), scope, transport, target, ...(ambiguous ? { ambiguous: true } : {}),
    ...(scope === 'project' ? { fingerprint: fingerprint(JSON.stringify(raw)) } : {}), ...(review ? { review } : {}),
  };
}

/** The CLI keeps its state file beside the default config folder, and inside one that was moved. */
const stateFile = (configDir, home = os.homedir(), p = path) => (p.resolve(configDir) === p.join(home, '.claude') ? p.join(home, '.claude.json') : p.join(configDir, '.claude.json'));

const namesIn = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

/**
 * The approval of each server of a project's .mcp.json as the settings files hold it (settings-reference.md, read 2026-12-24): a name in any
 * `disabledMcpjsonServers` is rejected, whatever approves it; else `enableAllProjectMcpServers: true` or a name in any `enabledMcpjsonServers` approves it;
 * else it waits for the CLI's approval dialog. `(name) => 'rejected' | 'approved' | 'pending'`. O(entries) to build, O(1) per name.
 */
function approvalOf(files) {
  const rejected = new Set();
  const approved = new Set();
  let all = false;
  for (const { json } of files) {
    if (!json) continue;
    for (const name of namesIn(json.disabledMcpjsonServers)) rejected.add(name);
    for (const name of namesIn(json.enabledMcpjsonServers)) approved.add(name);
    if (json.enableAllProjectMcpServers === true) all = true;
  }
  return (name) => (rejected.has(name) ? 'rejected' : all || approved.has(name) ? 'approved' : 'pending');
}

/**
 * The MCP servers the settings name for this folder: user, local (state file) and project (.mcp.json, trusted only). `files` are the settings files
 * (`settingsFiles`); a project server carries its `approval` from them. Whether a server connected is known only to the running CLI and is not read.
 */
async function mcpServers({ configDir, cwd, trusted = false, files = [], fsApi = fs, p = path, home = os.homedir() }) {
  const [kept] = await filesWithin([stateFile(configDir, home, p)], [configDir, home], { fsApi, p });
  const state = kept && await readObject(kept, STATE_MAX_BYTES);
  const project = state && isObject(state.projects) && cwd && isObject(state.projects[cwd]) ? state.projects[cwd] : {};
  const [shared] = await projectFiles(cwd, trusted, ['.mcp.json'], { fsApi, p, home });
  const sources = [['user', state && state.mcpServers], ['local', project.mcpServers], ['project', shared && ((await readObject(shared)) || {}).mcpServers]];
  const approval = approvalOf(files);
  // Servers turned off in /mcp are kept per project in the state file (mcp.md, "Where disabled servers are stored", read 2026-12-25).
  const off = new Set(namesIn(project.disabledMcpServers));
  return sources.flatMap(([scope, servers]) => (isObject(servers) ? Object.entries(servers).map(([name, raw]) => ({
    ...serverOf(name, raw, scope), ...(scope === 'project' ? { approval: approval(name) } : {}), ...(off.has(name) ? { disabled: true } : {}),
  })) : []));
}

/** The values of `keys` among the CLI's global config keys of its state file (settings-reference.md, "Global config settings"), and nothing else of it. */
async function globalValues({ configDir, keys, fsApi = fs, p = path, home = os.homedir() }) {
  const [kept] = await filesWithin([stateFile(configDir, home, p)], [configDir, home], { fsApi, p });
  const state = kept && await readObject(kept, STATE_MAX_BYTES);
  return Object.fromEntries(keys.filter((key) => state && ['boolean', 'string'].includes(typeof state[key])).map((key) => [key, state[key]]));
}

/** `[{ scope, file, keys: [{ key, value }] }]`: `value` is null for a setting that is only named. */
function configOf(files) {
  const shown = (key, value) => {
    if (typeof value === 'boolean') return String(value);
    if (!SHOWN_KEYS.has(key)) return null;
    if (typeof value === 'number') return String(value);
    return typeof value === 'string' && value.length <= 80 ? clean(value) : null;
  };
  return files.map(({ scope, file, json }) => ({ scope, file, keys: json ? Object.keys(json).map((key) => ({ key: clean(key), value: shown(key, json[key]) })) : undefined }));
}

/** The CLI's folder name for a project path. */
const projectSlug = (cwd) => cwd.replace(/[^A-Za-z0-9]/g, '-');

/** The memory files that exist: `[{ kind, file }]`, the user's first, then each CLAUDE.md from the outermost folder down, then auto memory. */
async function memoryFiles({ configDir, cwd, trusted = false, fsApi = fs, p = path, home = os.homedir() }) {
  const candidates = [{ kind: 'user', file: p.join(configDir, 'CLAUDE.md') }];
  if (cwd && trusted === true) {
    const folders = [];
    for (let dir = cwd; folders.length < MAX_PARENTS; dir = p.dirname(dir)) {
      folders.unshift(dir);
      if (p.dirname(dir) === dir) break;
    }
    for (const dir of folders) {
      for (const name of ['CLAUDE.md', p.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md']) candidates.push({ kind: dir === cwd ? 'project' : 'parent', file: p.join(dir, name) });
    }
  }
  if (cwd) candidates.push({ kind: 'auto', file: p.join(configDir, 'projects', projectSlug(cwd), 'memory', 'MEMORY.md') });
  // A memory file or a `.claude` folder of a repository can be a link to a share, and a look at it would send the user's credentials there
  // (safe-path.js): every candidate is followed link by link before it is asked about.
  const inside = (kind) => kind === 'project' || kind === 'parent';
  const reach = async (roots, wanted) => filesWithin(candidates.filter((c) => inside(c.kind) === wanted).map((c) => c.file), roots, { fsApi, p });
  const reachable = new Set([...await reach([cwd, home], true), ...await reach([configDir, home], false)]);
  const there = await Promise.all(candidates.map((c) => reachable.has(c.file) && exists(c.file, fsApi)));
  const seen = new Set();
  return candidates.filter((c, i) => there[i] && !seen.has(c.file) && seen.add(c.file));
}

module.exports = { serverOf, resolveServer, reviewOf, shownExactly, clean, fingerprint, globalValues, settingsFiles, permissionsOf, hooksOf, mcpServers, configOf, memoryFiles, stateFile, projectSlug };
