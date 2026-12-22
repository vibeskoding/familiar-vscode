'use strict';
// What the composer footer shows about its session (no `vscode` import): the `composer.session` payload, made from the agents row, the
// transcript tail, the cache clock and the CLI version. One function, so the page only draws what it is given.
const cacheClock = require('./cache-clock');
const cliversion = require('./cliversion');
const { MODES } = require('./composer-protocol');
const model = require('./model');
const models = require('./models');
const { figure } = require('./panel-format');
const { copy } = require('./panel-copy');
const logic = require('./composer-logic');
const probes = require('./input-probe');

const CONTEXT_LIMIT_TOKENS = 200000;
const LARGE_CONTEXT_LIMIT_TOKENS = 1000000;
const LARGE_CONTEXT_MARK = '[1m]';
const MAX_CHARS = 120;
const BYPASS = 'bypassPermissions';
/** FC-CMP-07: the share of the context window from which the ring shows, when the setting is absent or not a number. */
const RING_AT_DEFAULT = 0;
const PERCENT_MAX = 100;

/** The ring threshold of the setting: a whole percent from 0 to 100, else the default. O(1). */
const ringThreshold = (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(PERCENT_MAX, Math.max(0, Math.round(value))) : RING_AT_DEFAULT);

/** A model id for the footer: `claude-haiku-5-5` reads `haiku-5-5`; at most 120 characters. */
const modelLabel = (id) => (typeof id === 'string' && id ? id.replace(/^claude-/, '').slice(0, MAX_CHARS) : null);

/**
 * The context window of a model id in tokens: 1,000,000 when the id marks the large window, else 200,000. **[UNVERIFIED]**: the CLI
 * does not report the limit to a companion; this is the documented default.
 */
const contextLimit = (id, used = 0) => (typeof id === 'string' && id.includes(LARGE_CONTEXT_MARK) || used > CONTEXT_LIMIT_TOKENS ? LARGE_CONTEXT_LIMIT_TOKENS : CONTEXT_LIMIT_TOKENS);

/**
 * The modes the picker offers: the CLI's order, without Bypass unless the session has it: it runs in it, or ran in it before (FC-CMP-09: Bypass only
 * where it is enabled; a session in Bypass can leave it and come back). **[UNVERIFIED]**: the session's own `permissionModes` has no documented source yet (SPK-28).
 */
const modesOf = (current, hadBypass = false) => MODES.filter((m) => m !== BYPASS || current === BYPASS || hadBypass);

const ranInBypass = (records) => records.some((r) => r.permissionMode === BYPASS);

/**
 * The one step Shift+Tab may take now, or why none: `{ ok: true, next, needsConfirm }` or `{ ok: false, reason }` with `unknown` (the mode is not
 * known: nothing is pressed), `far` (`target` is not the next mode: modes change one step at a time), `same` or `bypass` (the step needs the user's
 * confirmation: it lands on Bypass, or it leaves Plan, whose next mode is Bypass in a session that allows it, which the outside cannot see).
 * Nothing is ever pressed twice from one reading: after a press the mode is unknown until a prompt shows it. O(modes).
 */
function modeStep({ modes, current, target, confirmed = false }) {
  const at = modes.indexOf(current);
  if (at < 0) return { ok: false, reason: 'unknown' };
  const next = modes[(at + 1) % modes.length];
  if (target === current) return { ok: false, reason: 'same' };
  if (target !== next) return { ok: false, reason: 'far', next };
  const needsConfirm = next === BYPASS || current === 'plan';
  if (needsConfirm && !confirmed) return { ok: false, reason: 'bypass', next };
  return { ok: true, next, needsConfirm };
}

/** What the page needs to offer the step: `{ modeNext, modeNeedsConfirm }`, with no next while the mode is unknown. */
function modeOffer(modes, current) {
  const step = modeStep({ modes, current, target: modes[(modes.indexOf(current) + 1) % modes.length] || '', confirmed: true });
  return step.ok ? { modeNext: step.next, modeNeedsConfirm: step.needsConfirm } : { modeNext: null, modeNeedsConfirm: false };
}

/** The context usage as the terminal writes it, `90k/1M 9%`, or null when the figures are not known. O(1). */
function contextText(tokens) {
  if (!tokens) return null;
  return `${figure(tokens.used, copy)}/${figure(tokens.limit, copy)} ${logic.percentUsed(tokens.used, tokens.limit)}%`;
}

