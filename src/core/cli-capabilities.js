'use strict';
// What the installed CLI says it can do (no `vscode` import): the models, their effort levels and switches, the slash commands, the output styles and the fast
// mode state, read at run time from the CLI itself, so a new model, a removed one or a new command shows without a code change. The hand-written catalogue
// (models.js) is only the seed and the fallback when the CLI cannot be asked.
//
// Source: the Agent SDK control protocol (https://code.claude.com/docs/en/agent-sdk/typescript.md, section SDKControlInitializeResponse and ModelInfo, read
// 2026-12-22). A headless process `claude -p --input-format stream-json --output-format stream-json --verbose --no-session-persistence` answers a control
// request `initialize` with `commands`, `agents`, `models` (value, resolvedModel, displayName, description, supportedEffortLevels, supportsFastMode, ...),
// `account`, `output_style`, `fast_mode_state` and the CLI version, in about 100 to 160 ms, without a model turn and without a transcript or job record
// (spike on CLI 2.1.348, 2026-12-22: .cache/20261222_ui-model/control-*.json). The CLI lists one row per family alias, not one per version, so the versions
// are the models the rows resolve to plus the candidate ids the CLI confirms with a control request `set_model` (the CLI validates the id against the API:
// an id that does not exist is refused). A refusal that says nothing about the model (no credentials) proves nothing and the candidate is left out.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ids = require('./ids');
const { spawnPlan } = require('./host');
const loginEnv = require('./login-env');
const { spawn } = require('child_process');
const models = require('./models');

const SNAPSHOT_VERSION = 1;
/** A hard bound for the whole discovery (the control answer takes about 0.15 s and the probes 1 to 2 s). */
const HARD_TIMEOUT_MS = 10000;
/** The background refresh while a panel is open (owner order, 2026-12-22). */
const REFRESH_MS = 30 * 60 * 1000;
/** The most candidate ids asked of the CLI in one discovery: a bound against a runaway list, not a product limit. */
const MAX_CANDIDATES = 60;
const MAX_ROWS = 200;
const MAX_TEXT = 400;
const CACHE_KEY = 'familiar.cli.capabilities';
const EFFORT_NAMES = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);

const str = (v, max = MAX_TEXT) => (typeof v === 'string' ? v.slice(0, max) : '');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const { parseModelId, compareVersions, titleCase: cap } = models;
const idOf = (family, version) => `claude-${family}-${version.replace('.', '-')}`;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- model ids ----------

/** The price clause of a description (`$4/$20 per Mtok`, with a long-prompt clause), or an empty string. */
function priceOf(text) {
  const found = /\$[\d.]+\/\$[\d.]+ per Mtok(?: \([^)]*\))?/.exec(text);
  return found ? found[0] : '';
}

/** A description without its leading `<Name> <version> · ` and without its price clause: what the family row says. */
function blurbOf(name, description) {
  const lead = new RegExp(`^${escapeRe(name)}\\s+[\\w.\\-[\\]]+\\s+·\\s+`);
  return description.replace(lead, '').replace(/\s*·?\s*\$[\d.]+\/\$[\d.]+ per Mtok(?: \([^)]*\))?\s*$/, '').trim();
}

// ---------- the control answer ----------

function normalizeRow(raw) {
  if (!isObject(raw) || typeof raw.value !== 'string' || !raw.value) return undefined;
  const id = str(raw.resolvedModel, 120);
  const name = str(raw.displayName, 120) || raw.value;
  const description = str(raw.description);
  const parsed = parseModelId(id) || parseModelId(raw.value);
  const levels = Array.isArray(raw.supportedEffortLevels) ? raw.supportedEffortLevels.filter((l) => typeof l === 'string' && /^[a-z]{1,12}$/.test(l)).slice(0, 8) : [];
  return {
    value: raw.value.slice(0, 120),
    id,
    name,
    description,
    blurb: blurbOf(name, description),
    price: priceOf(description),
    family: parsed ? parsed.family : '',
    version: parsed && parsed.version ? parsed.version : '',
    window: parsed && parsed.window ? parsed.window : '',
    // `supportsEffort: false` means no slider; a row that says nothing about it keeps the levels it lists (none: no slider).
    efforts: raw.supportsEffort === false ? [] : levels,
    fastMode: raw.supportsFastMode === true,
    adaptive: raw.supportsAdaptiveThinking === true,
    autoMode: raw.supportsAutoMode === true,
  };
}

