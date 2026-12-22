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

## D-4. The input channel attaches per send burst and keeps no terminal across idle time (2026-12-22)

**Decision.** The panel types into a session through a hidden terminal (`hideFromUser: true`) that runs `claude attach <job id>`. The terminal is created on the first send, waits 1 s, and is disposed 8 s after the session was last used and is not working; a terminal the user asked to see (Open in terminal) is kept until the user closes it. Writes are only the frames of `src/core/input-frames.js`: one bracketed paste plus CR, Esc, Ctrl+U, Enter and Shift+Tab. There is no frame for `/exit`, `/quit`, Left, Ctrl+Z, Ctrl+D or Ctrl+C, and a write that is not a frame throws.

**Why.** Recommendation R1 of the input spike (spikes/io/REPORT.md, 2026-12-22): a terminal that someone detached turns into agent view, and the next paste would start a new background session. A short-lived terminal removes that, and findings S1 (input lost within 150 ms of creation) and S2 (a restored draft glued to the next paste) are handled once, at the start of a burst.

**Consequence.** The first message after an idle period costs about 1 s. A message is confirmed in the transcript within 1.5 s or sent once more after Ctrl+U; a message typed while the agent works is written once and never repeated, because the CLI queues it and a second write would queue it twice. Commands are sent as typed (D-11); the session's own list (read without a model turn, only in a trusted window) feeds the slash menu and refuses nothing.

**Decided by** the brief of E4 (2026-12-22).

## D-5. The composer's rules live in one file that the page and the host both load (2026-12-22)

**Decision.** `media/panel/composer-logic.js` holds the pure rules (sanitising, the 102,400-byte limit, button states, the border rule, the footer overflow order, the menu filter, figure formatting). The page loads it as a plain script; `src/core/composer-logic.js` re-exports it for the host and the tests.

**Why.** The page is not bundled and `src/` is not shipped, so a rule needed on both sides would otherwise exist twice and drift. The host still re-checks the limit and sanitises again: the page's check is a courtesy.

## D-6. The host owns every path; the page names an attachment by an id (2026-12-22)

**Decision.** A file picked with + stays in the host (`AttachmentSet`); the page gets `{ id, kind, name }` and sends the ids. A pasted image is checked by its first bytes against its declared type and written with mode 0600 under the extension's storage, and deleted with its chip or its panel. A saved draft keeps the chips (id, kind, name) but not the paths, so after a window reload the text and the cursor return and the chips do not.

**Why.** The protocol's rule that the webview never sends a path (E2) keeps a compromised page from making the host mention or read a file it did not pick.

## D-7. `state.composer` is an optional field of the saved state; no version bump (2026-12-22)

