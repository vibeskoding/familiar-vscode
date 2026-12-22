# Familiar chat panel: decisions

Short records for the 2.0 chat panel (epic E2 onwards). Newest last.

## D-1. A hidden panel tab keeps no page (2026-12-22)

**Decision.** The panel tab is created with `retainContextWhenHidden: false`. When a tab is hidden, Visual Studio Code destroys its page; when it is shown again, the page is built from the host's state and from what the page saved with `setState`.

**Why.** `retainContextWhenHidden: true` keeps every hidden page alive, so memory grows with the number of open sessions and has no bound. VS Code documents it as a last resort (https://code.visualstudio.com/api/extension-guides/webview, read 2026-12-22). The saved state is also what the serializer needs to restore tabs after a window reload, so it has to exist anyway.

**Consequence for later epics.** Anything the user would lose by switching tabs must live in the state schema, not in the page:

| What | Epic | Where it lives |
|---|---|---|
| Scroll position of the transcript | E3 | state version 2, restored on `init` |
| Composer draft, attachments, cursor | E4 | state version 2, restored on `init` |
| Which Bookmarks entry is selected | E2 follow-up | state version 2 |
| The transcript itself | E3 | the host re-sends the last window on `init`; the SPK-P5 budget (10,000 turns to the last screen in 1 s) applies to every show |

A change of the state shape raises `STATE_VERSION` in `src/core/panel-protocol.js` and adds a step to `MIGRATIONS`, so tabs saved by the previous version are migrated on restore instead of closed. The acceptance of E3 and E4 includes "switch away and back loses nothing".

**Alternatives declined.** Keep every page alive (unbounded memory); keep it alive only for tabs with a live session (the number of live sessions is also unbounded, and two code paths).

**Decided by** the orchestrator in auto mode (2026-12-22); the owner may undo.

## D-2. Where the panel opens: the editor area only, for now (2026-12-22)

**Decision.** E2 delivers the panel as a tab in the editor area. The secondary side bar view, and the side bar variant of the header (FC-HDR-13), move to epic E7 (sessions).

**Why.** The placement adds nothing until the transcript exists, and it shares the page and the protocol, so it costs the same later.

## D-3. The count for a folder outside the open workspace folders (2026-12-22)

**Decision.** A session whose folder, or whose repository's work tree or git directories, is not inside a folder open in the window shows a muted dash with the reason, and no repository is read.

**Why.** Workspace trust covers the folders open in a window and nothing else; a repository can name commands in its own configuration, attributes and hooks (see [the guide](guide.md#the-changes-count-in-the-familiar-panel)). Reading other repositories needs a consent per folder, which is a product decision for the owner and a security review, not part of E2.

## D-4. How the edit diffs are rebuilt, and what they may read (2026-12-22)

**Decision.** A click on an Edit, MultiEdit or Write row sends `transcript.openDiff { id }` (the tool call id; the page never sends a path). The host reads the session's transcript itself (streamed, 8 MiB per record, 256 MiB per scan), groups the calls by file, leaves out calls whose result is an error, and rebuilds both sides: a `Write` gives the whole content; edits apply to the content known at that point; when the first call on a file is an edit and the session has no `Write` of it, the file on disk is the end state and the calls are undone from it, trusted only if applying them again gives the disk text back. Otherwise the tool's own `old_string` and `new_string` open, with the title "edit text only". Both sides are `familiar-diff:` documents held in memory (128 documents, 32 million characters), keyed by a random key; the provider reads no file and has no write side.

**Why.** The transcript holds the tool input, not the file; disk text is a trusted anchor only when it verifiably reproduces. A path in the transcript is untrusted, so a file is read only inside the session folder and its added folders (after `realpath`, so a link cannot leave them), only in a trusted window, at most 1 million characters, and only for that anchor.

**Limits.** 200 calls per file in a chain (later ones open as snippets), 5,000 calls and 2,000 files per session, 64 million characters of tool text kept; line endings are shown as LF. Rebuilding one diff is O(calls x length), at most 200 x 1 million characters.

**Open.** The diff tab titles ("this edit", "all edits in this session", "edit text only") are not in the contract's copy catalogue; the designer decides the wording. The list of edited files (`changes.files`) needs a trigger in the page; the folders added to a session (`addedDirs`) are not known to the host until E4/E7 record them.

## Open items

| Id | Item | Owner and when |
|---|---|---|
| O-1 | `pick` in `src/core/panel-protocol.js` keeps unknown keys inside a nested value: a payload field of kind `object` or `shape` is checked for the keys the schema names and passed on whole. Today no inbound message has such a field and the host sends only its own objects, so nothing reaches the host or the page that the sender did not already control. The first inbound message with a nested payload (E3 entry ids, E4 prompt parts, E5 card answers) must strip unknown nested keys, or its schema must list every key, before it ships. | E3, with the first nested inbound schema; the appsec delta review of that epic checks it |
| O-2 | The widening of the Content-Security-Policy accepts only `data:`, `blob:`, `'self'` and the page's own source. A directive E3 needs beyond `img-src` and `font-src` is a new entry in `EXTRA_DIRECTIVES`, reviewed by appsec. | E3 |