/**
 * The snapshot from the response of the control request `initialize` (the object under `response`), or undefined when it has no model list. Only what the
 * panel uses is kept: no account name, e-mail or token; the account is a label and a hash. `probes` are `{ id, ok }` of the candidate ids. O(response).
 */
function normalize(response, { probes = [], takenAt = Date.now() } = {}) {
  if (!isObject(response) || !Array.isArray(response.models)) return undefined;
  const rows = response.models.slice(0, MAX_ROWS).map(normalizeRow).filter(Boolean);
  const account = isObject(response.account) ? response.account : {};
  const label = [str(account.apiProvider, 40), str(account.tokenSource, 40), str(account.subscriptionType, 40)].join('|');
  const commands = (Array.isArray(response.commands) ? response.commands : []).slice(0, 2000).filter((c) => isObject(c) && /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,99}$/.test(String(c.name || '').replace(/^\//, ''))).map((c) => ({
    name: String(c.name).replace(/^\//, ''), description: str(c.description, 240), hint: str(c.argumentHint, 120), aliases: (Array.isArray(c.aliases) ? c.aliases : []).filter((a) => typeof a === 'string').slice(0, 8),
  }));
  return {
    v: SNAPSHOT_VERSION,
    takenAt,
    cliVersion: str(response.claude_code_version, 40),
    account: { label, hash: crypto.createHash('sha256').update(`${label}|${str(account.organization, 120)}|${str(account.email, 200)}`).digest('hex').slice(0, 12) },
    models: rows,
    probes: probes.filter((p) => p && typeof p.id === 'string' && typeof p.ok === 'boolean').slice(0, MAX_CANDIDATES),
    commands,
    outputStyles: { current: str(response.output_style, 60), available: (Array.isArray(response.available_output_styles) ? response.available_output_styles : []).filter((s) => typeof s === 'string').slice(0, 50).map((s) => s.slice(0, 60)) },
    fast: { state: str(response.fast_mode_state, 20), disabledReason: str(response.fast_mode_disabled_reason, 80) },
    permissionMode: str(response.current_permission_mode, 40),
  };
}

// ---------- candidates and the picker ----------

/**
 * The ids worth asking the CLI about, most valuable first (the CLI answers one at a time, about a second each, so the order decides what a short run learns): for each
 * family the next minor and the next major after its newest (a new model), then the seed catalogue newest first (a model taken down). The ids the rows resolve to are
 * known good and not asked.
 */
function candidateIds(rows, seed = models) {
  const known = new Set(rows.flatMap((r) => [r.value, r.id]).filter(Boolean));
  const newest = new Map();
  for (const r of rows) if (r.family && r.version && (!newest.has(r.family) || compareVersions(r.version, newest.get(r.family)) > 0)) newest.set(r.family, r.version);
  const next = [];
  for (const [family, version] of newest) {
    const [major, minor = '0'] = version.split('.');
    next.push(idOf(family, `${major}.${Number(minor) + 1}`), idOf(family, String(Number(major) + 1)));
  }
  const older = seed.ENTRIES.slice().sort((a, b) => compareVersions(b.version, a.version)).map((e) => e.id);
  return [...new Set([...next, ...older])].filter((id) => !known.has(id)).slice(0, MAX_CANDIDATES);
}

/** `{ ok: true | false }` for a `set_model` answer that decides, undefined for one that proves nothing (no credentials, a network error). */
function probeVerdict(answer) {
  if (answer && answer.subtype === 'success') return true;
  return answer && /not available|not found|does not exist|unknown model/i.test(String(answer.error || '')) ? false : undefined;
}

const dollarsOf = (entry) => (entry ? models.priceText(entry) : '');

