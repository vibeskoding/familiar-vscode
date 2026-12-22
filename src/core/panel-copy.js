'use strict';
// The strings of the Familiar chat panel, keyed as in the contract's copy catalogue 0.2 (no `vscode` import). Only the keys that
// the shipped panel uses are here; a later epic adds its own. Every string reaches the user through `copy` or `webviewCopy`.

const composerCopy = require('./composer-copy');

const COPY = Object.freeze({
  ...composerCopy.COPY,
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
  'hdr.files': 'Files edited in this session',
  'hdr.new': 'New session',
  'hdr.new.soon': 'New session is coming soon',
  'hdr.addDir.soon': 'Adding a folder is coming soon',
  'hdr.addDir': 'Add a folder to this session',
  'hdr.addDir.off': 'No live session to add a folder to',
  'addDir.pick.title': 'Choose a folder to add to this session',
  'addDir.pick.button': 'Add folder',
  'bm.title': 'Bookmarks',
  'bm.close': 'Close bookmarks',
  'bm.list.aria': 'Bookmarks, oldest first',
  'bm.empty': 'No bookmarks yet',
  'bm.empty.hint': 'Use the bookmark icon under a reply to keep it here.',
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
  'diff.tab.edit': '{file} \u00b7 this edit',
  'diff.tab.file': '{file} \u00b7 all edits in this session',
  'diff.tab.snippet': '{file} \u00b7 edit text only',
  'diff.none': 'No edits to show',
  'diff.error': 'Could not build this diff: {reason}',
  'diff.files.title': 'Files edited in this session \u00b7 {n}',
  'diff.files.none': 'No files edited in this session yet',
  'plc.tab.new': 'New session',
  'plc.limit': 'Too many sessions are open here. Close one to open another',
  'err.load': 'This session could not load',
  'new.pick.title': 'Choose the folder for the new session',
  'new.pick.current': 'This session\'s folder',
  'new.pick.open': 'Open in this window',
  'new.pick.browse': 'Choose another folder…',
  'new.browse.button': 'Start session here',
  'new.err.folder': 'That folder is not available, so no session was started',
  'new.err.cli': 'The session could not start: {reason}',
  'new.err.unlisted': 'The session started but is not listed yet. Find it under Background',
  'err.action': 'The panel could not do that',
  'err.render': 'This item could not be drawn',
  // ---- E3 ----
  'st.empty.title': 'No messages yet',
  'st.empty.body': 'Ask about your code, or type / for commands',
  'st.loading': 'Loading this session…',
  'st.missing': 'The transcript of this session was not found',
  'st.error': 'The transcript could not be read',
  'trn.user.time.aria': 'Sent at {time}',
  'trn.copy': 'Copy',
  'trn.quote': 'Quote',
  'trn.copied': 'Copied',
  'trn.bookmark': 'Bookmark this reply',
  'trn.bookmark.off': 'Remove bookmark',
  'trn.scrollEnd': 'Jump to latest',
  'trn.send.sending': 'Sending…',
  'trn.send.queued': 'Queued',
  'trn.send.failed': 'Not sent',
  'trn.retry': 'Retry',
  'trn.expandMsg': 'Show the full message',
  'trn.collapseMsg': 'Show less',
  'trn.attach.n': 'Image {n}',
  'trn.pinned.aria': 'Your last message, pinned',
  'trn.list.aria': 'Session transcript',
  'trn.reply.aria': 'Reply',
  'trn.message.aria': 'Your message',
  'trn.newContent': 'New messages below',
  'trn.compact': 'Conversation compacted · {before} → {after} tokens',
  'trn.compact.auto': 'Conversation compacted · {before} → {after} tokens · auto',
  'trn.compact.plain': 'Conversation compacted',
  'trn.compact.show': 'Show the summary',
  'trn.compact.hide': 'Hide the summary',
  'trn.unsupported': 'Unsupported item: {kind}',
  'trn.notice.task': 'Background task',
  'trn.notice.command': 'Ran {name}',
  'trn.notice.output.empty': 'Command finished with no output',
  'trn.notice.status.completed': 'Completed',
  'trn.notice.status.failed': 'Failed',
  'trn.notice.status.stopped': 'Stopped',
  'trn.notice.show': 'Show details',
  'trn.notice.hide': 'Hide details',
  'trn.large': 'Large item ({size})',
  'trn.large.open': 'Open',
  'fmt.size.kib': '{n} KiB',
  'fmt.size.mib': '{n} MiB',
  'fmt.k': '{n}k',
  'fmt.m': '{n}M',
  'fmt.tool.one': '1 tool',
  'fmt.time.s': '{s}s',
  'fmt.time.ms': '{m}m {s}s',
  'fmt.time.hm': '{h}h {m}m',
  'tbl.copy': 'Copy as Markdown',
  'tbl.showAll': 'Show all {n} rows',
  'tbl.showLess': 'Show fewer rows',
  'code.copy': 'Copy code',
  'code.mermaid.source': 'Source',
  'code.mermaid.preview': 'Preview',
  'code.mermaid.drawing': 'Drawing diagram…',
  'code.mermaid.error': 'Diagram error: {message}',
  'code.mermaid.large': 'Large diagram ({n} nodes). The preview may be slow.',
  'code.mermaid.show': 'Show preview',
  'code.mermaid.many': 'Preview not drawn automatically.',
  'code.mermaid.dense': 'Dense diagram ({n} connections). The preview may be slow.',
  'code.mermaid.aria': 'Diagram',
  'tool.sum.read': 'Read {n} file(s)',
  'tool.sum.edit': 'Edited {n} file(s)',
  'tool.sum.write': 'Created {n} file(s)',
  'tool.sum.run': 'Ran {n} command(s)',
  'tool.sum.search': 'Searched {n} time(s)',
  'tool.sum.fetch': 'Fetched {n} page(s)',
  'tool.sum.agent': 'Ran {n} agent(s)',
  'tool.sum.other': 'Used {n} tool(s)',
  'tool.running.run': 'Running a command',
  'tool.running.count': '{n} tool calls',
  'tool.running.one': '{n} still running',
  'tool.result.lines': '{n} lines',
  'tool.result.line1': '1 line',
  'tool.moreLines': '{n} more lines',
  'tool.openEditor': 'Show in editor',
  'tool.collapse': 'Collapse',
  'tool.agent.tally': '{tokens} tokens · {tools} tools · {time}',
  'tool.blocked': '{n} blocked',
  'tool.stopped': '{n} stopped',
  'tool.kind.read': 'Read',
  'tool.kind.edit': 'Edit',
  'tool.kind.write': 'Write',
  'tool.kind.run': 'Command',
  'tool.kind.search': 'Search',
  'tool.kind.fetch': 'Fetch',
  'tool.kind.agent': 'Agent',
  'tool.kind.message': 'Message',
  'tool.kind.other': 'Tool',
  'tool.row.blocked': 'Blocked',
  'tool.row.queued': 'Queued',
  'tool.msg.to': 'To {recipient}',
  'tool.hook': 'Hook output',
  'tool.thought': 'Thought for {time}',
  'tool.thinking': 'Thinking',
  'tool.range': '(lines {from}-{to})',
  'tool.full': 'Show the full output',
  'tool.showMore': 'Show {n} more',
  'tool.fullCommand': 'Show the full command',
  'tool.fullText': 'Show the full text',
  // Ours (no reference wording): text a file or a page put in a tool result, kept and shown collapsed.
  'tool.note': 'System note',
  'tool.note.show': 'Show the system note',
  'tool.note.hide': 'Hide the system note',
  'trn.showFull': 'Show the full message',
  'shell.label': 'You ran a command',
  'shell.stdout': 'Output',
  'shell.stderr': 'Errors',
  'shell.running': 'Running…',
  'work.verb.line': '{verb}… {elapsed}',
  'work.stopHint': 'to stop',
  'work.compacting': 'Compacting conversation',
  'work.phase.think': 'thinking',
  'work.phase.run': 'running a command',
  'work.phase.wait': 'waiting for you',
  'bm.saved': 'Saved to Bookmarks',
  'bm.removed': 'Bookmark removed',
  'bm.undo': 'Undo',
  'link.refused': 'That link was not opened',
});