/** The same figures in words for the accessible name and the tooltip: `Context: 861 thousand of 1 million tokens used, 86 percent`, or null when unknown. O(1). */
function contextWords(tokens) {
  if (!tokens) return null;
  const words = (key, vars) => copy(key === 'fmt.k' ? 'cmp.ctx.k' : 'cmp.ctx.m', vars);
  return copy('cmp.ctx.words', { used: figure(tokens.used, words), limit: figure(tokens.limit, words), pct: logic.percentUsed(tokens.used, tokens.limit) });
}

/**
 * `composer.session` payload. `row` is the session's `claude agents --json` row or undefined (not live); `records` the transcript tail;
 * `nowMs` the time; `holder` who has the session open outside Familiar (`session-state.holderOf`), `takeover` that the user chose to continue anyway (FC-SES-06); `cli` the version probe's result (`{ ok, version }`); `extensionVersion` Familiar's; `agents` the running count; `modelInfo` (`{ key, efforts }`) is what the capability snapshot says of the current model, else the seed catalogue answers.
 */
function sessionPayload({ row, records = [], nowMs, cli, extensionVersion, agents = 0, tasks = 0, modePressAt, modeSeen, bypassSeen = false, screenModes = false, ringAt = RING_AT_DEFAULT, holder = null, takeover = false, modelInfo = {} }) {
  const live = Boolean(row && row.id);
  const state = row ? model.stateOf({ ...row, inPanel: false, inOtherWindow: false }) : 'saved';
  const info = probes.sessionInfo(records);
  const clock = cacheClock.workingClock(records, new Date(nowMs).toISOString(), { working: live && state === 'working' });
  const version = cli && cli.ok ? cli.version : null;
  // After a Shift+Tab the transcript does not show the new mode until the next prompt: until then it is what the screen said (`modeSeen`), else unknown, never guessed.
  const unwritten = modePressAt !== undefined && probes.modeSince(records, modePressAt) === undefined;
  const pending = unwritten && !modeSeen;
  const mode = unwritten ? modeSeen || null : info.mode || null;
  const modes = modesOf(mode || info.mode, bypassSeen || ranInBypass(records));
  const usage = info.contextTokens ? { used: info.contextTokens, limit: contextLimit(info.model, info.contextTokens) } : null;
  return {
    live,
    working: live && state === 'working',
    readOnly: Boolean(holder) && !takeover,
    holder: holder ? String(holder).slice(0, MAX_CHARS / 2) : null,
    mode,
    modes,
    modeAny: screenModes && live,
    waiting: live && Boolean(row.waitingFor || row.status === 'waiting'),
    modePending: pending,
    ...modeOffer(modes, mode),
    model: models.chipName(info.model),
    modelKey: modelInfo.key !== undefined ? modelInfo.key : (models.resolve(info.model) || {}).id || null,
    modelRaw: typeof info.model === 'string' ? info.model.slice(0, MAX_CHARS) : null,
    ultracode: typeof info.ultracode === 'boolean' ? info.ultracode : null,
    efforts: modelInfo.efforts ? [...modelInfo.efforts] : [...models.effortsOf(info.model)],
    effort: info.effort ? info.effort.slice(0, 20) : null,
    tokens: usage,
    ringAt: ringThreshold(ringAt),
    compacting: false,
    ownCompactions: [],
    agents,
    tasks,
    ctx: contextText(usage),
    ctxWords: contextWords(usage),
    clock: { visible: clock.state !== 'hidden', state: clock.state, minutes: clock.minutes, ttl: clock.ttl },
    ttlSetting: null,
    ttlSupported: cliversion.supportsCacheTtl(version),
    ttlLocked: false,
    drift: Boolean(version) && cliversion.isDrift(version),
    version: String(extensionVersion || '').slice(0, 40),
    agentVersion: version,
    testedVersion: cliversion.highestTested(),
  };
}

/**
 * True when an environment variable of the host pins the cache lifetime (`FORCE_PROMPT_CACHING_5M` or `CLAUDE_CODE_PROMPT_CACHE_TTL`): it outranks the
 * setting (https://code.claude.com/docs/en/prompt-caching.md, read 2026-12-22), so the choice would have no effect and is not offered. O(1).
 */
const cacheTtlLocked = (env) => Boolean(env && (env.FORCE_PROMPT_CACHING_5M || env.CLAUDE_CODE_PROMPT_CACHE_TTL));

module.exports = { cacheTtlLocked, CONTEXT_LIMIT_TOKENS, LARGE_CONTEXT_LIMIT_TOKENS, modelLabel, contextLimit, modesOf, ranInBypass, modeStep, modeOffer, ringThreshold, contextText, contextWords, sessionPayload };