/**
 * The picker data of the page from a snapshot (or from the seed when `snapshot` is undefined): the Default row as the CLI describes it, the families in the
 * CLI's order with their versions (the models the rows resolve to and the candidates the CLI confirmed), the models that do not parse under `other`, and
 * the current model. Prices of a version other than the one the row resolves to come from the seed by id, or are absent. A model in no row is shown only if
 * it is the current one. O(rows + probes).
 */
function pickerOf(snapshot, raw, seed = models) {
  if (!snapshot || !snapshot.models.length) return { ...seed.picker(raw), other: [], source: 'seed', note: '' };
  const rows = snapshot.models;
  const okIds = snapshot.probes.filter((p) => p.ok).map((p) => p.id);
  const families = [];
  const other = [];
  const seen = new Set();
  for (const row of rows) {
    if (row.value === 'default') continue;
    // A family row has a version in the id its alias resolves to; anything else (a plan alias, a window variant, an id that does not parse) is its own row.
    if (!row.version || row.window || seen.has(row.family)) {
      if (!row.id || !families.some((f) => f.versions.some((v) => v.key === row.id))) other.push({ key: row.value, id: row.id, name: row.name, description: row.description, price: '' });
      continue;
    }
    seen.add(row.family);
    const ids = new Set([row.id, ...okIds.filter((id) => (parseModelId(id) || {}).family === row.family)]);
    const versions = [...ids].map((id) => {
      const parsed = parseModelId(id) || {};
      return { key: id, name: parsed.version ? `${cap(parsed.family)} ${parsed.version}` : id, version: parsed.version || '', description: row.blurb, price: id === row.id ? row.price : dollarsOf(seed.resolve(id)) };
    }).sort((a, b) => compareVersions(b.version, a.version));
    const newest = versions[0].version;
    families.push({ id: row.family, name: row.name, description: row.blurb, price: row.price, efforts: row.efforts, versions: versions.map((v) => ({ ...v, latest: v.version !== '' && compareVersions(v.version, newest) === 0 })) });
  }
  const def = rows.find((r) => r.value === 'default');
  return {
    default: { key: 'default', name: def ? def.name : seed.defaultEntry().name, description: def ? def.description : '', price: '' },
    families,
    other,
    current: currentOf(raw, families, other),
    source: 'cli',
    note: '',
  };
}

/** The current model as the picker knows it: the key of the version or row it is, the family it belongs to, and its raw id; no key when the CLI does not offer it. */
function currentOf(raw, families, other) {
  const bare = typeof raw === 'string' ? raw.trim().replace(/\[\d+m\]$/, '') : '';
  const parsed = parseModelId(bare);
  const versions = families.flatMap((f) => f.versions.map((v) => ({ ...v, family: f.id })));
  const hit = versions.find((v) => v.key === bare) || versions.find((v) => parsed && parsed.version && v.family === parsed.family && v.version === parsed.version)
    || other.find((o) => o.key === bare || (o.id && o.id === bare));
  return { family: hit && hit.family ? hit.family : null, key: hit ? hit.key : null, raw: typeof raw === 'string' ? raw.slice(0, 120) : null };
}

/** The effort levels for `raw` (the current model id): its row, else its family's row, else the seed's; an empty list means no slider. */
function effortsFor(snapshot, raw, seed = models) {
  if (!snapshot || !snapshot.models.length) return [...seed.effortsOf(raw)];
  const parsed = parseModelId(raw);
  const bare = typeof raw === 'string' ? raw.trim().replace(/\[\d+m\]$/, '') : '';
  const row = snapshot.models.find((r) => r.id && r.id === bare) || snapshot.models.find((r) => parsed && r.family === parsed.family && !r.window && r.value !== 'default');
  if (row) return [...row.efforts];
  const def = snapshot.models.find((r) => r.value === 'default');
  return def ? [...def.efforts] : [...seed.EFFORTS];
}

