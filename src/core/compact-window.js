'use strict';
// The auto-compact window (no `vscode` import): how full the context gets before the CLI compacts. Read from the places the CLI reads it, and saved the way
// its own `/autocompact` saves it: in the user settings, under the session's model in `modelSettings`. Sources (read 2026-12-24):
// https://code.claude.com/docs/en/settings-reference.md (`autoCompactWindow`, `modelSettings`), https://code.claude.com/docs/en/model-config.md
// ("Set the auto-compact window"), https://code.claude.com/docs/en/env-vars.md (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`), https://code.claude.com/docs/en/managed-settings.md
// (file locations and drop-ins), and `claude --help` of CLI 2.1.357 (`--autocompact <auto|tokens>`, "auto, or at least 100k tokens").
// The order, highest first: the environment variable, the `--autocompact` flag (not visible here: Familiar never passes it), managed settings, the
// project's local file, the project's shared file, the user file. The first file that sets a window for the model or for every model decides; inside
// one file the model's own entry beats the top-level key. Every file is read with the bounds of claude-settings.js; nothing of a file is logged.
const fs = require('fs');
const path = require('path');
const claudeSettings = require('./claude-settings');
const data = require('./command-data');
const models = require('./models');
const logic = require('./composer-logic');

const KEY = 'autoCompactWindow';
const AUTO = 'auto';
/** The smallest window the CLI accepts, and the largest the page may name (the bound of the message schema, far above any model's context: not a product limit, the CLI caps at the model's window). */
const { WINDOW_MIN: MIN_WINDOW, WINDOW_MAX: MAX_WINDOW } = logic;
const SUFFIX = Object.freeze({ k: 1e3, m: 1e6 });
/** The choices the popover offers besides a number of the user's own: Auto and the common sizes (the CLI's own slider offers 100k to 1M). */
const PRESETS = Object.freeze([AUTO, 200000, 400000, 600000, 1000000]);
/** Where an administrator's file lives on each platform (managed-settings.md, "Delivery mechanisms"). */
const MANAGED_DIRS = Object.freeze({ darwin: '/Library/Application Support/ClaudeCode', linux: '/etc/claude-code', win32: 'C:\\Program Files\\ClaudeCode' });
const MANAGED_FILE = 'managed-settings.json';
const DROP_INS = 'managed-settings.d';
/** A model name as the CLI writes it under `modelSettings`: letters, digits and the separators of provider ids; never a name an object already has. */
const MODEL_NAME = /^[a-z0-9][a-z0-9._:/@-]{0,99}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (object, key) => isObject(object) && Object.prototype.hasOwnProperty.call(object, key);

/** A window a settings file may hold: a whole number of at least MIN_WINDOW tokens, or `auto`. */
const isWindow = (value) => value === AUTO || (Number.isSafeInteger(value) && value >= MIN_WINDOW && value <= MAX_WINDOW);

/** What the user typed, read as the CLI's command reads a size: composer-logic.js `parseWindowSize`, the one rule the page and the host share. */
const parseSize = logic.parseWindowSize;

/**
 * The value of CLAUDE_CODE_AUTO_COMPACT_WINDOW as the CLI uses it (model-config.md, "Values and warnings"): a plain number is tokens (`200` is 200
 * tokens), `k` and `M` suffixes are allowed; a size below 100k counts as 100k; anything else is ignored (undefined). O(length).
 */
function envWindow(raw) {
  if (typeof raw !== 'string') return undefined;
  const found = /^(\d+(?:\.\d+)?)([km])?$/i.exec(raw.trim());
  if (!found) return undefined;
  const tokens = Math.floor(Number(found[1]) * (found[2] ? SUFFIX[found[2].toLowerCase()] : 1));
  if (!Number.isFinite(tokens) || tokens <= 0) return undefined;
  return Math.min(MAX_WINDOW, Math.max(MIN_WINDOW, tokens));
}

/**
 * The name the CLI files a model under in `modelSettings`: its canonical id (`claude-opus-5-6` for `claude-opus-5-6[1m]`, `Opus 5.6` or a date-suffixed
 * id). A model the catalogue does not know keeps its own id without the window mark and the date. Null for none or a name that is not a model id. O(length).
 */
function canonicalModel(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const known = models.resolve(raw);
  const name = known ? known.id : raw.trim().toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');
  return MODEL_NAME.test(name) && !RESERVED.has(name) ? name : null;
}

