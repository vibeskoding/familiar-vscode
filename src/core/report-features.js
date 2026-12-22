'use strict';
// The features a problem report can name (no `vscode` import): the one list behind the dialog's dropdown, the "Expected"
// section of a report, the `feature:<id>` labels and the dropdown of .github/ISSUE_TEMPLATE/bug_report.yml
// (test/core/report-template.test.js keeps them equal).
const FEATURES = Object.freeze([
  ['sessions', 'Session list and sidebar', 'The sidebar lists every session with its current state.'],
  ['search', 'Search', 'Search finds the sessions that hold the words.'],
  ['open', 'Opening a session or starting a chat', 'The session opens in a chat tab, or a new chat starts.'],
  ['composer', 'Message box and sending', 'The message is delivered to the session, or the reason it cannot be is shown.'],
  ['transcript', 'Chat transcript', 'The conversation is shown completely and stays up to date.'],
  ['approvals', 'Approvals, questions and plans', 'The answer chosen on a card reaches the session.'],
  ['agents', 'Agents pane', 'The pane shows the background agents and their state.'],
  ['decisions', 'Decisions', 'The questions and decisions of a session are listed and can be answered.'],
  ['side-question', 'Side question (/btw)', 'The side question is answered without touching the session.'],
  ['bookmarks', 'Bookmarks', 'A bookmark is kept and opens its place in the conversation.'],
  ['history', 'History', 'The History list shows the sessions and opens the chosen one.'],
  ['diffs', 'Diffs and file changes', 'The changes of the session open as a diff.'],
  ['background', 'Background sessions and terminal', 'A background session keeps running and can be stopped, opened or dismissed.'],
  ['manage', 'Move, rename, delete and restore', 'The session is changed as asked, or nothing changes and the reason is shown.'],
  ['settings', 'Settings, startup and Claude Code CLI', 'Familiar starts and the Claude Code CLI answers.'],
  ['other', 'Something else', 'The action does what its label says.'],
].map(([id, label, expected]) => Object.freeze({ id, label, expected })));

const FEATURE_IDS = Object.freeze(FEATURES.map((f) => f.id));

/** The entry of `id`, or the "Something else" entry. */
const featureOf = (id) => FEATURES.find((f) => f.id === id) || FEATURES[FEATURES.length - 1];

module.exports = { FEATURES, FEATURE_IDS, featureOf };
