'use strict';
// Every cause, effect and action a problem report can hold (no `vscode` import). The texts are fixed: nothing of an error
// message, a title, a path or a payload is ever copied; a message only selects its entry. A `{}` in a template stands for the
// variable part of a message, which is matched and then dropped.
const panelCopy = require('./panel-copy');
const composerCopy = require('./composer-copy');

const UNLISTED_ERROR = 'notice.error';
const UNLISTED_WARNING = 'notice.warning';

/** `code: [feature, severity, cause, effect, ...message templates]`. */
const ENTRIES = Object.freeze({
  [UNLISTED_ERROR]: ['other', 'error', 'An action in Familiar', 'An error notification was shown'],
  [UNLISTED_WARNING]: ['other', 'warning', 'An action in Familiar', 'A warning notification was shown'],
  'delete.failed': ['manage', 'error', 'Delete a session', 'The delete failed', 'Delete failed: {}', 'Cannot delete "{}": {}', '"{}" has no valid session id or folder, so it cannot be deleted.', '"{}" is stopped but was not deleted: {}', '"{}" is stopped, but Delete cannot check that nothing else runs, so nothing was deleted: {}'],
  'delete.refused': ['manage', 'warning', 'Delete a session', 'The delete was refused', '"{}" is being opened or moved already. Delete it again in a moment.', '{}, so nothing was stopped or deleted. Delete it again in a moment.', 'Could not stop "{}", so nothing was deleted: {}'],
  'running.check': ['manage', 'error', 'Check whether a session is running', 'The check failed', 'Cannot check whether "{}" is running: {}', 'Cannot check whether the sessions are running: {}'],
  'restore.failed': ['manage', 'error', 'Restore a deleted session', 'The restore failed', 'Could not restore "{}": {}', 'Could not find "{}" in the trash ({}).'],
  'move.failed': ['manage', 'error', 'Move a session to another folder', 'The move failed', 'Could not move "{}": {}', 'Cannot move to that folder: {}', '"{}" has no valid session id or folder, so it cannot be moved.'],
  'move.settings': ['manage', 'warning', 'Move a session to another folder', 'The previous folder was not added to the project settings', "The previous folder was not added to the project's Claude Code settings: {}"],
  'rename.failed': ['manage', 'error', 'Rename a session', 'The rename failed', 'Rename failed: {}', '"{}" did not stop, so it was not renamed.', '"{}" is working; rename it once it is idle.'],
  'open.folder': ['open', 'error', 'Open a session', 'Its folder is not available', '"{}" cannot open: its folder {} is not available ({}). Make it available again, for example by mounting its drive.', 'Could not open the window of that folder: {}'],
  'open.failed': ['open', 'error', 'Open a session', 'The session did not open', 'Could not open "{}": {}', 'Could not open "{}" in the chat panel: {}', 'The Claude Code chat panel refused "{}". {}', 'Close the chat of "{}" first (it is not in a tab).'],
  'open.terminal': ['background', 'error', 'Open a session in a terminal', 'The terminal did not open', 'Could not open "{}" in a terminal: {}'],
  'background.keep': ['background', 'error', 'Keep or stop a session in the background', 'It was not kept or stopped', 'Could not keep "{}" in Background: {}', '"{}" did not stop, so it stays in the background.', '"{}" was not killed: {}'],
  'background.dismiss': ['background', 'error', 'Dismiss a background session', 'It was not dismissed', 'Could not dismiss "{}": {}', panelCopy.copy('smn.dismiss.refused', { title: '{}', reason: '{}' })],
  'background.id': ['background', 'error', 'Act on a background session', 'The session has no valid background id', '"{}" has no valid background id.'],
  'cli.command': ['settings', 'error', 'A Claude Code CLI command', 'The command failed', 'claude {} failed: {}'],
  'cli.missing': ['settings', 'error', 'Familiar started a Claude Code CLI call', 'The CLI was not found', 'Claude Code CLI not found. {}'],
  'window.record': ['settings', 'warning', 'Familiar recorded this window', 'The record failed', 'Familiar cannot record that this window is running ({}), {}'],
  'panel.load': ['open', 'error', 'Load a chat tab', 'The tab did not load', panelCopy.copy('err.load')],
  'panel.limit': ['open', 'warning', 'Open another chat tab', 'The tab limit was reached', panelCopy.copy('plc.limit')],
  'panel.action': ['transcript', 'error', 'An action in the chat panel', 'The action failed', panelCopy.copy('err.action')],
  'diff.open': ['diffs', 'error', 'Open the changes of a session', 'The diff did not open', panelCopy.copy('diff.error', { reason: '{}' }), panelCopy.copy('chg.error')],
  'link.refused': ['transcript', 'warning', 'Click a link in the chat', 'The link was not opened', panelCopy.copy('link.refused')],
  'cli.failed': ['settings', 'error', 'Familiar called the Claude Code CLI', 'The call failed'],
  'cli.timeout': ['settings', 'error', 'Familiar called the Claude Code CLI', 'No answer in time'],
  'send.failed': ['composer', 'error', 'Send clicked', 'The message was not delivered'],
  'send.unconfirmed': ['composer', 'error', 'Send clicked', 'Delivery was not confirmed in time'],
  'start.failed': ['open', 'error', 'A new chat was started', 'The session did not start'],
  'transcript.failed': ['transcript', 'error', 'The transcript was read', 'It could not be shown'],
  'load.stuck': ['transcript', 'error', 'A session was opened', 'Still loading after 30 s'],
  'card.failed': ['approvals', 'error', 'A card was answered', 'The answer was not sent or not confirmed'],
  'sq.failed': ['side-question', 'error', 'A side question was asked', 'No answer came back'],
  'diagram.failed': ['transcript', 'warning', 'A diagram was drawn', 'It could not be drawn'],
  'page.error': ['transcript', 'error', 'The chat panel page was running', 'An unexpected error was thrown in the page'],
  'page.rejection': ['transcript', 'error', 'The chat panel page was running', 'A background step of the page failed'],
  'host.rejection': ['other', 'error', 'Familiar was running', 'A background step of the extension failed'],
});

