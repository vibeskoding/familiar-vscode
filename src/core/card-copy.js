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
  // The CLI's own "don't ask again" proposal (ours): where it is remembered, then each rule or folder (src/core/permission-rules.js).
  'card.always.session': 'Allow for the rest of this session, without asking again:',
  'card.always.local': 'Always allow in this project, only for you (.claude/settings.local.json):',
  'card.always.project': 'Always allow in this project, for everyone who uses it (.claude/settings.json):',
  'card.always.user': 'Always allow in all your projects (~/.claude/settings.json):',
  'card.always.folder': 'access to the folder {path}',
  'card.always.every': 'every use of {tool}',
  'card.esc': 'Esc',
  'card.keys': 'Press {range} to choose', // ours
  'card.details': 'Details', // ours
  'card.q.submit': 'Send answer',
  'card.q.skip': 'Skip',
  'card.q.other': 'Something else…',
  'card.plan.title': 'Plan ready for review',
  'card.plan.steps': '{n} steps',
  'card.plan.open': 'Open in a tab', // ours
  'card.plan.edit': 'Edit plan', // ours
  'card.plan.more': 'Show more', // ours
  'card.plan.less': 'Show less', // ours
  'card.plan.doc': 'Plan', // ours
  'card.edit.open': 'Open in editor', // ours
  'card.partial': 'Part of this change is cut in this view. Open it in the editor to read all of it', // ours
  'card.field.label': 'Also sent:', // ours
  'card.plan.approve': 'Approve, ask before edits',
  'card.plan.auto': 'Approve, use auto mode',
  'card.plan.autoEdits': 'Approve, edit freely', // ours
  'card.plan.autoBypass': 'Approve, bypass permissions', // ours
  'card.plan.confirm': 'Approve the plan and switch this session to {mode}?', // ours
  'card.plan.confirm.button': 'Approve', // ours
  'card.plan.revise': 'Keep planning',
  'card.plan.feedback': 'Send feedback',
  'card.plan.note': 'What should change?', // ours
  // The plan's file (ours): who changed the text on screen, and why an approval was not sent.
  'card.plan.state.you': 'Edited by you',
  'card.plan.state.disk': 'The plan file changed on disk. Read it again before you answer.',
  'card.plan.state.changed': 'The plan changed. Read it again, then approve.',
  'card.plan.state.unsaved': 'The plan has unsaved changes in the editor. Save it, then approve.',
  'card.plan.state.unsafe': 'The plan file is a link, too large or not an ordinary Markdown file, so it cannot be approved here. Keep planning here, or open the terminal.',
  'card.plan.state.empty': 'The plan is empty, so it cannot be approved.',
  'card.plan.state.stuck': 'The approval could not be taken back from disk, so it was not sent again. Retry once more, or open the terminal.',
  'card.plan.comments': 'Comments: {n}',
  'card.plan.preview': 'Message to send',
  'card.plan.toolong': 'This feedback is too large to send. Shorten or delete comments.',
  'card.plan.nofeedback': 'Comments and notes cannot be sent from this card. Keep planning here, or open the terminal to type your feedback.',
  'card.input.label': 'Written by the agent',
  'card.risk.delete': 'Deletes files',
  'card.risk.net': 'Uses the network',
  'card.risk.outside': 'Outside the project',
  'card.escape': 'U+{hex}',
  'card.escape.aria': 'Control character U+{hex}',
  'card.state.sending': 'Sending…',
  'card.state.once': 'Allowed once',
  'card.state.session': 'Allowed for this session',
  'card.state.always': 'Allowed, not to be asked again', // ours
  'card.state.no': 'Denied',
  'card.state.tell': 'Denied with a note',
  'card.state.answer': 'Answered',
  'card.state.plan.ok': 'Plan approved',
  'card.state.plan.revise': 'Kept planning',
  'card.state.plan.auto': 'Plan approved, auto mode',
  'card.state.plan.autoEdits': 'Plan approved, edit freely', // ours
  'card.state.plan.autoBypass': 'Plan approved, bypass permissions', // ours
  'card.state.plan.feedback': 'Feedback sent; kept planning',
  'card.state.elsewhere': 'Answered on {client}',
  'card.state.expired': 'Expired',
  // Why a request expired (ours), one line under the outcome of its history entry. Only a cause the host saw is named; anything else is `unknown`.
  'card.expired.timeout': 'No answer within {minutes} minutes. If the session still asks, answer where it runs', // ours
  'card.expired.stopped': 'The turn stopped before an answer', // ours
  'card.expired.changed': 'The request changed or closed, so your answer was not sent', // ours
  'card.expired.unknown': 'Closed before an answer was confirmed. If the session still asks, answer where it runs', // ours
  'card.state.failed': 'Not sent',
  'card.state.show': 'Show this request',
  'card.error.retry': 'Retry',
  'act.openTerminal': 'Open terminal',
  'card.screen.close': 'Close screen',
  'need.bar': 'Needs you',
  'need.bar.n': 'Needs you · {n} waiting',
  'need.review': 'Review', // ours
  'card.note.placeholder': 'Tell the agent what to do instead', // ours
  'card.note.send': 'Send', // ours
  'card.client.terminal': 'terminal', // ours
  'card.client.window': 'another window', // ours
  // The approvals button of the header and its popover (ours). The state is said in words in the name, so colour is never the only signal.
  'card.appr.watching': 'Approvals: watching this session',
  'card.appr.off': 'Approvals: not watched. Click for what to do',
  'card.appr.pending': 'Approvals: a request is waiting',
  'card.appr.aria': 'Approvals for this session',
  'card.appr.s.watching': 'Watched: the permission requests of this session show here as cards.',
  'card.appr.s.pending': 'A request is waiting for your answer above the message box.',
  'card.appr.r.terminalsOff': 'Not watched: watching terminal sessions is off. Turn it on, or answer where the session runs.',
  'card.appr.r.terminalsUnsupported': 'Not watched: that needs Claude Code CLI 2.1.280 or later on macOS or Linux. Answer where the session runs.',
  'card.appr.r.elsewhere': 'Not watched: a request may show here with few buttons. If it does not, answer where the session runs.',
  'card.appr.r.elsewhereNoKeys': 'Not watched: answer the permission requests of this session where it runs.',
  'card.appr.keys': 'A prompt that is already open cannot be answered here while answering by keys is off.',
  'card.appr.turnOn': 'Turn on for terminals',
  'card.appr.settings': 'Open settings',
  // Which sessions are watched, and the buttons of "watch all sessions" (ours).
  'card.appr.all.on': 'All sessions on this computer are watched, in every project. Restart a running one that still asks only where it runs.',
  'card.appr.all.editor': 'Watched now: sessions of Familiar and of the terminals of this editor, not every session.',
  'card.appr.all.familiar': 'Watched now: only the sessions that Familiar starts, not every session.',
  'card.appr.all.stale': 'Watching all sessions needs a renewal: the editor or its key changed, so the hook no longer works.',
  'card.appr.all.disabled': 'Hooks are turned off in your Claude Code settings (disableAllHooks), so not every session is watched.',
  'card.appr.all.unsafe': 'The hook that watches all sessions runs a program that another user could replace. Stop watching all sessions.',
  'card.appr.all.blocked': 'Familiar cannot watch all sessions: your Claude Code user settings cannot be read or safely written.',
  'card.appr.all.what': 'Adds a hook to your Claude Code user settings at once, for all projects on this computer (with Remote-SSH, the remote one).',
  'card.appr.watchAll': 'Watch all sessions',
  'card.appr.renewAll': 'Renew the hook',
  'card.appr.stopAll': 'Stop watching all sessions',
  'card.notice.nokey': 'Approvals are unavailable on this machine: the system key storage did not answer', // ours
  'card.appr.r.nokey': 'Not watched: this window has no signing key, so answer where the session runs.',
  'card.appr.r.nospool': 'Not watched: this window is not listening for requests yet, so answer where the session runs.',
  'card.notice.bypass': 'Bypass mode: Claude Code rarely asks, but a request can still appear here', // ours
  // The same note on the approvals popup's title line; the sentence above stays its tooltip and accessible text.
  'card.notice.bypass.short': 'Bypass mode: rarely asks', // ours
  'card.log.name': 'Approvals', // ours
  'card.log.new': 'Approvals, {n} new', // ours
  'card.region.aria': 'Requests waiting for you', // ours
  'card.src.waiting': 'Read from the session. Answering sends the key for you', // ours
  'card.src.unverified': 'Familiar cannot confirm which request is open, so it offers only Deny. Deny stops the request that is open now', // ours
  'card.opt.deny.stop': 'Deny and stop this turn', // ours
  // The one string that names the terminal as the place of an answer. It is for a session Familiar cannot answer (R4, plan E5b B6d) and is the
  // only exception of the AR-1 lint (test/core/copy-lint.test.js); it must not be used for any other card state.
  'card.terminal.waiting': 'This request is waiting in the terminal where the session started', // ours
  'card.asker': 'Asked by the {name} agent', // ours
  'card.wait.title': 'The session is waiting for you', // ours
  'card.why.several': 'No button: more than one call of this session has no result yet, so Familiar cannot tell which one the CLI is asking about', // ours
  'card.why.planfile': 'No button: the CLI has not written this request down yet, so the plan is read from the session\'s plan file and is for review only', // ours
  'card.why.unreadable': 'No button: the session is waiting, but Familiar cannot read which request is open', // ours
  'card.why.dialog': 'No button: this is a dialog that a card cannot answer (sandbox, trust or another prompt)', // ours
  'card.why.screen': 'No button: Familiar cannot match this request with the dialog on the session\'s screen, so it sends no key', // ours
  'card.why.off': 'No button: answering from cards is off (setting familiar.cards.keyAnswers)', // ours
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
  'act.openTerminal', 'card.screen.close', 'need.bar', 'need.bar.n', 'need.review', 'card.note.placeholder', 'card.note.send', 'card.q.submit', 'card.q.skip', 'card.q.other',
  'card.plan.open', 'card.plan.edit', 'card.plan.more', 'card.plan.less', 'card.plan.doc', 'card.plan.state.you', 'card.plan.state.disk', 'card.plan.state.changed', 'card.plan.state.unsaved', 'card.plan.state.unsafe', 'card.plan.state.empty', 'card.plan.state.stuck', 'card.edit.open', 'card.partial', 'card.field.label', 'card.plan.approve', 'card.plan.auto', 'card.plan.autoEdits', 'card.plan.autoBypass', 'card.plan.revise', 'card.plan.feedback', 'card.plan.note', 'card.plan.comments', 'card.plan.preview', 'card.plan.toolong', 'card.plan.nofeedback', 'card.region.aria', 'card.notice.bypass', 'card.notice.bypass.short', 'card.notice.nokey', 'card.log.name', 'card.log.new', 'card.large.title', 'card.large.open',
  'card.appr.watching', 'card.appr.off', 'card.appr.pending', 'card.appr.aria', 'card.appr.s.watching', 'card.appr.s.pending', 'card.appr.r.elsewhereNoKeys', 'card.appr.r.terminalsOff',
  'card.appr.r.terminalsUnsupported', 'card.appr.r.elsewhere', 'card.appr.r.nokey', 'card.appr.r.nospool', 'card.appr.keys', 'card.appr.turnOn', 'card.appr.settings',
  'card.appr.all.on', 'card.appr.all.editor', 'card.appr.all.familiar', 'card.appr.all.stale', 'card.appr.all.disabled', 'card.appr.all.blocked', 'card.appr.all.unsafe', 'card.appr.all.what', 'card.appr.watchAll', 'card.appr.renewAll', 'card.appr.stopAll',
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
