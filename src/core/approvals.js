'use strict';
// What the approvals button of the panel header says about one session (no `vscode` import): is a request waiting, and is Familiar able to
// see the session's requests at all, and if not, why. One source for the button, its popover and (through `needsYou`) the tab badge, so no
// rule is written twice. Pure functions of facts the host already holds; nothing here reads a file or a setting.

/** The ways a session is, or is not, covered. `hook` and `bypass` are watched; the others are not. */
const ROUTES = Object.freeze(['hook', 'bypass', 'terminalsOff', 'terminalsUnsupported', 'elsewhere']);
const STATES = Object.freeze(['watching', 'off', 'pending']);
const WATCHED = Object.freeze(['hook', 'bypass']);

/**
 * How the terminal setting stands: `on` (the setting is on and nothing stops it), `unsupported` (it is on, or was asked for, but this computer or
 * this CLI version cannot do it) or `off`. `enabled` is the setting, `envState` the state of the terminal environment (terminal-env.js STATES).
 */
function terminalsOf(enabled, envState) {
  if (envState === 'oldCli' || envState === 'unsupportedPlatform') return 'unsupported';
  return enabled === true ? 'on' : 'off';
}

/** Why the session is covered or not. `terminals` is `on`, `off` or `unsupported`. O(1). */
function routeOf({ bypass, covered, terminals }) {
  if (bypass) return 'bypass';
  if (covered) return 'hook';
  if (terminals === 'off') return 'terminalsOff';
  if (terminals === 'unsupported') return 'terminalsUnsupported';
  return 'elsewhere';
}

/** True when a request of the session waits for the user: the one rule the tab badge's `cards` source shares. `pending` is the number of open cards. */
const needsYou = (pending) => pending > 0;

/** The state of the button: a waiting request wins, then whether the session is watched. */
function stateOf({ pending, route }) {
  if (needsYou(pending)) return 'pending';
  return WATCHED.includes(route) ? 'watching' : 'off';
}

/** The payload of the `card.approvals` message. `keys` is the setting of the key route (an already open prompt can be answered here). */
function describe({ pending, bypass, covered, terminals, keys }) {
  const route = routeOf({ bypass, covered, terminals });
  return { state: stateOf({ pending, route }), route, keys: keys === true };
}

module.exports = { ROUTES, STATES, terminalsOf, routeOf, needsYou, stateOf, describe };