/** The notes of the composer are our own fixed strings, so each is its own entry: `cmp.note.*` and the failed compaction. */
const NOTE_KEY = /^cmp\.(note|autocompact\.failed)\./;

/** What the user did, by the message the chat panel's page sent. Anything not listed is not a step. */
const ACTIONS = Object.freeze({
  ready: 'Opened or showed a chat tab',
  'composer.send': 'Clicked Send',
  'composer.compact': 'Asked to compact the conversation',
  'composer.command': 'Chose a command from the command menu',
  'composer.attach': 'Added an attachment',
  'composer.terminal': 'Asked for the terminal step',
  'composer.focusView': 'Switched Focus view',
  'composer.focusSaved': 'Restored Focus view',
  'chat.new': 'Started a new chat',
  'history.open': 'Opened History',
  'history.choose': 'Chose a session in History',
  'bookmarks.toggle': 'Opened or closed Bookmarks',
  'diff.open': 'Opened the changes',
  'transcript.openDiff': 'Opened the diff of one edit',
  'transcript.retry': 'Clicked Retry',
  'transcript.rewind': 'Chose Rewind',
  'transcript.open': 'Opened a large entry',
  'transcript.link': 'Clicked a link',
  'file.open': 'Clicked a file path',
  'menu.run': 'Chose an item of the session menu',
  'dirs.open': 'Opened Manage Directory',
  'addDir.pick': 'Chose Add Directory',
  'session.takeover': 'Chose Continue here',
  'card.answer': 'Answered a card',
  'card.retry': 'Retried a card',
  'card.approvals': 'Opened the approvals',
  'sq.ask': 'Asked a side question',
  'diagram.open': 'Expanded a diagram',
});
const COMMAND_STEP = /^command:familiar\.[A-Za-z][A-Za-z.]{0,60}$/;

/** The sentence of an action code, or undefined. */
function actionOf(code) {
  if (typeof code !== 'string') return undefined;
  if (Object.prototype.hasOwnProperty.call(ACTIONS, code)) return ACTIONS[code];
  return COMMAND_STEP.test(code) ? `Ran the command ${code.slice('command:'.length)}` : undefined;
}

/** Where a variable part of a template stood: the effect reads without it. */
const withoutSlots = (template) => template.replace(/\{[A-Za-z]*\}/g, '…');

/** `{ feature, severity, cause, effect }` of `code`, or undefined when the catalogue has no such entry. */
function entryOf(code) {
  if (typeof code !== 'string') return undefined;
  if (Object.prototype.hasOwnProperty.call(ENTRIES, code)) {
    const [feature, severity, cause, effect] = ENTRIES[code];
    return { feature, severity, cause, effect };
  }
  if (!NOTE_KEY.test(code)) return undefined;
  const text = composerCopy.COPY[code];
  return typeof text === 'string' ? { feature: 'composer', severity: 'error', cause: 'A message box action', effect: withoutSlots(text) } : undefined;
}

/** Whether `text` is `template` with any text in place of each `{}`. O(length x slots): each literal part is found once, left to right. */
function matches(text, template) {
  const parts = template.split(/\{[A-Za-z]*\}/);
  if (parts.length === 1) return text === template;
  const last = parts[parts.length - 1];
  if (!text.startsWith(parts[0]) || !text.endsWith(last)) return false;
  let at = parts[0].length;
  for (const part of parts.slice(1, -1)) {
    const found = text.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return at <= text.length - last.length;
}

/** The code of a notification's message, or `fallback` for a message the catalogue does not list. O(templates x length). */
function codeOfMessage(message, fallback) {
  const text = String(message);
  const found = Object.entries(ENTRIES).find(([, [, , , , ...templates]]) => templates.some((t) => matches(text, t)));
  return found ? found[0] : fallback;
}

module.exports = { ENTRIES, ACTIONS, entryOf, actionOf, codeOfMessage, matches, UNLISTED_ERROR, UNLISTED_WARNING };
