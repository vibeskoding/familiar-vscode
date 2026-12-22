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

**Decision.** A click on an Edit, MultiEdit or Write row sends `transcript.openDiff { id }` (the tool call id; the page never sends a path). The host streams the session's transcript, keeping per call only its id, tool, file and byte position (no text), groups the calls by file, and leaves out calls whose result is an error. When a diff is asked for, it reads the text of that one file's calls again from the transcript and rebuilds both sides: a `Write` gives the whole content; edits apply to the content known at that point; when the first call on a file is an edit and the session has no `Write` of it, the file on disk is the end state and the calls are undone from it, trusted only if applying them again gives the disk text back. Otherwise the tool's own `old_string` and `new_string` open, with the title "edit text only". Both sides are `familiar-diff:` documents held in memory until their editor closes; the provider reads no file and has no write side.

**No limit a user can meet (owner rule, 2026-12-22: the context window is the maximum).** Any number of calls, files, calls per file, transcript size, or file size up to the safeguards below. Memory is kept down by computing per file and per click, not by capping.

**Safeguards kept, each only against a crafted or corrupt file (untrusted data), each with its reason.**

| Safeguard | Value | Reason |
|---|---|---|
| One transcript line held whole to parse it | 64 MiB | A line is read into memory to be parsed; without a bound, one huge line exhausts memory. A line over it is skipped and the rest is read on. |
| One string in a rebuild, a disk file read whole | 128 Mi characters | An edit's result length is computed first (`length + matches x (new - old)`) and refused above it, before any allocation: a short `old_string` with many matches and a long `new_string` would otherwise build a string of billions of characters (V8 throws above about 512 Mi). Refusal opens the snippet, not an error. The disk anchor is read whole, so the same bound. |
| Id of a call | 80 characters | The page protocol's field limit; real ids are about 30. |

A file is read only inside the session folder and its added folders (after `realpath`, so a link cannot leave them) and only in a trusted window. Rebuilding one diff is O(calls of that file x text length); scanning is O(transcript bytes) in constant memory.

**Open.** The diff tab titles ("this edit", "all edits in this session", "edit text only") await the wording of the copy owner. The list of edited files (`changes.files`) needs a page button next to the diff pill; the folders added to a session (`addedDirs`) are wired at integration.

## Open items

| Id | Item | Owner and when |
|---|---|---|
| O-1 | `pick` in `src/core/panel-protocol.js` keeps unknown keys inside a nested value: a payload field of kind `object` or `shape` is checked for the keys the schema names and passed on whole. Today no inbound message has such a field and the host sends only its own objects, so nothing reaches the host or the page that the sender did not already control. The first inbound message with a nested payload (E3 entry ids, E4 prompt parts, E5 card answers) must strip unknown nested keys, or its schema must list every key, before it ships. | E3, with the first nested inbound schema; the appsec delta review of that epic checks it |
| O-2 | The widening of the Content-Security-Policy accepts only `data:`, `blob:`, `'self'` and the page's own source. A directive E3 needs beyond `img-src` and `font-src` is a new entry in `EXTRA_DIRECTIVES`, reviewed by appsec. | E3 |