/** The cat-themed working verbs of the working line (the catalogue's own words, never the reference's). */
const WORKING_VERBS = Object.freeze([
  'Prowling', 'Pawing through', 'Sniffing around', 'Kneading', 'Pouncing', 'Purring', 'Stalking the bug', 'Batting at it', 'Chasing the cursor',
  'Whisker-twitching', 'Tail-flicking', 'Stretching', 'Circling', 'Tiptoeing', 'Perching', 'Eyeing it', 'Nudging', 'Pacing', 'Untangling yarn', 'Sharpening claws',
]);

/** The keys the webview needs (it never reads the whole table). */
const WEBVIEW_KEYS = Object.freeze([
  ...Object.keys(composerCopy.COPY),
  'hdr.bookmark', 'hdr.bookmark.on', 'hdr.history', 'hdr.files', 'hdr.new', 'hdr.new.soon', 'hdr.addDir', 'hdr.addDir.off', 'hdr.addDir.soon',
  'hist.aria', 'hist.search', 'hist.empty', 'hist.noMatch', 'hist.loading', 'hist.error', 'hist.count', 'hist.count.one', 'hist.more',
  'bm.title', 'bm.close', 'bm.list.aria', 'bm.empty', 'bm.empty.hint',
  // ---- E3 ----
  'trn.list.aria', 'trn.scrollEnd',
]);

/** The keys the transcript page needs, all of the `trn.`, `tool.`, `work.`, `tbl.`, `code.`, `fmt.`, `st.` and `bm.` families that exist. */
const TRANSCRIPT_PREFIXES = Object.freeze(['trn.', 'tool.', 'work.', 'tbl.', 'code.', 'fmt.', 'st.', 'bm.', 'link.', 'shell.', 'err.render']);
const TRANSCRIPT_EXCLUDED = new Set(['bm.title', 'bm.close', 'bm.list.aria', 'bm.empty', 'bm.empty.hint']);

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

/** The strings of the transcript page and the working verbs, sent in the `transcript.init` message. */
function transcriptCopy() {
  const strings = Object.fromEntries(Object.entries(COPY).filter(([key]) => TRANSCRIPT_PREFIXES.some((p) => key.startsWith(p)) && !TRANSCRIPT_EXCLUDED.has(key)));
  return { strings, verbs: [...WORKING_VERBS] };
}

module.exports = { COPY, WEBVIEW_KEYS, WORKING_VERBS, copy, fill, webviewCopy, transcriptCopy };
