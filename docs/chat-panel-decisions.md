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

## Open items

| Id | Item | Owner and when |
|---|---|---|
| O-1 | `pick` in `src/core/panel-protocol.js` keeps unknown keys inside a nested value: a payload field of kind `object` or `shape` is checked for the keys the schema names and passed on whole. Today no inbound message has such a field and the host sends only its own objects, so nothing reaches the host or the page that the sender did not already control. The first inbound message with a nested payload (E3 entry ids, E4 prompt parts, E5 card answers) must strip unknown nested keys, or its schema must list every key, before it ships. | E3, with the first nested inbound schema; the appsec delta review of that epic checks it |
| O-2 | The widening of the Content-Security-Policy accepts only `data:`, `blob:`, `'self'` and the page's own source. A directive E3 needs beyond `img-src` and `font-src` is a new entry in `EXTRA_DIRECTIVES`, reviewed by appsec. | E3 |

## Cards (epic E5)

### E5-1. One spool folder per session, listened to only while its tab is open (2026-12-22)

**Decision.** A session that the panel starts runs the approval hook through its own `--settings` file (`PanelCards.sessionSettings(key)`: hooks and two environment variables, no permission mode, nothing of the owner's settings). The file names a spool folder for that session, under the extension's storage. The panel keeps that folder's lease fresh only while the session's tab is open, and takes it away when the tab closes.

**Why.** A lease means "someone here will answer". With one folder shared by every session and window, a window with no tab for a session would have to cancel its requests, and would cancel the requests another window is about to show. A folder per session, leased by the window that has the tab, has no such conflict, and a closed tab or a closed window returns every waiting request to the terminal dialog within about a second (the hook is fail-open).

**Consequence.** A session that was not started through the panel has no folder: its tab says "Approvals for this session appear in the terminal". Spike SPK-P3 left a user-scope install (a consented edit of the owner's settings) as a later opt-in; E5 does not do it.

### E5-2. Every failure falls open (2026-12-22)

No lease, no folder, a folder that is a link or owned by someone else, a request over 256 KiB, an input too long to draw (200,000 characters), a malformed question, a decision file that is not exactly an allow or deny of the fixed shape, a lost lease, 45 seconds without an answer, and a closed tab all end with the hook exiting 0 and printing nothing, so the CLI shows its own dialog in the terminal. A card that cannot be drawn is a terminal-only card (FC-CRD-12): the wait is cancelled and the card says to answer in the terminal; its input is never cut.

### E5-3. No signature on a local decision (2026-12-22)

**Decision.** Option (a) of SPK-P3 Q-SIGN: the folder is mode 0700 and checked (real folder, owned by this user), ids and file names are validated, the hook prints only a file that starts with the fixed decision prefix and says allow or deny. No signature and no request hash.

**Why.** A process of the same user can already edit the hook or the settings file, so a signature protects nothing against it. The request hash of the spike was dropped because `sha256sum` is not on every machine the sh hook runs on.

### E5-4. The panel builds every decision; the page sends a choice (2026-12-22)

The page sends `card.answer` with a choice, a note, or two flat strings for a question (`picks`, `others`); the host checks them against the request it stored and builds the JSON. "Allow and edit freely for this session" exists only for edit tools and is `setMode acceptEdits` for the session; no "always allow" rule is built from `permission_suggestions` (the contract's four choices have none). Free text is cleaned of controls, bidi and tag characters and capped at 2,000 characters.

### E5-5. Where a card shows (2026-12-22)

The cards sit in their own region directly above the composer (with the Needs you bar below them), not inside the transcript. The transcript belongs to E3; an inline card needs a hook in its list. A pending card in that region is out of view only when the region itself scrolls (more cards than fit in 45 % of the panel).

## Open items (E5)

| Id | Item | Owner and when |
|---|---|---|
| O-E5-1 | The session starter (E7) must call `cards.sessionSettings(key)` and pass `args` to the CLI. `key` should be the session id (start with `--session-id <uuid>`), so a restored tab finds its folder; with a draft id as key the tab finds it only while the draft id is in its state. | E7 |
| O-E5-2 | Cards exist only when the CLI would prompt. In `acceptEdits`, `auto`, `bypassPermissions` or with allow rules there is no `PermissionRequest` (SPK-P3 R-MODE); the panel shows "No approvals needed in this mode" from the mode the hook reports. | E9 re-check |
| O-E5-3 | Left and right arrows to change where an approval is saved (FC-CRD-03) are not built: the CLI's permission suggestions are not used (E5-4). | product decision |
| O-E5-4 | What the hook does when the CLI ends it (terminal Esc: SIGTERM and an `Interrupt` event; terminal Enter: no signal, a post-tool event) is observed on CLI 2.1.348, not documented. | E9 contract test |
| O-E5-5 | The risk hints are word and path heuristics (a guide, FC-CRD-10); a command built from variables or a script is not read. | none |