/** The values the host accepts after `/model `: `default`, the alias of every row and every version the picker shows. */
function acceptedModelValues(snapshot, seed = models) {
  if (!snapshot || !snapshot.models.length) return new Set([seed.DEFAULT_ARG, ...seed.ENTRIES.map((e) => e.arg)]);
  const out = new Set(['default']);
  for (const row of snapshot.models) out.add(row.value);
  for (const f of pickerOf(snapshot, null, seed).families) for (const v of f.versions) out.add(v.key);
  return out;
}

/** What the CLI and the account support, for the toggles: `{ ultracode, fast: { available, reason }, fallback }`. Unknown without a snapshot: shown as before. */
function togglesOf(snapshot, raw) {
  if (!snapshot) return { ultracode: true, fast: { available: true, reason: '', listed: false }, fallback: true, effort: true };
  const effortCommand = snapshot.commands.find((c) => c.name === 'effort');
  const fastCommand = snapshot.commands.find((c) => c.name === 'fast');
  const parsed = parseModelId(raw);
  const row = snapshot.models.find((r) => r.id && r.id === String(raw || '').replace(/\[\d+m\]$/, '')) || snapshot.models.find((r) => parsed && r.family === parsed.family && !r.window && r.value !== 'default') || snapshot.models.find((r) => r.value === 'default');
  const fastOk = Boolean(fastCommand) && (!row || row.fastMode);
  const reason = !fastCommand ? '' : snapshot.fast.disabledReason;
  return {
    ultracode: Boolean(effortCommand) && /ultracode/i.test(effortCommand.hint),
    fast: { available: fastOk && !reason, reason: fastOk ? reason : '' , listed: fastOk },
    // The key is documented for every CLI that lists `/config` (settings-reference.md); the CLI sets it with `/config switchModelsOnFlag=<bool>` (spike).
    fallback: snapshot.commands.some((c) => c.name === 'config'),
    effort: Boolean(effortCommand),
  };
}

/**
 * True only when the snapshot shows that auto mode is not available to the model `raw`: its CLI reports the capability (some row has it) and
 * the row of exactly this model does not. An unknown model or no snapshot is false: nothing is guessed. O(rows).
 */
function autoUnavailable(snapshot, raw) {
  if (!snapshot || !raw || !snapshot.models.some((r) => r.autoMode)) return false;
  const id = String(raw).replace(/\[\d+m\]$/, '');
  const row = snapshot.models.find((r) => r.id === id || r.value === raw);
  return Boolean(row) && !row.autoMode;
}

// ---------- discovery ----------

/**
 * The flags that make the discovery process inert (documented in `claude --help`, read 2026-12-22; tested on CLI 2.1.348: the same 5 models and 48 commands, the probes
 * still answer): `--safe-mode` starts with every customization off (CLAUDE.md, skills, plugins, hooks, MCP servers, custom commands and agents) while auth and model
 * selection work; `--setting-sources user` leaves out the project and local settings; `--strict-mcp-config` with an empty `--mcp-config` allows no MCP server;
 * `--tools ""` gives the process no tool. Commands of a project, a plugin or the user are therefore not in the snapshot; the session's own list (the command registry)
 * still supplies them, and the snapshot only adds what the CLI itself offers.
 */
const INERT_ARGS = Object.freeze(['-p', '--safe-mode', '--setting-sources', 'user', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--tools', '', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence']);
const PRIVATE_MODE = 0o700;
/** What the CLI reads from its working folder and every parent: a folder that holds any of these is never used. */
const PROJECT_FILES = Object.freeze(['.claude', 'CLAUDE.md', 'CLAUDE.local.md', '.mcp.json']);

/** Permission bits mean nothing on Windows, where Node reports every folder as open to all; its profile folders are private by ACL. */
const closedTo = (st, mask) => process.platform === 'win32' || (st.mode & mask) === 0;
const ownedBy = (st) => typeof process.getuid !== 'function' || st.uid === process.getuid();
const exists = (file) => fs.promises.lstat(file).then((st) => st, () => undefined);

