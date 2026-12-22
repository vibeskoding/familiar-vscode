'use strict';
// The strings of the approval, question and plan cards (no `vscode` import), keyed as in the contract's copy catalogue 0.3 (sections 4
// and 9.2). Keys marked "ours" are not in the catalogue yet: they are new here and wait for the catalogue's next version.
const { fill } = require('./panel-copy');

const COPY = Object.freeze({
  'card.edit.title': 'Make this change to {file}?',
  'card.edit.added': '+{n}',
  'card.cmd.title': 'Run this command?',
  'card.tool.title': 'Allow {tool}?', // ours
  'card.opt.once': 'Allow once',
  'card.opt.session': 'Allow and edit freely for this session',
  'card.opt.no': 'Deny',
  'card.opt.tell': 'Deny and say what to do instead…',
  'card.esc': 'Esc',
  'card.keys': 'Press {range} to choose', // ours
  'card.details': 'Details', // ours
  'card.q.submit': 'Send answer',
  'card.q.skip': 'Skip',
  'card.q.other': 'Something else…',
  'card.plan.title': 'Plan ready for review',
  'card.plan.steps': '{n} steps',
  'card.plan.open': 'Open plan',
  'card.edit.open': 'Open in editor', // ours
  'card.partial': 'Part of this change is cut in this view. Open it in the editor to read all of it', // ours
  'card.field.label': 'Also sent:', // ours
  'card.plan.approve': 'Approve plan',
  'card.plan.revise': 'Keep planning',
  'card.input.label': 'Written by the agent',
  'card.risk.delete': 'Deletes files',
  'card.risk.net': 'Uses the network',
  'card.risk.outside': 'Outside the project',
  'card.escape': 'U+{hex}',
  'card.escape.aria': 'Control character U+{hex}',
  'card.state.sending': 'Sending…',
  'card.state.once': 'Allowed once',
  'card.state.session': 'Allowed for this session',
  'card.state.no': 'Denied',
  'card.state.tell': 'Denied with a note',
  'card.state.answer': 'Answered',
  'card.state.plan.ok': 'Plan approved',
  'card.state.plan.revise': 'Kept planning',
  'card.state.elsewhere': 'Answered on {client}',
  'card.state.expired': 'Expired',
  'card.state.failed': 'Not sent',
  'card.state.show': 'Show this request',
  'card.error.retry': 'Retry',
  'act.openTerminal': 'Open terminal',
  'need.bar': 'Needs you',
  'need.bar.n': 'Needs you · {n} waiting',
  'need.review': 'Review', // ours
  'card.note.placeholder': 'Tell the agent what to do instead', // ours
  'card.note.send': 'Send', // ours
  'card.client.terminal': 'terminal', // ours
  'card.client.window': 'another window', // ours
  'card.notice.hookoff': 'Approvals appear here once you allow Familiar to watch this session', // ours
  'card.notice.nokey': 'Approvals are unavailable on this machine: the system key storage did not answer', // ours
  'card.notice.bypass': 'No approvals needed in this mode', // ours
  'card.region.aria': 'Requests waiting for you', // ours
  'card.src.waiting': 'Read from the session. Answering sends the key for you', // ours
  'card.src.unverified': 'Familiar cannot confirm which request is open, so it offers only Deny. Deny stops the request that is open now', // ours
  'card.opt.deny.stop': 'Deny and stop this turn', // ours
  // The one string that names the terminal as the place of an answer. It is for a session Familiar cannot answer (R4, plan E5b B6d) and is the
  // only exception of the AR-1 lint (test/core/copy-lint.test.js); it must not be used for any other card state.
  'card.terminal.waiting': 'This request is waiting in the terminal where the session started', // ours
  'card.state.stale': 'This request is no longer open', // ours
  'card.state.gone': 'Answered elsewhere', // ours
  'card.state.unconfirmed': 'Not confirmed. The request may still be open', // ours
  'card.state.checking': 'Checking the session', // ours
  'card.large.title': 'This request is long. Open it in the editor to allow it', // ours
  'card.large.open': 'Open full text', // ours
  'card.large.hidden': '{n} characters not shown here', // ours
  'card.raw.title': 'This request could not be drawn as a form. This is what it sent', // ours
});

/** The keys the page needs. The titles, option labels and outcome lines come from the host already filled in. */
const WEBVIEW_KEYS = Object.freeze([
  'card.input.label', 'card.esc', 'card.keys', 'card.details', 'card.escape', 'card.escape.aria', 'card.state.sending', 'card.state.failed', 'card.state.show', 'card.error.retry',
  'act.openTerminal', 'need.bar', 'need.bar.n', 'need.review', 'card.note.placeholder', 'card.note.send', 'card.q.submit', 'card.q.skip', 'card.q.other',
  'card.plan.open', 'card.edit.open', 'card.partial', 'card.field.label', 'card.plan.approve', 'card.plan.revise', 'card.region.aria', 'card.notice.hookoff', 'card.notice.bypass', 'card.notice.nokey', 'card.large.title', 'card.large.open',
  'card.src.waiting', 'card.src.unverified', 'card.terminal.waiting', 'card.opt.once', 'card.opt.deny.stop', 'card.state.checking', 'card.state.unconfirmed',
]);

/** The string of card key `key` with `vars` filled in; an unknown key is a programming error. */
function copy(key, vars) {
  if (!Object.prototype.hasOwnProperty.call(COPY, key)) throw new Error(`unknown card copy key ${key}`);
  return fill(COPY[key], vars);
}

/** The strings the page reads, by key. */
const webviewCopy = () => Object.fromEntries(WEBVIEW_KEYS.map((k) => [k, COPY[k]]));

module.exports = { COPY, WEBVIEW_KEYS, copy, webviewCopy };