/** `{ model?, all? }`: the window `json` sets for `model` (its own entry, under any name that means the same model) and for every model. O(entries). */
function windowsIn(json, model) {
  const out = {};
  if (!isObject(json)) return out;
  if (isWindow(json[KEY])) out.all = json[KEY];
  if (model && isObject(json.modelSettings)) {
    for (const [name, entry] of Object.entries(json.modelSettings)) {
      if (isObject(entry) && isWindow(entry[KEY]) && canonicalModel(name) === model) out.model = entry[KEY];
    }
  }
  return out;
}

/** The managed documents in the CLI's merge order: the file, then every visible `*.json` drop-in by name. Missing or unreadable ones are left out. O(files). */
async function managedDocs(dir) {
  if (!dir) return [];
  const names = await fs.promises.readdir(path.join(dir, DROP_INS)).catch(() => []);
  const files = [path.join(dir, MANAGED_FILE), ...names.filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().map((n) => path.join(dir, DROP_INS, n))];
  const docs = await Promise.all(files.map((file) => claudeSettings.boundedText(file).then((text) => JSON.parse(text), () => undefined)));
  return docs.filter(isObject);
}

/** `{ model?, all? }` of the managed documents merged: a later document's value replaces an earlier one's. **Assumption**: the merge is per key, as for every other managed key. */
function managedWindows(docs, model) {
  const out = {};
  for (const doc of docs) Object.assign(out, windowsIn(doc, model));
  return out;
}

/**
 * The window in effect for `model` and where it comes from. `layers` are `{ scope, windows }` highest first; `env` the variable's raw value. Returns
 * `{ value, source, model, saved, all, override, writable }`: `value` the tokens, or null for auto (the CLI's own window for the model); `source` one of
 * `env`, `managed`, `local`, `project`, `user`, `default`; `saved` and `all` what the user file holds for this model and for every model; `override`
 * the source above the user file that decides (so a value saved there does not apply), else null; `writable` whether a value can be saved (the model is known). O(layers).
 */
function decide({ layers, model, env }) {
  const user = (layers.find((l) => l.scope === 'user') || { windows: {} }).windows;
  const base = { model, saved: user.model !== undefined ? user.model : null, all: user.all !== undefined ? user.all : null, writable: Boolean(model) };
  const fromEnv = envWindow(env);
  if (fromEnv !== undefined) return { ...base, value: fromEnv, source: 'env', override: 'env' };
  for (const { scope, windows } of layers) {
    const value = windows.model !== undefined ? windows.model : windows.all;
    if (value === undefined) continue;
    return { ...base, value: value === AUTO ? null : value, source: scope, override: scope === 'user' ? null : scope };
  }
  return { ...base, value: null, source: 'default', override: null };
}

/**
 * The settings the window and the auto-compact switch are read from: `{ files, managed }`, the user and project files (command-data.js
 * `settingsFiles`: project files only when `trusted`) and the managed documents of `managedDir`. One read serves both. Reads only; never throws. O(files).
 */
async function readSources({ configDir, cwd, trusted = false, managedDir }) {
  const [files, managed] = await Promise.all([data.settingsFiles({ configDir, cwd, trusted }).catch(() => []), managedDocs(managedDir).catch(() => [])]);
  return { files, managed };
}

/** `sources` as layers highest first, `{ scope, json }`: the managed documents (the last first: a later one wins), then local, project, user. O(files). */
function layersOf({ files = [], managed = [] }) {
  const own = ['local', 'project', 'user'].map((scope) => files.find((f) => f.scope === scope)).filter(Boolean);
  return [...managed.slice().reverse().map((json) => ({ scope: 'managed', json })), ...own.map(({ scope, json }) => ({ scope, json }))];
}

/**
 * The window in effect for the session's model (`rawModel` as the transcript names it) in `cwd`: managed settings of `platform` (or `managedDir`), the
 * project's files when `trusted`, the user file of `configDir`, and `env` (the host's own CLAUDE_CODE_AUTO_COMPACT_WINDOW; the session's environment is not
 * read). Reads only; never throws. O(files).
 */
async function inEffect({ configDir, cwd, trusted = false, rawModel, env, platform = process.platform, managedDir = MANAGED_DIRS[platform], sources }) {
  const model = canonicalModel(rawModel);
  const { files, managed } = sources || await readSources({ configDir, cwd, trusted, managedDir });
  const layers = [{ scope: 'managed', windows: managedWindows(managed, model) }];
  for (const scope of ['local', 'project', 'user']) {
    const file = files.find((f) => f.scope === scope);
    layers.push({ scope, windows: file ? windowsIn(file.json, model) : {} });
  }
  return decide({ layers, model, env });
}