/**
 * The folder the discovery runs in, checked before every run: `dir` is the extension's own private storage subfolder (`<globalStorage>/cli-discovery`, owner decision
 * 2026-12-22; never the shared temporary folder, never the extension's install folder). The CLI reads project settings, hooks and MCP files from its working folder and its
 * parents, so: the folder is created once with mode 0700 and is never repaired afterwards (a folder that is a link, not ours or open to others is refused); it must hold none of
 * PROJECT_FILES; and no parent up to the home folder may hold one of them unless it is ours and closed to writes by others (a planted `.claude` of another user would run).
 * Resolves `dir`; rejects with `code` EPRIVATE, EPLANTED or EPARENT. O(depth).
 */
async function prepareDiscoveryDir(dir, { home = os.homedir() } = {}) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Object.assign(new Error('no discovery folder'), { code: 'EPRIVATE' });
  await fs.promises.mkdir(dir, { recursive: true, mode: PRIVATE_MODE });
  const st = await fs.promises.lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink() || !ownedBy(st) || !closedTo(st, 0o077)) throw Object.assign(new Error('the discovery folder is not private'), { code: 'EPRIVATE' });
  for (const name of PROJECT_FILES) if (await exists(path.join(dir, name))) throw Object.assign(new Error(`the discovery folder holds ${name}`), { code: 'EPLANTED' });
  // The parents, from the folder up to the home folder (or the root): the owner's own folders, checked rather than assumed.
  let parent = path.dirname(dir);
  while (parent !== path.dirname(parent) && parent !== home) {
    for (const name of PROJECT_FILES) {
      const found = await exists(path.join(parent, name));
      if (found && (!ownedBy(found) || !closedTo(found, 0o022))) throw Object.assign(new Error(`a parent folder holds ${name} that others can write`), { code: 'EPARENT' });
    }
    parent = path.dirname(parent);
  }
  return dir;
}

/** Delete whatever a run left in `dir` (it must stay empty); the folder itself stays. */
async function emptyDir(dir) {
  const names = await fs.promises.readdir(dir).catch(() => []);
  await Promise.all(names.map((n) => fs.promises.rm(path.join(dir, n), { recursive: true, force: true }).catch(() => undefined)));
}

/** The time the CLI gets to answer `initialize` (the owner's bound of about 10 s), and the longer time the version probes get after it: the CLI confirms one id at a time, about 1 s for an id it offers and 3 s for one it does not. */
const PROBE_BUDGET_MS = 60000;

/**
 * One discovery run: start the CLI headless and inert in `cwd` (the extension's private folder, passed by the service), ask `initialize`, hand the snapshot without versions to
 * `onInitial` at once, then confirm the candidate ids with `set_model` for at most `probeMs`, then stop the process and empty `cwd`. Resolves the final snapshot; rejects
 * with the reason when the program path is not absolute, the folder is refused, the CLI cannot be started or answers nothing in `timeoutMs`. The program is started as `spawnPlan` says (an npm `claude.cmd` becomes `node <entry>`, never cmd.exe). `spawner`, `home` and `lookup` (the options of `spawnPlan`) are test seams. A single process, no transcript,
 * no model turn. Time: bounded by `timeoutMs + probeMs`; space: the answer.
 */
async function discover({ claudePath, cwd, timeoutMs = HARD_TIMEOUT_MS, probeMs = PROBE_BUDGET_MS, spawner = spawn, seed = models, clock = Date.now, home, lookup = {}, onInitial = () => undefined, signal } = {}) {
  // A bare or relative name is never started: Windows looks in the working folder first, so a planted claude.exe there would run (CWE-427).
  const flavour = (lookup.platform || process.platform) === 'win32' ? path.win32 : path.posix;
  if (!ids.isAbsolutePath(claudePath, flavour)) throw Object.assign(new Error('the CLI path is not absolute'), { code: 'EPROGRAM' });
  const plan = await spawnPlan(claudePath, [...INERT_ARGS], lookup);
  await prepareDiscoveryDir(cwd, { home });
  try {
    return await converse({ plan, cwd, timeoutMs, probeMs, spawner, seed, clock, onInitial, signal });
  } finally {
    await emptyDir(cwd);
  }
}

