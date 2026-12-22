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

## D-4. Open goes to the Familiar panel, in this window, for any folder (2026-12-22)

**Decision.** Open, a click on a session row (Projects, Background, Search), every button of a "needs input" notification and `familiar.open` open the session in a Familiar panel tab of the current window, whatever its folder: this project, a folder below it (a nested project) or a folder outside every open folder. No other window opens, no "Move to This Project" question and no Attach question is asked. **Move to Folder…** and **Move to This Project** stay separate commands that only move.

**Why.** Owner, 2026-12-22: "familiar tidak akan pakai lagi claude panel. jadi open itu harus ke panel saya, attach on terminal, dan open with claude ext di nonaktifkan dari config, defaultnya nonaktif", and: "nested session pada project yg sama harus bisa di buka di vscode saat ini, begitu juga project diluar project".

**Consequences.**

| Area | Rule |
|---|---|
| Tab title | The label of the session. For a folder that is not inside a folder open here (a parent of one, or an unrelated one: `model.relationOf` is not `inside`), the title ends in ` · <folder name>` (`panel-history.js` `tabTitle`), so the tab says which project it belongs to |
| Diff pill | Unchanged (D-3): a folder outside the open folders shows the muted dash with its reason and no repository is read |
| Commands the composer may offer | Unchanged: the static list (decision #24) |
| Input channel | Works for any folder: `claude attach` runs the session in its own cwd |
| Refused on open | A session the Claude Code panel holds (see D-5), a session that runs where Familiar cannot identify it (a terminal, a window without Familiar), and an empty chat |
| `familiar.otherFolderOpen` | Kept (a public setting), now used only by Retry in Chat Panel, so only while `familiar.officialPanel.enabled` is on |

## D-5. Two switches, and the Claude Code panel as a held session (2026-12-22)

**Decision.**

| Setting | Default | Gates |
|---|---|---|
| `familiar.attachInTerminal.enabled` | `false` | Attach to Terminal: the command, its menu entries, the Attach button of the other-folder question, and every internal fallback that would open a terminal (the question, the refused-panel fallback, the busy-session notice) |
| `familiar.officialPanel.enabled` | `false` | Retry in Chat Panel, Send to Background, the stop-and-continue flow and its pre-filled continue prompt, the actions on a Claude Code chat tab opening or closing (`keepOnClose`, `continueOnClose`, `autoHandoff`), the recovery after a reload, and the other-folder question (`otherFolderOpen`) |

While a switch is off its commands are hidden from the Command Palette and from every menu (`when` on `config.familiar.<switch>.enabled`), and the code refuses what still runs it (a keybinding, a task, a `command:` link) with one note naming the setting, before anything is asked. Each use reads the setting again, and only the boolean `true` counts as on. The command ids do not change.

A session the Claude Code panel holds (a row with `inPanel` or `inOtherWindow`) keeps its row, state and actions that can still be shown. Open does not attach it (a second process would fork the conversation): with `familiar.officialPanel.enabled` off it says "Open in the Claude Code panel, or close it there first"; with it on, Open focuses that chat as before.

**New Session.** While `familiar.officialPanel.enabled` is off, `familiar.newSession`, `familiar.newSessionIn` and the `new` request from another window open a new chat tab in the Familiar panel (`ChatPanels.openNew(folder)`, which E7's starter fills), never the official panel URL, a terminal or another window. With it on they keep today's behaviour.

**Alternatives declined.** One setting for both features (the owner named two); deleting the code (the owner wants it kept, switched off).

## D-6. Labels for the two panels (2026-12-22)

**Proposal (for familiar-mobile to align wording).**

| What | Label | Where it shows |
|---|---|---|
| State of a session held by the official panel | **In Claude Code panel** (was "In chat panel"; state key `panel`, blue bullet) | State label, tooltip, screen reader label, state sort and counts (`in Claude Code panel`) |
| Session with a tab in a Familiar panel of this window | **Familiar panel: open in this window** (tooltip row), **open in Familiar panel** (screen reader label) | Tooltip and accessible label of the row; no new state, no new bullet colour |

**Why no new state.** A state says what the session is doing (needs input, working, completed, stopped). A session in a Familiar tab still does one of those, and the user must keep seeing it, so replacing the bullet with a "panel" colour would hide the urgent states. "Open in a tab" is a view fact, not a process fact. It is derived from the registry of `ChatPanels` (`has(sessionId)`, `openIds()`), so it is exact for this window and absent for a tab of another window (each window has its own registry). The views rebuild when a tab opens or closes (`onChange`, and `openIds()` in the views' state key).

## Open items

| Id | Item | Owner and when |
|---|---|---|
| O-1 | `pick` in `src/core/panel-protocol.js` keeps unknown keys inside a nested value: a payload field of kind `object` or `shape` is checked for the keys the schema names and passed on whole. Today no inbound message has such a field and the host sends only its own objects, so nothing reaches the host or the page that the sender did not already control. The first inbound message with a nested payload (E3 entry ids, E4 prompt parts, E5 card answers) must strip unknown nested keys, or its schema must list every key, before it ships. | E3, with the first nested inbound schema; the appsec delta review of that epic checks it |
| O-2 | The widening of the Content-Security-Policy accepts only `data:`, `blob:`, `'self'` and the page's own source. A directive E3 needs beyond `img-src` and `font-src` is a new entry in `EXTRA_DIRECTIVES`, reviewed by appsec. | E3 |
