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

## D-4. E7: History, New session and following a session (2026-12-22)

**Decisions.**
- **History** is a popover in the page, not a quick pick. The host owns the list and the session ids: the page sends the words typed and a row number, the host answers with at most 100 rows (`label`, `time`, `folder`) and the real total. A row number means the list the page was last shown; the host forgets the list on `history.close`, on a choice and when the tab is hidden.
- **All folders** come from a second `ProjectsSource` (`listAll()`, the newest 5,000 transcripts) kept apart from the one the Projects and Search views use, because a source's caches hold only what its last listing saw. The words match the title, the folder name and the messages the search index already holds; a keystroke never reads a transcript.
- **New session** starts `claude --bg` with no prompt in the chosen folder (checked on 2.1.348, 2026-12-22: the session is listed at once as `blocked`, status `idle`, and waits for its first message). The id comes from the `claude attach <id>` line of the output, the row from `claude agents --json`; the draft tab becomes that session's tab. The folder pick offers this tab's folder first, then the folders open in the window, then the folder picker. Restricted Mode refuses it, as for every command that starts the CLI. The CLI's own folder trust still applies to a folder that is not open in the window (it exits with "Workspace not trusted" in a script).
- **Following.** A tab keeps the id of its background job (`jobId` in the state, optional, so `STATE_VERSION` stays 1). A `/clear` gives the job a new session id: the tab moves to it (same tab, new key, a new `init`, the event `session.followed`). A `/cd` lists the session under a new job in the new folder: the tab keeps its session, takes the job and folder and raises `session.moved`. `ChatPanels.transcriptOf(entry)` finds the transcript by session id in any project folder, never by a cached path. Where the new session already has a tab the tab stays; the next redraw tries again.
- **Copy** uses the noun session (copy resolution 0.3): `hdr.new`, `hist.search`, `hist.empty`, `plc.tab.new`.

**Gap.** The secondary side bar view and the side bar variant of the header (FC-HDR-13, P2-014) are not built. A `WebviewView` has no tab, no `onDidChangeViewState` and no serializer, so it needs its own entry kind, the view title bar commands and manifest and menu-baseline changes: more than a slice of this epic.

**Why.** One list source per kind of listing keeps the Projects scan cheap; ids and paths stay on the host because the page is the less trusted side; following the job instead of the session id is what the observed `/clear` and `/cd` behaviour allows.

**Decided by** the build agent of E7 within the brief (2026-12-22); the owner may undo.

## Open items

| Id | Item | Owner and when |
|---|---|---|
| O-1 | `pick` in `src/core/panel-protocol.js` keeps unknown keys inside a nested value: a payload field of kind `object` or `shape` is checked for the keys the schema names and passed on whole. Today no inbound message has such a field and the host sends only its own objects, so nothing reaches the host or the page that the sender did not already control. The first inbound message with a nested payload (E3 entry ids, E4 prompt parts, E5 card answers) must strip unknown nested keys, or its schema must list every key, before it ships. | E3, with the first nested inbound schema; the appsec delta review of that epic checks it |
| O-2 | The widening of the Content-Security-Policy accepts only `data:`, `blob:`, `'self'` and the page's own source. A directive E3 needs beyond `img-src` and `font-src` is a new entry in `EXTRA_DIRECTIVES`, reviewed by appsec. | E3 |
| O-3 | `showQuickPick` of New session names folders by `path.basename` and shows the full path as detail; a folder name with `$(` is escaped, other markup is plain text in a quick pick. The CLI, not Familiar, decides whether a folder outside the window is trusted. The appsec review of E7 checks the second sentence. | E7 review |
| O-4 | The side bar view of the panel (D-4, Gap). | Owner decision on scope |