function converse({ plan, cwd, timeoutMs, probeMs, spawner, seed, clock, onInitial, signal }) {
  return new Promise((resolve, reject) => {
    const aborted = () => Object.assign(new Error('the discovery was stopped'), { code: 'EABORT' });
    if (signal && signal.aborted) {
      reject(aborted());
      return;
    }
    let child;
    try {
      child = spawner(plan.file, plan.args, { ...plan.options, cwd, env: loginEnv.current(), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    } catch (err) {
      reject(err);
      return;
    }
    const wanted = new Map();
    const results = [];
    let initial;
    let buffer = '';
    let done = false;
    let timer;
    const build = () => normalize(initial, { probes: results, takenAt: clock() });
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', stop);
      try {
        child.stdin.end();
      } catch { /* already closed */ }
      child.kill('SIGTERM');
      fn(value);
    };
    // Out of time before the control answer is a failure; out of time during the probes keeps what was answered (an id that never answered is no proof).
    timer = setTimeout(() => finish(reject, Object.assign(new Error('the CLI did not answer in time'), { code: 'ETIMEOUT' })), timeoutMs);
    // A CLI that ends before it read a line breaks the pipe: that is the `close` below, never an uncaught EPIPE in the extension host.
    child.stdin.on('error', () => undefined);
    const send = (request_id, request) => child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id, request })}\n`);
    const stop = () => finish(reject, aborted());
    if (signal) signal.addEventListener('abort', stop, { once: true });
    child.on('error', (err) => finish(reject, err));
    child.on('close', () => (initial ? finish(resolve, build()) : finish(reject, Object.assign(new Error('the CLI ended before it answered'), { code: 'EEND' }))));
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let at = buffer.indexOf('\n');
      while (at >= 0) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        at = buffer.indexOf('\n');
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (!message || message.type !== 'control_response' || !isObject(message.response)) continue;
        const answer = message.response;
        if (answer.request_id === 'init') {
          if (answer.subtype !== 'success' || !normalize(answer.response)) {
            finish(reject, Object.assign(new Error('the CLI gave no model list'), { code: 'ENOLIST' }));
            return;
          }
          initial = answer.response;
          onInitial(build());
          clearTimeout(timer);
          timer = setTimeout(() => finish(resolve, build()), probeMs);
          const rows = normalize(initial).models;
          for (const id of candidateIds(rows, seed)) {
            wanted.set(`p:${id}`, id);
            send(`p:${id}`, { subtype: 'set_model', model: id });
          }
          if (!wanted.size) finish(resolve, build());
        } else if (wanted.has(answer.request_id)) {
          const verdict = probeVerdict(answer);
          if (verdict !== undefined) results.push({ id: wanted.get(answer.request_id), ok: verdict });
          wanted.delete(answer.request_id);
          if (!wanted.size) finish(resolve, build());
        }
      }
    });
    send('init', { subtype: 'initialize' });
  });
}

// ---------- the cached, refreshed snapshot ----------

/** A run that ran out of time did not ask about every candidate: an id it did not answer keeps the verdict of the last snapshot of the same CLI; an answered one is replaced. */
function carryProbes(fresh, last) {
  if (!last || last.cliVersion !== fresh.cliVersion || last.account.hash !== fresh.account.hash) return fresh;
  const answered = new Set(fresh.probes.map((p) => p.id));
  return { ...fresh, probes: [...fresh.probes, ...last.probes.filter((p) => !answered.has(p.id))].slice(0, MAX_CANDIDATES) };
}

/**
 * The snapshot the panel uses: the last good one (memory, then the extension's storage), refreshed in the background. One discovery at a time; a failed one
 * keeps the last good snapshot or none (the seed catalogue then) and leaves one quiet line in `log`. Refreshes when asked (activation, a new CLI version, a
 * session start) and at most once in REFRESH_MS otherwise. `memento` is `{ get(key), update(key, value) }`; `run` is `discover` (a test seam); `clock` and
 * `timers` are test seams. Nothing secret is stored: the snapshot holds a label and a hash of the account.
 */
class CapabilityService {
  constructor({ claudePath, discoveryDir, memento, run = discover, clock = Date.now, timers = { setTimeout, clearTimeout }, log = () => undefined, cliVersion = () => undefined, refreshMs = REFRESH_MS, seed = models } = {}) {
    this.claudePath = claudePath;
    /** The folder the CLI runs in: the extension's private storage subfolder, passed to every run (never a default). */
    this.discoveryDir = discoveryDir;
    this.memento = memento;
    this.run = run;
    this.clock = clock;
    this.timers = timers;
    this.log = log;
    this.cliVersion = cliVersion;
    this.refreshMs = refreshMs;
    this.seed = seed;
    this.listeners = new Set();
    this.flight = undefined;
    this.last = undefined;
    this.lastTry = 0;
    this.disposed = false;
    this.stopping = new AbortController();
    this.loadCache();
  }

  /** The cached snapshot, used only while it is for the CLI version now installed (when that is known). */
  loadCache() {
    const stored = this.memento && this.memento.get(CACHE_KEY);
    if (isObject(stored) && stored.v === SNAPSHOT_VERSION && Array.isArray(stored.models) && Array.isArray(stored.commands)) this.last = stored;
  }

  /** The snapshot to use now, or undefined (the seed catalogue is then used). A snapshot of another CLI version is not used. */
  snapshot() {
    const version = this.cliVersion();
    return this.last && (!version || !this.last.cliVersion || this.last.cliVersion === version) ? this.last : undefined;
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Whether a refresh is due: none was ever made, the CLI version changed, or REFRESH_MS passed since the last try. */
  due() {
    const version = this.cliVersion();
    return !this.last || (version && this.last.cliVersion !== version) || this.clock() - this.lastTry >= this.refreshMs;
  }

  /** Ask the CLI now (`force`) or when due; one in flight at a time; never rejects. Resolves the snapshot in use. */
  refresh({ force = false } = {}) {
    if (this.disposed) return Promise.resolve(this.snapshot());
    if (this.flight) {
      if (!force) return this.flight;
      // The run under way may have asked before what forces this one: once more after it, one for all who force meanwhile.
      if (!this.again) this.again = this.flight.then(() => { this.again = undefined; return this.refresh({ force: true }); });
      return this.again;
    }
    if (!force && !this.due()) return Promise.resolve(this.snapshot());
    this.lastTry = this.clock();
    this.flight = (async () => {
      try {
        const fresh = await this.run({ claudePath: this.claudePath(), cwd: this.discoveryDir(), clock: this.clock, onInitial: (early) => this.adopt(carryProbes(early, this.last)), signal: this.stopping.signal });
        if (this.disposed) return this.snapshot();
        const next = carryProbes(fresh, this.last);
        await this.adopt(next);
      } catch (err) {
        this.log(`cli capabilities: discovery failed (${err && err.code ? err.code : 'error'}); using ${this.last ? 'the last snapshot' : 'the seed catalogue'}`);
      } finally {
        this.flight = undefined;
      }
      return this.snapshot();
    })();
    return this.flight;
  }

  /** Use `next` as the snapshot: kept in memory and in the extension's storage; the listeners hear of it only when something other than the time changed. */
  async adopt(next) {
    const changed = JSON.stringify({ ...next, takenAt: 0 }) !== JSON.stringify({ ...(this.last || {}), takenAt: 0 });
    this.last = next;
    if (this.memento) await this.memento.update(CACHE_KEY, next);
    if (changed) for (const listener of [...this.listeners]) listener(next);
  }

  /** Stop for good: a discovery in flight ends its CLI and its timer now. */
  dispose() {
    this.disposed = true;
    this.stopping.abort();
    this.listeners.clear();
  }
}

module.exports = {
  SNAPSHOT_VERSION, HARD_TIMEOUT_MS, REFRESH_MS, CACHE_KEY, EFFORT_NAMES,
  INERT_ARGS, PROBE_BUDGET_MS, prepareDiscoveryDir, emptyDir, parseModelId, compareVersions, priceOf, blurbOf, normalize, candidateIds, probeVerdict, pickerOf, effortsFor, acceptedModelValues, togglesOf, autoUnavailable, discover, CapabilityService,
};
