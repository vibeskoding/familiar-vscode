'use strict';
// The strings of the Familiar chat panel, keyed as in the contract's copy catalogue 0.2 (no `vscode` import). Only the keys that
// the shipped panel uses are here; a later epic adds its own. Every string reaches the user through `copy` or `webviewCopy`.

const COPY = Object.freeze({
  'hdr.diff.aria': '{added} lines added, {removed} lines removed in this session',
  'hdr.diff.k': '{n}k',
  'hdr.diff.m': '{n}M',
  'hdr.diff.tip': '{files} files changed in {folder}: {added} added, {removed} removed. Click to review',
  'hdr.diff.tip.one': '1 file changed in {folder}: {added} added, {removed} removed. Click to review',
  'hdr.diff.untrusted': 'Changes are not counted because this window is in Restricted Mode. Click to manage trust',
  'hdr.diff.outside': 'Changes are not counted because this folder is not open in this window. Open it to see them',
  'hdr.bookmark': 'Bookmarks',
  'hdr.bookmark.on': 'Hide bookmarks',
  'hdr.history': 'History',
  'hdr.new': 'New session',
  'hdr.new.soon': 'New session is coming soon',
  'hdr.addDir.soon': 'Adding a folder is coming soon',
  'hdr.addDir': 'Add a folder to this chat',
  'hdr.addDir.off': 'No live chat to add a folder to',
  'addDir.pick.title': 'Choose a folder to add to this chat',
  'addDir.pick.button': 'Add folder',
  'bm.title': 'Bookmarked replies',
  'bm.close': 'Close bookmarked replies',
  'bm.list.aria': 'Bookmarked replies, oldest first',
  'bm.empty': 'No bookmarks in this chat yet',
  'bm.empty.hint': 'Use the bookmark icon under a reply to save it here',
  'hist.aria': 'Past sessions',
  'hist.search': 'Search past sessions',
  'hist.empty': 'No past sessions yet',
  'hist.noMatch': 'Nothing matches "{query}"',
  'hist.loading': 'Loading sessions…',
  'hist.error': 'The sessions could not be listed',
  'hist.count': '{n} sessions',
  'hist.count.one': '1 session',
  'hist.more': 'Showing the newest {n}. Type to narrow the list',
  'hist.time.now': 'now',
  'hist.time.min': '{n}m',
  'hist.time.hour': '{n}h',
  'hist.time.day': '{n}d',
  'chg.tab': 'Changes in {session} · {n} files',
  'chg.tab.one': 'Changes in {session} · 1 file',
  'chg.capped': 'Showing the first {n} changed files; the count above includes the rest',
  'chg.error': 'The changes could not be opened',
  'chg.empty': 'No changes in this folder yet',
  'chg.notRepo': 'This folder is not a git repository, so there is nothing to compare',
  'plc.tab.new': 'New session',
  'new.pick.title': 'Choose the folder for the new session',
  'new.pick.current': 'This session\'s folder',
  'new.pick.open': 'Open in this window',
  'new.pick.browse': 'Choose another folder…',
  'new.browse.button': 'Start session here',
  'new.err.folder': 'That folder is not available, so no session was started',
  'new.err.cli': 'The session could not start: {reason}',
  'new.err.unlisted': 'The session started but is not listed yet. Find it under Background',
  'plc.limit': 'Too many chats are open here. Close one to open another',
  'err.load': 'This chat could not load',
  'err.action': 'The panel could not do that',
});

/** The keys the webview needs (it never reads the whole table). */
const WEBVIEW_KEYS = Object.freeze([
  'hdr.bookmark', 'hdr.bookmark.on', 'hdr.history', 'hdr.new', 'hdr.new.soon', 'hdr.addDir', 'hdr.addDir.off', 'hdr.addDir.soon',
  'hist.aria', 'hist.search', 'hist.empty', 'hist.noMatch', 'hist.loading', 'hist.error', 'hist.count', 'hist.count.one', 'hist.more',
  'bm.title', 'bm.close', 'bm.list.aria', 'bm.empty', 'bm.empty.hint',
]);

/** `template` with each `{name}` replaced by `vars.name`; a placeholder without a value stays as written. O(length). */
function fill(template, vars = {}) {
  return template.replace(/\{(\w+)\}/g, (whole, name) => (Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole));
}

/** The string of catalogue `key` with `vars` filled in; an unknown key is a programming error. */
function copy(key, vars) {
  if (!Object.prototype.hasOwnProperty.call(COPY, key)) throw new Error(`unknown copy key ${key}`);
  return fill(COPY[key], vars);
}

/** The strings the webview shows, by key. */
function webviewCopy() {
  return Object.fromEntries(WEBVIEW_KEYS.map((k) => [k, COPY[k]]));
}

module.exports = { COPY, WEBVIEW_KEYS, copy, fill, webviewCopy };