/** The model's context in tokens: the catalogue's window for `rawModel`, never below the limit the session reports. Undefined without figures. O(1). */
function contextOf(tokens, rawModel) {
  if (!tokens) return undefined;
  const known = models.resolve(rawModel || '');
  return known && known.window ? Math.max(known.window, tokens.limit) : tokens.limit;
}

/**
 * The context figures of the ring against the window in effect: while the CLI compacts by itself (`on`, compact-switch.js), a window smaller than the
 * model's context replaces the limit, so the share reads "how close to compacting". With auto-compact off nothing compacts, so the limit stays the
 * model's context. Auto keeps the model's context: the CLI's tuned window is not reported to a companion **[UNVERIFIED]**. O(1).
 */
function limitFor(tokens, window, rawModel, on = true) {
  if (!on || !tokens || !window || !Number.isInteger(window.value)) return tokens;
  return { ...tokens, limit: Math.min(window.value, contextOf(tokens, rawModel)) };
}

/** The `compactWindow` field of `composer.session` (composer-protocol.js WINDOW): the sizes the user file holds as the command writes them. O(1). */
function payloadOf(window) {
  if (!window) return null;
  const arg = (value) => (value === null || value === undefined ? null : commandArg(value));
  return { value: window.value, source: window.source, model: window.model, saved: arg(window.saved), all: arg(window.all), override: window.override, writable: window.writable };
}

/** `value` as text in the style (indent, line ends, final newline) of `text`. O(text). */
function render(value, text) {
  const eol = text && text.includes('\r\n') ? '\r\n' : '\n';
  const body = JSON.stringify(value, null, text === undefined || !text.trim() ? 2 : claudeSettings.indentOf(text)).replace(/\n/g, eol);
  return text === undefined || !text.trim() || text.endsWith('\n') ? `${body}${eol}` : body;
}

/**
 * The new text of the user settings with `modelSettings.<model>.autoCompactWindow` set to `value`, or why not: `{ out }` (undefined: the file already says
 * so), or `{ reason: 'parse' }` for a file that is not a JSON object, or whose `modelSettings` or model entry is not an object (never replaced). Every other
 * key and value stays; the result is parsed back and compared before it is used. O(text).
 */
function changed(text, model, value) {
  let json = {};
  if (text !== undefined && text.trim()) {
    try {
      json = JSON.parse(text);
    } catch {
      return { reason: 'parse' };
    }
  }
  if (!isObject(json)) return { reason: 'parse' };
  const all = json.modelSettings;
  if (all !== undefined && !isObject(all)) return { reason: 'parse' };
  const entry = own(all, model) ? all[model] : undefined;
  if (entry !== undefined && !isObject(entry)) return { reason: 'parse' };
  if (entry && entry[KEY] === value) return { out: undefined };
  const next = { ...json, modelSettings: { ...(all || {}), [model]: { ...(entry || {}), [KEY]: value } } };
  const out = render(next, text);
  try {
    if (JSON.stringify(JSON.parse(out)) !== JSON.stringify(next)) return { reason: 'parse' };
  } catch {
    return { reason: 'parse' };
  }
  return { out };
}

/**
 * Save `value` (tokens or `auto`) as the window of `model` in the user settings of `configDir`, as `/autocompact` does. Only on the user's click or Enter:
 * the caller never calls it while drawing. The file is written by claude-settings.js `rewrite` (one writer at a time, atomic replace, compare before the
 * rename, the mode kept, a link out of the config folder refused) after a first copy beside it (`settings.json.familiar-bak`, never replaced).
 * Resolves `{ ok: true, changed }` or `{ ok: false, reason }`: `value`, `model`, `parse`, `link`, `changed`, `write`. O(file size).
 */
async function save({ configDir, model, value }) {
  if (!isWindow(value)) return { ok: false, reason: 'value' };
  if (!model || canonicalModel(model) !== model) return { ok: false, reason: 'model' };
  const result = await claudeSettings.rewrite({ configDir, backup: claudeSettings.firstCopy, change: (text) => changed(text, model, value) });
  return result.ok ? { ok: true, changed: result.changed } : { ok: false, reason: result.reason };
}

/** A window as the CLI's command takes it (composer-logic.js `windowArg`). */
const commandArg = logic.windowArg;

module.exports = { AUTO, MIN_WINDOW, MAX_WINDOW, PRESETS, MANAGED_DIRS, isWindow, parseSize, envWindow, canonicalModel, windowsIn, managedDocs, managedWindows, decide, readSources, layersOf, inEffect, payloadOf, contextOf, limitFor, render, changed, save, commandArg };
