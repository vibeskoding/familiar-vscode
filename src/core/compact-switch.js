'use strict';
// Whether the CLI compacts by itself, what decides it, and where it compacts (no `vscode` import). Sources (read 2026-12-25):
// https://code.claude.com/docs/en/settings-reference.md#autocompactenabled (`autoCompactEnabled`: any file, default true, the `/config` toggle
// writes it to the user settings; DISABLE_AUTO_COMPACT turns it off and "whichever of the two turns it off, the other can't turn it back on"),
// https://code.claude.com/docs/en/env-vars.md (`DISABLE_AUTO_COMPACT`, `DISABLE_COMPACT`: "set to 1"; `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`: the
// percentage 1-100 of the auto-compact window at which it triggers, higher values stop at the default threshold, only in sessions that compact
// before the model's context limit), https://code.claude.com/docs/en/settings.md (precedence: managed, local, project, user) and
// https://code.claude.com/docs/en/model-config.md ("Compaction near 400K on a 1M model": about 367K on a 400K window, about 967K on a 1M window).
// **Assumption**: the CLI reads the two switch variables as it reads CLAUDE_CODE_DISABLE_AGENT_VIEW (agent-view.js `envTurnsOff`, checked on 2.1.357).
const { envTurnsOff } = require('./agent-view');

const SETTING = 'autoCompactEnabled';
/** The variables that turn compaction off, the stronger first: `DISABLE_COMPACT` also disables `/compact`. */
const OFF_VARS = Object.freeze(['DISABLE_COMPACT', 'DISABLE_AUTO_COMPACT']);
const PCT_VAR = 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE';
/** Where the state comes from: `env` a variable (the editor's own, or an `env` block of a file Familiar does not write), else the deciding file. */
const SOURCES = Object.freeze(['env', 'managed', 'local', 'project', 'user', 'default']);
/** The trigger points the documentation gives (model-config.md): a window of `window` tokens on a model of `context` tokens compacts at about `at`. */
const DOCUMENTED = Object.freeze([
  Object.freeze({ window: 400000, context: 1000000, at: 367000 }),
  Object.freeze({ window: 1000000, context: 1000000, at: 967000 }),
]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The value the highest layer's `env` block gives `name`, with its scope, or undefined. O(layers). */
function envBlock(layers, name) {
  for (const { scope, json } of layers) {
    if (isObject(json) && isObject(json.env) && typeof json.env[name] === 'string') return { scope, value: json.env[name] };
  }
  return undefined;
}

/**
 * The switch in effect. `layers` are `{ scope, json }` highest first (managed documents, the last first; then local, project, user; `json` undefined
 * for a file that exists but could not be read); `env` the editor's own variables. Returns `{ on, source, name, canToggle }`: `name` the variable that
 * turns it off (null otherwise); `canToggle` whether a write of the user file decides it (the user file decides or nothing does, and the user file,
 * when there is one, was read): only then Familiar offers the switch. O(layers).
 */
function decide({ layers = [], env = {} }) {
  for (const name of OFF_VARS) {
    if (envTurnsOff(env[name])) return { on: false, source: 'env', name, canToggle: false };
    const block = envBlock(layers, name);
    if (block && envTurnsOff(block.value)) return { on: false, source: block.scope === 'managed' ? 'managed' : 'env', name, canToggle: false };
  }
  const deciding = layers.find((l) => isObject(l.json) && typeof l.json[SETTING] === 'boolean');
  const user = layers.find((l) => l.scope === 'user');
  const userRead = !user || isObject(user.json);
  const source = deciding ? deciding.scope : 'default';
  return { on: deciding ? deciding.json[SETTING] : true, source, name: null, canToggle: userRead && (source === 'user' || source === 'default') };
}

/** A percentage as the variable takes it: a whole number from 1 to 100, else undefined (the CLI's reading of anything else is not documented). */
function percentOf(raw) {
  if (typeof raw !== 'string' || !/^\s*\d{1,3}\s*$/.test(raw)) return undefined;
  const value = Number(raw);
  return value >= 1 && value <= 100 ? value : undefined;
}

/**
 * The override in effect: `{ known: true, pct: null }` when nothing sets it, `{ known: true, pct }` when every place that sets it agrees on one
 * usable value, else `{ known: false }` (a value the documentation does not cover, or the editor and a file disagree: which wins is not documented). O(layers).
 */
function overrideOf({ layers = [], env = {} }) {
  const raws = [env[PCT_VAR], (envBlock(layers, PCT_VAR) || {}).value].filter((v) => v !== undefined);
  if (!raws.length) return { known: true, pct: null };
  const values = raws.map(percentOf);
  if (values.some((v) => v === undefined) || values.some((v) => v !== values[0])) return { known: false };
  return { known: true, pct: values[0] };
}

/**
 * Where the CLI compacts, in tokens, or null when it cannot be told from the documentation: auto-compact off, a window that is `auto` (the CLI's tuned
 * size is not reported), a window and model the documentation gives no point for, an unknown override, or an override on a window as large as the
 * context (it applies only before the context limit). With an override the point is that share of the window, never past the default. O(1).
 */
function triggerAt({ on, window, context, override }) {
  if (!on || !Number.isInteger(window) || !override || !override.known) return null;
  const point = DOCUMENTED.find((d) => d.window === window && d.context === context);
  if (!point) return null;
  if (override.pct === null) return point.at;
  if (window >= context) return null;
  return Math.min(Math.round((window * override.pct) / 100), point.at);
}

/**
 * The `autoCompact` field of `composer.session` (composer-protocol.js AUTO_COMPACT): the switch `state` (`decide`), `scale` what 100 % of the ring is
 * (`window` while the CLI compacts at a window smaller than the model's `context`, else `context`), and `at` where it compacts (`triggerAt`), from the
 * window in effect (compact-window.js `decide`) and the `override` (`overrideOf`). O(1).
 */
function payloadOf({ state, window, context, override }) {
  const value = window && Number.isInteger(window.value) ? window.value : null;
  const capped = value !== null && Number.isInteger(context) ? Math.min(value, context) : value;
  const scale = state.on && value !== null && Number.isInteger(context) && value < context ? 'window' : 'context';
  return { on: state.on, source: state.source, name: state.name, canToggle: state.canToggle, scale, at: triggerAt({ on: state.on, window: capped, context, override }) };
}

module.exports = { SETTING, OFF_VARS, PCT_VAR, SOURCES, DOCUMENTED, decide, percentOf, overrideOf, triggerAt, payloadOf };