**Decision.** The composer draft (`text`, `caret`, `attachments` as `{ id, kind, name }`, and up to five `unsent` messages as `{ clientId, text }`) lives under one optional key `composer` of the panel state. It is not part of a state version step: a state without it is valid, a state with a malformed one is restored without it (`parseDraft` returns undefined and the tab still opens), and unknown keys are dropped at every depth. Version 2 (E3's scroll) stays the current version.

**Why.** A required field would close every tab saved before E4 on restore; an optional, cleaned one costs nothing and an older build that reads a newer state ignores the key. The draft may hold text the user typed, so it is bounded (204,800 characters, 10 chips, 5 unsent) and never holds a path.

## D-8. Nothing is written into a session that waits for the user (2026-12-22, orchestrator, from the appsec and tech-lead reviews)

**Decision.** While the agents listing says `status: waiting`, a `waitingFor` value, or state `blocked`, the channel writes no paste, no CR, no Enter, no Ctrl+U and no Shift+Tab; a send is refused with reason `waiting`, the box keeps its text, and the composer says "The session is waiting for an answer" and offers the terminal step. The row is read again after the settle and before the second write of a retry. Esc (Stop) stays allowed. The `/add-dir` trust answer is Enter only when the session was not waiting before the paste and the row then says exactly `dialog open`.

**Why.** Enter in a permission, plan, question or sandbox prompt picks the highlighted option; a message typed while one is open could approve it. Checked on the real CLI (2.1.348, own haiku session with a forced permission prompt, row `blocked` / `waiting` / `permission prompt`): send, Shift+Tab and add-dir wrote 0 bytes.

## D-9. The command-list probe and the mode step are host decisions (2026-12-22)

**Decision.** (1) `claude -p /context` runs only in a trusted window and for a folder that passes the same rule as the diff count (E2, `panel-trust`); otherwise nothing is spawned and only the static text and dialog commands pass. On a timeout the whole process group is ended (`host.run(..., { group: true })`: SIGTERM, then SIGKILL after 2 s; POSIX). A stale list is returned at once and refreshed in the background, so a send never waits for the process. With a list, a name passes when the list or its terminal-only set has it, or the panel itself emits it (`PANEL_COMMANDS`). (2) Every mode step is confirmed by the HOST with a Familiar question (`notify.confirm`, a notification: the project shows no modal dialog at all, owner rule of E1) that names the step and its effect; the page has no confirmation flag, and a `composer.mode` message is only a request. The press is remembered in the editor's global state (`familiar.panel.modePress`, shared by every window, forgotten after 24 h), so a reload, a reopened tab or a second window cannot press again; the mode stays unknown until a prompt written after the press shows it.

**Why.** Appsec F2 and F3, tech-lead F4, F8 and F9.

## D-10. Shell mode (`!`) (2026-12-22, owner request, orchestrator)

**Decision.** A text that starts with `!` (after trimming) is the Shell state of the box: a terminal glyph, the label "Shell", the editor's monospace font smaller than body text, and a note: "Runs as a shell command, without the agent", or "Runs when the turn ends" while the agent works. Backspace on a lone `!` and Esc (when no turn runs) leave it. Send writes the one paste frame and CR, as for any message; the never-send list and the command check apply to slash commands only. A multi-line paste that starts with `!` shows a one-line warning. Nothing but the user's typing, pasting or choosing the menu row can make a text start with `!`: Quote, mentions and slash commands cannot. "Runs outside the sandbox" is **not shown**: the CLI exposes no sandbox state outside its screen (`agents --json` has none), so there is nothing readable to base it on.

**Observed on the real CLI (2.1.348, own haiku sessions, 2026-12-22).** Input `! echo famspike` gives two consecutive `type: "user"` records, then the model's reply (the CLI answers the output unless `respondToBashCommands` is false):
1. keys `promptId, type, message, rowSource, sessionKind`; `message.content` is the string `<bash-input> echo famspike</bash-input>`;
2. keys `promptId, type, message, rowSource, turnOrigin, turnPromptId, turnPosition, sessionKind`; `message.content` is the string `<bash-stdout>famspike</bash-stdout><bash-stderr></bash-stderr>` (stdout and stderr in one string, both tags always present).
No exit status is carried, and no `isMeta`. The CLI strips exactly the `!` and keeps the rest verbatim: `!echo nospace` gives `<bash-input>echo nospace</bash-input>` and `!  echo two` gives `<bash-input>  echo two</bash-input>`, so a space after the tag is the user's own. The shape while the agent works (queued) was not observed. The probe takes `<bash-input>` as the proof that a command arrived.

## D-11. No artificial limits: the context window is the limit (2026-12-22, owner rule)

**Decision (owner, verbatim: "jangan dibatasi, batas maksimal adalah context window").** The composer adds no limit of its own. The CLI and the context window decide what is too much. What changed:

| Removed | Now |
|---|---|
| The 10-image and 10-attachment limit, the 5 MiB image limit, the 10 MiB file limit | Any number and any size are attached or pasted. |
| The 102,400-byte message cap (M-28), its counter strip and its refusal | A message of any size is sent whole. A long one is written in pieces of 32,768 characters inside the one bracketed paste (checked on the real CLI: 162,054 characters, 5 pieces, arrived intact in one user record). |
| Refusing a path with a space, an @ or a quote | Accepted. The CLI reads `@"path with spaces"` as one mention (checked on the real CLI 2.1.348: it attached the file; `@my docs/a b.txt` unquoted did not). A path with a double quote itself has no quoting and goes as the plain absolute path. |
| The never-send list, the refusal of names outside the session's list, the refusal of a command with a leading blank | Every command name is sent as typed, trimmed of leading blanks, and the CLI answers. `/exit` and `/quit` (with or without leading blanks) are the one mapping: the panel closes its tab and the session keeps running; nothing is typed. |
| The cap of 50 tracked messages, the 30-minute forget of a queued message, the cap of 50 pending messages, the cap of 5 unsent messages | No cap; a queued message stays Queued until the transcript shows it. |

| Kept | Technical reason |
|---|---|
| Raw keys outside the frames (Ctrl+C, Ctrl+D, Ctrl+Z, Left) are never written, and the sanitiser removes control characters and the Unicode tag block | A control byte inside a paste could end the paste or act as a key; tag characters are invisible text. Not a limit on what the user may say. |
| Nothing is written into a session that waits for the user (D-8) | Enter would answer the prompt. |
| Ctrl+U only for an idle session and a prompt older than 2 s | It clears a restored draft that would be glued to the paste; a prompt of an ordinary running turn has no draft, so the rule never blocks a send. |
| The 15 s Sending timeout, the 1.5 s confirm window and one resend | From the spike's rules and the contract (FC-TRN-21): how long to wait for the transcript, not how much may be sent. |
| The image type check by first bytes; files the host wrote are deleted after Sent, with the panel, and swept at start | The file is written under an image extension; housekeeping, not a limit. |
| Schema ceilings (a message up to 64 Mi characters, an image up to 256 Mi characters of base64, 100,000 items in a list) | A schema needs a ceiling so a runaway page cannot exhaust the editor's memory with one message; far above anything a person sends. |
| Limits of the UI itself: the box grows to 40% of the panel height, 50 mention suggestions, 2,000 command names in the menu, 20 cached folders, 20,000 indexed files | Layout and cache bounds, not limits on what is sent. |
| The 24 h forgetting of an unanswered mode press, the 60 s wait for a notification question | Staleness rules (the session probably ended; no answer is no decision). |

## Open items

| Id | Item | Owner and when |
|---|---|---|
| O-1 | **Closed in E3 (2026-12-22).** `pick` now rebuilds every `shape` and `array` from the keys its schema names (`sanitize`), at every depth, and a test fails if any inbound schema uses the opaque `object`. Original text: `pick` in `src/core/panel-protocol.js` kept unknown keys inside a nested value: a payload field of kind `object` or `shape` is checked for the keys the schema names and passed on whole. Today no inbound message has such a field and the host sends only its own objects, so nothing reaches the host or the page that the sender did not already control. The first inbound message with a nested payload (E3 entry ids, E4 prompt parts, E5 card answers) must strip unknown nested keys, or its schema must list every key, before it ships. | E3, with the first nested inbound schema; the appsec delta review of that epic checks it |
| O-2 | The widening of the Content-Security-Policy accepts only `data:`, `blob:`, `'self'` and the page's own source. A directive E3 needs beyond `img-src` and `font-src` is a new entry in `EXTRA_DIRECTIVES`, reviewed by appsec. | E3 |
| O-4 | Real-CLI check of the input channel, 2026-12-22 (CLI 2.1.348, my own haiku sessions `famspike-e4-*`, a tmux pane as the terminal; all stopped and removed). **Confirmed:** one bracketed paste is a message (about 300 ms to the transcript); `/context` leaves `system/local_command` records and no user record; a message typed while the agent works leaves `queue-operation` `enqueue`, then `dequeue`; Esc stops (about 450 ms); `/model sonnet` and `/effort low` run with an argument and no dialog; `/add-dir` ran with no dialog for a sibling folder (the spike saw the trust dialog for another folder, so the Enter path is covered by tests and the spike only). **Not observable from outside the terminal screen: the permission mode.** The transcript shows a mode only with the next prompt (`permissionMode` on user records), `claude agents --json` and `claude logs` show none, and only the screen says it ("bypass permissions on", "auto mode on", "manual mode on", "accept edits on", plan). Observed order of Shift+Tab, from a session started in Bypass: bypass, auto, default, accept edits, plan, bypass; a session without Bypass skips it, and from outside there is no way to tell whether it is enabled. Therefore the picker takes one step to the next mode and no more, only from a mode the transcript showed; afterwards the mode is unknown (the footer says so) and every further click is refused until a prompt shows it, so clicks never stack and nothing is pressed from a stale reading; a step that lands on Bypass, or leaves Plan (whose next mode may be Bypass), asks for a confirmation that names the effect. The mobile spike SPK-28 owns a verified mechanism. | E9 real-CLI leg; SPK-28 |
| O-5 | Settings that shape the composer (send key, Esc to stop, suggestions, context threshold, attach selection and open file) are not built; the contract's defaults hold. Esc and Shift+Tab are always on in the box. | E8 |
| O-6 | Shift+Tab in the box cycles the mode (contract P2-082), so it cannot move focus backwards from the box; Esc then Tab leaves it. The accessibility review of E9 decides whether another key is needed. | E9 |
| O-7 | Shell mode copy, icon and parity rows for the contract (add to `copy-catalogue.md`, `icon-map.md` and `parity-rows.md` once PR #15 merges). Proposed keys: `cmp.shell` "Shell", `cmp.shell.idle` "Runs as a shell command, without the agent", `cmp.shell.queued` "Runs when the turn ends", `cmp.shell.paste` "This text starts with ! and will run as a shell command", `menu.shell` "Shell command", `menu.shell.hint` "Runs without the agent". Icon: `terminal` for the glyph and the menu row. Proposed parity rows (class ours): P2-332 Shell state of the box; P2-333 Shell command menu row; P2-334 shell warning on a multi-line paste. | contract owner, after PR #15 |
| O-8 | Items of the E4 review rounds not done: tech-lead F19 items 1 to 5 (accessibility of the custom controls, E9), F20 (debounce of the draft save), F21 (split of the two large files, E8), F6 part 3 (`/cd` re-resolution of the transcript inside the 5 s listing window), F18. | E8 and E9 |
