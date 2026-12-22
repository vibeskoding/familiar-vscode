'use strict';
// What the composer footer shows about its session (no `vscode` import): the `composer.session` payload, made from the agents row, the
// transcript tail, the cache clock and the CLI version. One function, so the page only draws what it is given.
const cacheClock = require('./cache-clock');
const cliversion = require('./cliversion');
const { MODES } = require('./composer-protocol');
const model = require('./model');
const probes = require('./input-probe');

const CONTEXT_LIMIT_TOKENS = 200000;
const LARGE_CONTEXT_LIMIT_TOKENS = 1000000;
const LARGE_CONTEXT_MARK = '[1m]';
const MAX_CHARS = 120;
const BYPASS = 'bypassPermissions';

/** A model id for the footer: `claude-haiku-5-5` reads `haiku-5-5`; at most 120 characters. */
const modelLabel = (id) => (typeof id === 'string' && id ? id.replace(/^claude-/, '').slice(0, MAX_CHARS) : null);

/**
 * The context window of a model id in tokens: 1,000,000 when the id marks the large window, else 200,000. **[UNVERIFIED]**: the CLI
 * does not report the limit to a companion; this is the documented default.
 */
const contextLimit = (id) => (typeof id === 'string' && id.includes(LARGE_CONTEXT_MARK) ? LARGE_CONTEXT_LIMIT_TOKENS : CONTEXT_LIMIT_TOKENS);

/**
 * The modes the picker offers: the CLI's order, without Bypass unless the session already runs in it (FC-CMP-09: Bypass only where it
 * is enabled; a session in Bypass can leave it). **[UNVERIFIED]**: the session's own `permissionModes` has no documented source yet (SPK-28).
 */
const modesOf = (current) => MODES.filter((m) => m !== BYPASS || current === BYPASS);

/**
 * `composer.session` payload. `row` is the session's `claude agents --json` row or undefined (not live); `records` the transcript tail;
 * `nowMs` the time; `cli` the version probe's result (`{ ok, version }`); `extensionVersion` Familiar's; `agents` the running count.
 */
function sessionPayload({ row, records = [], nowMs, cli, extensionVersion, agents = 0 }) {
  const live = Boolean(row && row.id);
  const state = row ? model.stateOf({ ...row, inPanel: false, inOtherWindow: false }) : 'saved';
  const info = probes.sessionInfo(records);
  const clock = cacheClock.cacheClock(records, new Date(nowMs).toISOString(), { sessionState: state });
  const version = cli && cli.ok ? cli.version : null;
  return {
    live,
    working: live && state === 'working',
    readOnly: false,
    holder: null,
    mode: info.mode || null,
    modes: modesOf(info.mode),
    model: modelLabel(info.model),
    effort: info.effort ? info.effort.slice(0, 20) : null,
    tokens: info.contextTokens ? { used: info.contextTokens, limit: contextLimit(info.model) } : null,
    agents,
    clock: { visible: clock.state !== 'hidden', state: clock.state, minutes: clock.minutes },
    drift: Boolean(version) && cliversion.isDrift(version),
    version: String(extensionVersion || '').slice(0, 40),
    agentVersion: version,
    testedVersion: cliversion.highestTested(),
  };
}

module.exports = { CONTEXT_LIMIT_TOKENS, LARGE_CONTEXT_LIMIT_TOKENS, modelLabel, contextLimit, modesOf, sessionPayload };
