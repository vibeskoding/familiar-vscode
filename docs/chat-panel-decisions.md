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

## D-3. The count for a folder outside the open workspace folders (2026-12-22, superseded by D-18)

**Decision.** A session whose folder, or whose repository's work tree or git directories, is not inside a folder open in the window shows a muted dash with the reason, and no repository is read.

**Why.** Workspace trust covers the folders open in a window and nothing else; a repository can name commands in its own configuration, attributes and hooks (see [the guide](guide.md#the-changes-count-in-the-familiar-panel)). Reading other repositories needs a consent per folder, which is a product decision for the owner and a security review, not part of E2.

## D-4. The transcript (epic E3, 2026-12-22)

**Decision.** The host indexes the session's jsonl and serves windows; the page draws a virtualised list.

| Part | Decision | Why |
|---|---|---|
| Reader | Offset committed at the last line feed; each line classified from its first 2 KiB without `JSON.parse`; a line over 1 MiB keeps its head only in the index and is drawn as a "Large item" in pages of 64 KiB read from the file on request, never refused (a tool result over the cap stays in its group and is paged the same way). The active chain follows `parentUuid`; a user prompt or compaction whose parent is an older record is a rewind (a new branch), an assistant or tool record never is (parallel tool calls share a parent). | The spike measured about 265 MB/s; a rewrite or shrink is detected by size and the first 256 bytes and starts a new epoch. |
| Entries | A prompt, a reply text, a run of thinking, tool calls and results (one group), a compaction with its summary, an error, and an "unsupported item" only for a user or assistant record whose content cannot be read. The index draws an allow-list of record types (`user`, `assistant`, and the `system` compaction boundary; owner, 2026-12-22: no "Unsupported" rows for bookkeeping): every other type (titles, snapshots, queue operations, api requests, cost state, hooks, modes, links, and types a later CLI adds) is skipped, with or without a `message` field, and sidechains are never drawn. Injected text is never raw: a task notification, a slash command and a local command's output are one compact system line; a system reminder, a local command caveat and editor context blocks are cut out of prompts. In a tool result no hidden-tag block is ever deleted (a file or a page the agent read can end with one, the CLI's own included): each one stays reachable as a collapsed "System note" under its row. A malformed line is skipped. | Matches FC-TRN-04 and FC-TRN-24. One content block per assistant record is assumed (what the CLI writes); a record with mixed blocks is drawn by its first block. |
| Repeated closing lines | A session that waits for background work ends the wake of each task notification with nearly the same line. Such a run shows its latest line, with "{n} earlier like this" above it to open the others in their places; every notification stays. A line takes part only when it is the one text of its wake, one plain paragraph of at most 200 characters with no question, and nothing but thinking and reading calls stand beside it; two lines are the same when their words are equal apart from case, punctuation and a few words that carry no news (`closing-lines.js`). The lines keep their place in the list, so scroll positions, bookmarks and search hits hold; a hit opens the run and a bookmarked line is never hidden. |
| Messages | `transcript.*`, versioned and schema-checked; every reply carries the epoch and an append a sequence number, a gap makes the page say `ready` again. The page never sends a path or a session id. | The render spike section 4.2. |
| Links | Only http, https and mailto, with no credentials, no control or bidi characters, at most 2,048 characters; checked in the page and again in the host. | Transcript text is untrusted. |
| Diagrams | `mermaid` (`@mermaid-js/tiny` until 2026-12-23) copied to `dist/webview/mermaid.js`, loaded by a nonce'd script on the first diagram; the result is shown as a `data:` image. Mermaid creates temporary style elements and attributes that the page's policy refuses (the browser logs `style-src` reports from `mermaid.js`); the image is complete and correct, and the policy is not widened. | A widening to `'unsafe-inline'` is refused (O-2). Options if the console noise matters: draw in a sandboxed frame (needs `frame-src`, a new `EXTRA_DIRECTIVES` entry) or filter. |
| Code colour | highlight.js core plus 24 language files loaded when first needed, coloured from the theme's symbol colours (`--vscode-symbolIcon-*`): the page has no editor token colours (spike risk R7). Colours differ a little from the editor. | The product designer may choose another mapping. |
| Code size | Fixed at 12.25 px, 0.875 of the 14 px body, on the fixed mono stack (inline code in running text 13 px, 0.93, from two captures with an inline advance of 14 device px); the line pitch is fixed at 16 (2026-12-22, spec-font LC-TYPE-04: reference mono advance 7.36 to 7.4 px a character), except inside a fenced code block of a message, where it is 19 (2026-12-23, `tx-fence-line`). Supersedes the OD-7 x-height calibration, which existed only because the editor's own font varied. Proven by `test/page/glyph-box.test.js` (ratio 0.83 to 0.92 at pixel ratios 1 and 2). | The family no longer varies, so a number holds the ratio; a width over many characters is more exact than the x-height. |
| Bookmarks | Three fields per reply in `globalState` (key `familiar.bookmarks`), no limit on their number (owner rule, 2026-12-22); the host accepts only ids on the active chain. The Bookmarks pane list and the picker are epic E7. | FC-BMK-13. |

**Fix round (2026-12-22, after the appsec and tech-lead reviews).**

| Change | Why |
|---|---|
| A reply the Markdown parser cannot handle (nesting beyond 32 levels, any exception) draws as escaped text; an item that cannot be drawn becomes an error row | One reply of about 6 KB made the parser overflow the stack and blanked the whole list (appsec F-1) |
| Records the index skips (system, attachment, progress, `isMeta`) never end a tool group; a group parses its first 200 records and counts the rest from the index; the page draws 100 rows | TL F-1, F-2 and F-10; a long agent turn is one group |
| Shell mode (`!`): two user records, `<bash-input>` then `<bash-stdout><bash-stderr>`, are one user-initiated row. `shellRecord(content)` is a pure function of the content (for the shared corpus). The command is exact (the CLI strips only the `!`); the display trims one space. Stdout and stderr are two folded parts, an empty one is dropped, no exit status exists | Real CLI 2.1.348 shape from panel-e4 |
| Text that comes from a transcript and is shown (file names, paths, commands, output, hook text, diff lines) shows escapes and bidi characters as `<U+XXXX>` tokens | Spoofing (appsec F-6) and terminal escapes in shell output |
| Mermaid: the page's settings cannot be overridden by a diagram's own directive (`secure` list); a diagram is drawn when it is on screen (the first limits of 3 per reply, 200 nodes and 500 ms were lifted on 2026-12-22, see the diagram box section) | Appsec F-2 and F-3 |
| Code over 2,000 characters stays plain (the cost of one block grows with the square of its length: 4,000 characters took 400 ms on this machine) | Appsec F-4 |
| Undo of a bookmark removal lasts 8 seconds; handlers failing tell the page once; a network or device path is never opened; a project folder that is a link is not followed | TL F-11, TL F-6, appsec F-8 and F-9 |
| Browser tests moved to `test/page/`, run one file at a time, and fail instead of skipping when `FAMILIAR_REQUIRE_BROWSER=1` (CI) | TL F-8 |
| One E2E test (`test/e2e/suite/panel-loads.e2e.js`) opens a session in the panel in a real VS Code build and reads the page through its frame | Only a real webview host hands out a real `cspSource`; the list `'self' https://*.vscode-cdn.net` was refused by the unit-tested page |

**Caps that stay, and how the whole content stays reachable (owner rule of 2026-12-22: no artificial limits; a presentation cap only where everything remains reachable).**

| Cap | Why it stays | How the rest is reached |
|---|---|---|
| A group draws 100 rows and its host window parses 200 records | One message and the DOM must not grow with the group (a 5,000-call turn) | "Show {n} more" adds 100 rows; rows already fetched show at once, the others are read from the file as the next page of 200 records (`transcript.rows`, `transcript.rowsPage`); results of a page's last calls are found in the 60 records after it. Every call, its result, its file and its full command are reachable; the header counts the calls the page holds |
| Index of records | None. The reader indexes every record (about 100 bytes each: a 180 MB session is about 10 MB). The old stop at 2 million records is gone; `maxRecords` is a test seam only | Not applicable: nothing is cut |
| A message in a window is cut at 200,000 characters; a command and a tool output at 4,000 | Window size | "Show the full message", "Show the full command" and "Show the full output" ask the host for the whole text (`transcript.full`, no limit; the 64 Mi character bound of a message is a sanity check against corruption) |
| Code over 2,000 characters is not coloured | The cost of colouring grows with the square of the length | Nothing is hidden: the block shows as plain text |
| Every diagram draws lazily, one at a time; there is no node, time or per-reply count limit (FC-CGP-06) | One reply must not freeze the page | Source is always there |
| A table draws 50 rows | The DOM | "Show all {n} rows" brings in the rest (kept as text until asked for); Copy as Markdown copies the whole table |
| A large record (over 1 MiB) is drawn 64 KiB at a time; Open shows it whole | Memory: the host and the page hold one page, never the record | "Show more" always adds the next page; Open opens the session file itself at the record's line (`vscode.open`, which streams a large file), so no copy of the record is made. Verified in tests with a 200 MB record on disk; not checked in a live VS Code (the 50 MB limit is that of `openTextDocument`, which this does not use) |
| An edit snippet shows 80 rows, a write preview 40 lines | One row of a group | "N more lines" says how many; Show in editor opens the whole change in the diff editor (E6) |
| A message to another agent and a hook's text show 4,000 characters; a tool description 300 | Row size | "Show the full text" on each asks `transcript.full` with `part` `msg`, `hook` or `desc` (the row's command and output have `cmd` and `out`) |

**Open after this round (deferred by the owner to after E9, 2026-12-22):** appsec F-5 option (b) (a host-side confirmation when the link text is itself a URL with another host), appsec F-7 index memory beyond the record budget as a measured figure, tech-lead F-13 (a tool_use over 1 MiB), F-16 (hidden panels keep their whole index), F-17 (smells: magic numbers, one large page module) and F-20 (wording); the delta review of this round by appsec.

**Closed here.** O-1 (nested keys are stripped at every depth; a test fails if an inbound schema uses the opaque `object`). O-2: no new directive was needed; `img-src` admits `data:` and nothing else, scripts still need the nonce.

**Not in E3 (owner and recommendation).**

| Gap | Owner | Recommendation |
|---|---|---|
| Find in conversation (FC-TRN-17), model-change row (FC-TRN-27), idle notice and session-ended divider (FC-TRN-14, 15), message menu with rewind, fork and edit (FC-TRN-20), client tag (FC-TRN-22), Open on a diagram (Enter opens it full size) | E4 and E7 | Build them with the composer and session epochs; none changes the index. |
| `/clear` gives a new session id: the panel keeps showing the old one | E7 | Offer "open the new session" from the sessions source. |
| The hook-refusal wording is matched from our own transcripts, not a published contract | E5 | Replace the heuristic with the hook spool's own record when E5 lands. |
## D-5. The input channel attaches only for the duration of a send and keeps no terminal across idle time (2026-12-22, amended 2026-12-22)

**Decision.** The panel types into a session through a hidden terminal (`hideFromUser: true`) that runs `claude attach <job id>`. The terminal is created when an operation needs it (a send, Stop, a mode press), settles for 400 ms, and is disposed as soon as the last operation of the session has finished and the CLI has taken its bytes (the message shows in the transcript); operations that arrive meanwhile join the same attach, in order (a burst is one attach). A terminal the user asked to see (Open in terminal, rewind, a dialog left open) is kept until the user closes it. Writes are only the frames of `src/core/input-frames.js`: one bracketed paste plus CR, Esc, Ctrl+U, Enter and Shift+Tab. There is no frame for `/exit`, `/quit`, Left, Ctrl+Z, Ctrl+D or Ctrl+C, and a write that is not a frame throws.

**Why.** Recommendation R1 of the input spike (spikes/io/REPORT.md, 2026-12-22): a terminal that someone detached turns into agent view, and the next paste would start a new background session. A short-lived terminal removes that, and findings S1 (input lost within 150 ms of creation) and S2 (a restored draft glued to the next paste) are handled once, at the start of a burst.

**Amendment (owner rule 2026-12-22: Familiar never changes another client's layout; revised 2026-12-23).** A background session has one size: that of the client that attached or resized last (measured 2026-12-23, CLI 2.1.348; typing and detaching do not set it). The first answer, a 500x60 attach, took the session to 500x60 for as long as it was open and is withdrawn. On Linux and macOS the input terminal reads the session's size (`session-size.js`), makes its pty raw and pipes it into a second pty made by `script` at exactly that size (`src/core/attach-plan.js`), so a resize of the editor's terminal never reaches the CLI. No size, no attach. An open attach is closed within a second of the session taking another size. The input terminal and the screen reader of one job end together (`attach-group.js`), so that neither is what the CLI falls back to when the other ends. The program and the job id travel in the environment, never in the script text. Limits: (1) when a client detaches the CLI falls back to the latest attached of the remaining clients, so with two other clients of different sizes, where the one attached first resized last, any attach by Familiar that ends moves the session to the other one's size; only the CLI can change that. (2) A resize of your terminal in the few milliseconds between the size read and the attach is overwritten until you resize again. (3) A dialog shown in the input terminal is drawn at the session's size, which may not fit the editor's panel. (4) Windows has no `stty` and `TerminalOptions` has no size: the plain 80x30 attach stays there, pending an owner decision.

**Consequence.** Every send that does not join a running attach pays the settle (400 ms; it was 1 s until 2026-12-22, see below), not only the first after an idle period. Since the latency work (2026-12-22, `docs/chat-panel-latency.md`) the settle is the CLI's own sign that it started (a new file in its attach journal folder) plus 40 ms, but at least 150 ms after the terminal was created; 400 ms remains the fallback when no sign comes.

**Non-blocking (owner rule 2026-12-22, audit B1 to B3).** Typing and the next send are never held by a send in flight: the page posts and draws at once, and the host starts the delivery state of a message when `send` is called, so Sending shows and its clock runs even when nothing else answers. Every step is bounded: a `claude agents --json` read or a transcript read by 3 s (`ROW_MS`), creating the terminal by 5 s (`OPEN_MS`), the whole send by 20 s (`SEND_MAX_MS`). Past a bound the message is Not sent with Retry, the session's chain moves on, and the late work can no longer write (its job is cancelled; a terminal that arrives late is disposed). A send makes one fresh listing spawn instead of two (the read before the settle may be 2 s old; the read right before the write is always fresh, because of the waiting rule). Stop does not queue behind a send: it writes Esc at once to an attached terminal, and without one it opens a terminal from the last known row when the listing hangs. `claudePath()` no longer touches the disk: the program is found once in the background (asynchronous, 1.5 s per candidate, `src/core/program-cache.js`) and renewed every 5 min or when `familiar.claudePath` changes, so a dead PATH entry cannot stall the extension host. Settle (2026-12-22, Linux, CLI 2.1.348, 20 trials per value, pty harness with a `famspike-*` haiku job): a paste is lost exactly when it is written before the CLI has drawn its first frame (first output 45 ms median, 85 ms at most over 120 trials). Delivered: 50 ms 11 of 20, 100 / 150 / 200 / 300 / 500 ms 20 of 20 each; paste to transcript about 470 to 540 ms at every value. `SETTLE_MS` is 400 ms: 4 times the smallest clean value, which also covers the start of the pseudoterminal in the editor (not measured here: a spike saw input lost within 150 ms of creation). There is no readiness signal in the stable editor API (a terminal's own output is a proposed API), so a fixed value plus the confirmation is the design; a paste that is lost anyway is detected by the confirmation, written once more after Ctrl+U, and never shown as Sent. On Windows and macOS the settle, the open time and the pseudoterminal start are unmeasured; a CI probe would attach a real CLI under the real editor on each OS, write one paste at 0, 50, 100, 200 and 400 ms after the terminal is created, 20 trials each, and count the pastes that reach the transcript; that probe has not been run.

**Send now and take back (2026-12-22).** Neither waits behind a send. On a Queued message they act at once. A "send now" that arrives while its message is still on its way (Ctrl+Enter posts both) is remembered and goes out right behind the paste in the same attach; it is dropped when the last send in flight ends without queueing. Take back is no longer ordered with sends; a paste that lands between its Up and its clear would be cleared with it (unverified, rare). The typing path also no longer takes a process snapshot (`AgentsSource.listLight`), no longer stats the session folder synchronously (a 500 ms limit), and `spawnPlan` looks a bare program name up asynchronously with a 5 minute memory.

**Stop, the footer and the disk (2026-12-22, QA N1, R2, B4, B5).** (1) On Linux and macOS the wide terminal is kept while a turn runs (it cannot shrink another client: 500 columns), looked at every 3 s and released when the session is neither working nor waiting, so Stop writes Esc at once, with no listing and no new attach; a terminal that is being opened is used as it is. On Windows (80 columns) the terminal still goes with the last operation, and Stop opens one (400 ms settle). (2) The page gets its first `composer.session` within 100 ms even when the CLI listing hangs: an optimistic state (live, not read-only, not working) when no state has been posted yet, replaced by the real one when the reads end. (3) The hook spool and the card spool use `fs.promises` only: a scan never overlaps itself (one runs, one more is owed), a failing disk is retried by the next tick, and a tab shows the terminal notice for at most 200 ms while its spool is found and started. (4) The session folder checks of the job commands and of New session use the 500 ms asynchronous stat.

**Attach plan, security (2026-12-22).** `stty` runs as `PATH=/usr/bin:/bin stty ...`, for that command only, and `cat` and `script` by absolute path, so a planted program earlier in the user's PATH never runs; the prefix form keeps the user's own PATH for the CLI. A message is confirmed in the transcript within 1.5 s or sent once more after Ctrl+U; a message typed while the agent works is written once and never repeated, because the CLI queues it and a second write would queue it twice. Commands are sent as typed (D-11); the session's own list (read without a model turn, only in a trusted window) feeds the slash menu and refuses nothing.

**Decided by** the brief of E4 (2026-12-22).

## D-6. The composer's rules live in one file that the page and the host both load (2026-12-22)

**Decision.** `media/panel/composer-logic.js` holds the pure rules (sanitising, the 102,400-byte limit, button states, the border rule, the footer overflow order, the menu filter, figure formatting). The page loads it as a plain script; `src/core/composer-logic.js` re-exports it for the host and the tests.

**Why.** The page is not bundled and `src/` is not shipped, so a rule needed on both sides would otherwise exist twice and drift. The host still re-checks the limit and sanitises again: the page's check is a courtesy.

## D-7. The host owns every path; the page names an attachment by an id (2026-12-22)

**Decision.** A file picked with + stays in the host (`AttachmentSet`); the page gets `{ id, kind, name }` and sends the ids. A pasted image is checked by its first bytes against its declared type and written with mode 0600 under the extension's storage, and deleted with its chip or its panel. A saved draft keeps the chips (id, kind, name) but not the paths, so after a window reload the text and the cursor return and the chips do not.

**Why.** The protocol's rule that the webview never sends a path (E2) keeps a compromised page from making the host mention or read a file it did not pick.

## D-8. `state.composer` is an optional field of the saved state; no version bump (2026-12-22)

**Decision.** The composer draft (`text`, `caret`, `attachments` as `{ id, kind, name }`, and up to five `unsent` messages as `{ clientId, text }`) lives under one optional key `composer` of the panel state. It is not part of a state version step: a state without it is valid, a state with a malformed one is restored without it (`parseDraft` returns undefined and the tab still opens), and unknown keys are dropped at every depth. Version 2 (E3's scroll) stays the current version.

**Why.** A required field would close every tab saved before E4 on restore; an optional, cleaned one costs nothing and an older build that reads a newer state ignores the key. The draft may hold text the user typed, so it is bounded (204,800 characters, 10 chips, 5 unsent) and never holds a path.

## D-9. Nothing is written into a session that waits for the user (2026-12-22, orchestrator, from the appsec and tech-lead reviews)

**Decision.** While the agents listing says `status: waiting`, a `waitingFor` value, or state `blocked`, the channel writes no paste, no CR, no Enter, no Ctrl+U and no Shift+Tab; a send is refused with reason `waiting`, the box keeps its text, and the composer says "The session is waiting for an answer" and offers the terminal step. The row is read again after the settle and before the second write of a retry. Esc (Stop) stays allowed. The `/add-dir` trust answer is Enter only when the session was not waiting before the paste and the row then says exactly `dialog open`.

**Why.** Enter in a permission, plan, question or sandbox prompt picks the highlighted option; a message typed while one is open could approve it. Checked on the real CLI (2.1.348, own haiku session with a forced permission prompt, row `blocked` / `waiting` / `permission prompt`): send, Shift+Tab and add-dir wrote 0 bytes.

**Amended 2026-12-22 by D-9a** (owner order): one narrow exception exists, an answer key written after a click on a card. Everything above stays for every other write.

## D-10. The command-list probe and the mode step are host decisions (2026-12-22)

**Decision.** (1) `claude -p /context` runs only in a trusted window and for a folder that passes the same rule as the diff count (E2, `panel-trust`); otherwise nothing is spawned and only the static text and dialog commands pass. On a timeout the whole process group is ended (`host.run(..., { group: true })`: SIGTERM, then SIGKILL after 2 s; POSIX). A stale list is returned at once and refreshed in the background, so a send never waits for the process. With a list, a name passes when the list or its terminal-only set has it, or the panel itself emits it (`PANEL_COMMANDS`). (2) Every mode step is confirmed by the HOST with a Familiar question (`notify.confirm`, a notification: the project shows no modal dialog at all, owner rule of E1) that names the step and its effect; the page has no confirmation flag, and a `composer.mode` message is only a request. The press is remembered in the editor's global state (`familiar.panel.modePress`, shared by every window, forgotten after 24 h), so a reload, a reopened tab or a second window cannot press again; the mode stays unknown until a prompt written after the press shows it.

**Why.** Appsec F2 and F3, tech-lead F4, F8 and F9.

## D-11. Shell mode (`!`) (2026-12-22, owner request, orchestrator)

**Decision.** A text that starts with `!` (after trimming) is the Shell state of the box: a terminal glyph, the label "Shell", the editor's monospace font smaller than body text, and a note: "Runs as a shell command, without the agent", or "Runs when the turn ends" while the agent works. Backspace on a lone `!` and Esc (when no turn runs) leave it. Send writes the one paste frame and CR, as for any message; the never-send list and the command check apply to slash commands only. A multi-line paste that starts with `!` shows a one-line warning. Nothing but the user's typing, pasting or choosing the menu row can make a text start with `!`: Quote, mentions and slash commands cannot. "Runs outside the sandbox" is **not shown**: the CLI exposes no sandbox state outside its screen (`agents --json` has none), so there is nothing readable to base it on.

**Observed on the real CLI (2.1.348, own haiku sessions, 2026-12-22).** Input `! echo famspike` gives two consecutive `type: "user"` records, then the model's reply (the CLI answers the output unless `respondToBashCommands` is false):
1. keys `promptId, type, message, rowSource, sessionKind`; `message.content` is the string `<bash-input> echo famspike</bash-input>`;
2. keys `promptId, type, message, rowSource, turnOrigin, turnPromptId, turnPosition, sessionKind`; `message.content` is the string `<bash-stdout>famspike</bash-stdout><bash-stderr></bash-stderr>` (stdout and stderr in one string, both tags always present).
No exit status is carried, and no `isMeta`. The CLI strips exactly the `!` and keeps the rest verbatim: `!echo nospace` gives `<bash-input>echo nospace</bash-input>` and `!  echo two` gives `<bash-input>  echo two</bash-input>`, so a space after the tag is the user's own. The shape while the agent works (queued) was not observed. The probe takes `<bash-input>` as the proof that a command arrived.

## D-12. How the edit diffs are rebuilt, and what they may read (2026-12-22)

**Decision.** A click on an Edit, MultiEdit or Write row sends `transcript.openDiff { id }` (the tool call id; the page never sends a path). The host streams the session's transcript, keeping per call only its id, tool, file and byte position (no text), groups the calls by file, and leaves out calls whose result is an error. When a diff is asked for, it reads the text of that one file's calls again from the transcript and rebuilds both sides: a `Write` gives the whole content; edits apply to the content known at that point; when the first call on a file is an edit and the session has no `Write` of it, the file on disk is the end state and the calls are undone from it, trusted only if applying them again gives the disk text back. Otherwise the tool's own `old_string` and `new_string` open, with the title "edit text only". Both sides are `familiar-diff:` documents held in memory until their editor closes; the provider reads no file and has no write side.

**No limit a user can meet (owner rule, 2026-12-22: the context window is the maximum).** Any number of calls, files, calls per file, transcript size, or file size up to the safeguards below. Memory is kept down by computing per file and per click, not by capping.

**Safeguards kept, each only against a crafted or corrupt file (untrusted data), each with its reason.**

| Safeguard | Value | Reason |
|---|---|---|
| One transcript line held whole to parse it | 64 MiB | A line is read into memory to be parsed; without a bound, one huge line exhausts memory. A line over it is skipped and the rest is read on. |
| One string in a rebuild, a disk file read whole | 128 Mi characters | An edit's result length is computed first (`length + matches x (new - old)`) and refused above it, before any allocation: a short `old_string` with many matches and a long `new_string` would otherwise build a string of billions of characters (V8 throws above about 512 Mi). Refusal opens the snippet, not an error. The disk anchor is read whole, so the same bound. |
| Id of a call | 80 characters | The page protocol's field limit; real ids are about 30. |

A file is read only inside the session folder and its added folders (after `realpath`, so a link cannot leave them) and only in a trusted window. Rebuilding one diff is O(calls of that file x text length); scanning is O(transcript bytes) in constant memory.

**Open.** The diff tab titles ("this edit", "all edits in this session", "edit text only") await the wording of the copy owner. The list of edited files (`changes.files`) needs a page button next to the diff pill; the folders added to a session (`addedDirs`) stay unwired at integration (2026-12-22): no readable per-session source exists (the transcript record of `/add-dir` is not documented in D-4 and the CLI wrote none that a reader may rely on; `permissions.additionalDirectories` in settings holds only folders saved with "remember", not the session's), so roots stay the session folder alone and files outside it are not read.

## D-13. No artificial limits: the context window is the limit (2026-12-22, owner rule)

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
| Limits of the UI itself: the box grows to 40% of the panel height, 50 ranked mention suggestions (typing narrows them), 20 cached folders | Layout and cache bounds, not limits on what is sent. Every command name and every file of the workspace is indexed. |
| The 24 h forgetting of an unanswered mode press, the 60 s wait for a notification question | Staleness rules (the session probably ended; no answer is no decision). |

## D-14. E7: History, New session and following a session (2026-12-22)

**Decisions.**
- **History** is a popover in the page, not a quick pick. The host owns the list and the session ids: the page sends the words typed and a row number, the host answers with at most 100 rows (`label`, `time`, `folder`) and the real total. A row number means the list the page was last shown; the host forgets the list on `history.close`, on a choice and when the tab is hidden.
- **All folders** come from a second `ProjectsSource` (`listAll()`, the newest 5,000 transcripts) kept apart from the one the Projects and Search views use, because a source's caches hold only what its last listing saw. The words match the title, the folder name and the messages the search index already holds; a keystroke never reads a transcript.
- **New session** starts `claude --bg` with no prompt in the chosen folder (checked on 2.1.348, 2026-12-22: the session is listed at once as `blocked`, status `idle`, and waits for its first message). The id comes from the `claude attach <id>` line of the output, the row from `claude agents --json`; the draft tab becomes that session's tab. The folder pick offers this tab's folder first, then the folders open in the window, then the folder picker. Restricted Mode refuses it, as for every command that starts the CLI. The CLI's own folder trust still applies to a folder that is not open in the window (it exits with "Workspace not trusted" in a script).
- **Following.** A tab keeps the id of its background job (`jobId` in the state, optional, so `STATE_VERSION` stays 1). A `/clear` gives the job a new session id: the tab moves to it (same tab, new key, a new `init`, the event `session.followed`). A `/cd` lists the session under a new job in the new folder: the tab keeps its session, takes the job and folder and raises `session.moved`. `ChatPanels.transcriptOf(entry)` finds the transcript by session id in any project folder, never by a cached path. Where the new session already has a tab, the following tab is a second view of the same job and closes (the user looking at it is shown the other one): a session never has two tabs.
- **Copy** uses the noun session (copy resolution 0.3): `hdr.new`, `hist.search`, `hist.empty`, `plc.tab.new`.

**Gap.** The secondary side bar view and the side bar variant of the header (FC-HDR-13, P2-014) are not built. A `WebviewView` has no tab, no `onDidChangeViewState` and no serializer, so it needs its own entry kind, the view title bar commands and manifest and menu-baseline changes: more than a slice of this epic.

**Why.** One list source per kind of listing keeps the Projects scan cheap; ids and paths stay on the host because the page is the less trusted side; following the job instead of the session id is what the observed `/clear` and `/cd` behaviour allows.

**Decided by** the build agent of E7 within the brief (2026-12-22); the owner may undo.

## D-15. Open goes to the Familiar panel, in this window, for any folder (2026-12-22)

**Decision.** Open, a click on a session row (Projects, Background, Search), every button of a "needs input" notification and `familiar.open` open the session in a Familiar panel tab of the current window, whatever its folder: this project, a folder below it (a nested project) or a folder outside every open folder. No other window opens, no "Move to This Project" question and no Attach question is asked. **Change Directory** and **Move to This Project** stay separate commands that only move.

**Why.** Owner, 2026-12-22: "familiar tidak akan pakai lagi claude panel. jadi open itu harus ke panel saya, attach on terminal, dan open with claude ext di nonaktifkan dari config, defaultnya nonaktif", and: "nested session pada project yg sama harus bisa di buka di vscode saat ini, begitu juga project diluar project".

**Consequences.**

| Area | Rule |
|---|---|
| Tab title | The label of the session. For a folder that is not inside a folder open here (a parent of one, or an unrelated one: `model.relationOf` is not `inside`), the title ends in ` · <folder name>` (`panel-history.js` `tabTitle`), so the tab says which project it belongs to |
| Diff pill | Counts the session's own edits from its transcript (D-18): no repository is read and there is no dash |
| Commands the composer may offer | Unchanged: the static list (decision #24) |
| Input channel | Works for any folder: `claude attach` runs the session in its own cwd |
| Refused on open | An empty chat. A session the Claude Code panel holds (D-16) or one that runs where Familiar cannot identify it (a terminal, a window without Familiar) opens read-only (FC-SES-06, FC-OPN-04, Q-11, E9-B1): the tab shows the transcript and names the holder; the guard that refuses stays on Retry in Chat Panel and Open in Terminal |
| `familiar.otherFolderOpen` | Kept (a public setting), now used only by Retry in Chat Panel, so only while `familiar.officialPanel.enabled` is on |

## D-16. Two switches, and the Claude Code panel as a held session (2026-12-22)

**Decision.**

| Setting | Default | Gates |
|---|---|---|
| `familiar.attachInTerminal.enabled` | `true` (default since 2026-12-22; was `false`) | Open in Terminal: the command, its menu entries, the Attach button of the other-folder question, and every internal fallback that would open a terminal (the question, the refused-panel fallback, the busy-session notice) |
| `familiar.officialPanel.enabled` | `false` | Retry in Chat Panel, Send to Background, the stop-and-continue flow and its pre-filled continue prompt, the actions on a Claude Code chat tab opening or closing (`keepOnClose`, `continueOnClose`, `autoHandoff`), the recovery after a reload, and the other-folder question (`otherFolderOpen`) |

While a switch is off its commands are hidden from the Command Palette and from every menu (`when` on `config.familiar.<switch>.enabled`), and the code refuses what still runs it (a keybinding, a task, a `command:` link) with one note naming the setting, before anything is asked. Each use reads the setting again, and only the boolean `true` counts as on. The command ids do not change.

A session the Claude Code panel holds (a row with `inPanel` or `inOtherWindow`) keeps its row, state and actions that can still be shown. Amended 2026-12-22 (owner): Open never dead-ends. It opens the session in the Familiar panel to read, starting and attaching nothing, with a banner above a composer that accepts typing. For a tab of this window the banner offers Continue here and Show tab, and Send does Continue here first, then delivers the message once. Continue here closes the tab (asking first while a turn runs) and continues the session in the background, also with `familiar.officialPanel.enabled` off, because the user asked for it.

**New Session.** While `familiar.officialPanel.enabled` is off, `familiar.newSession`, `familiar.newSessionIn` and the `new` request from another window open a new chat tab in the Familiar panel (`ChatPanels.openNew(folder)`, which E7's starter fills), never the official panel URL, a terminal or another window. With it on they keep today's behaviour.

**Alternatives declined.** One setting for both features (the owner named two); deleting the code (the owner wants it kept, switched off).

## D-17. Labels for the two panels (2026-12-22)

**Proposal (for familiar-mobile to align wording).**

| What | Label | Where it shows |
|---|---|---|
| State of a session held by the official panel | **In Claude Code panel** (was "In chat panel"; state key `panel`, blue bullet) | State label, tooltip, screen reader label, state sort and counts (`in Claude Code panel`) |
| Session with a tab in a Familiar panel of this window | **Familiar panel: open in this window** (tooltip row), **open in Familiar panel** (screen reader label) | Tooltip and accessible label of the row; no new state, no new bullet colour |

**Why no new state.** A state says what the session is doing (needs input, working, completed, stopped). A session in a Familiar tab still does one of those, and the user must keep seeing it, so replacing the bullet with a "panel" colour would hide the urgent states. "Open in a tab" is a view fact, not a process fact. It is derived from the registry of `ChatPanels` (`has(sessionId)`, `openIds()`), so it is exact for this window and absent for a tab of another window (each window has its own registry). The views rebuild when a tab opens or closes (`onChange`, and `openIds()` in the views' state key).

## Open items

| Id | Item | Owner and when |
|---|---|---|
| O-1 | **Closed in E3 (2026-12-22).** `pick` now rebuilds every `shape` and `array` from the keys its schema names (`sanitize`), at every depth, and a test fails if any inbound schema uses the opaque `object`. Original text: `pick` in `src/core/panel-protocol.js` kept unknown keys inside a nested value: a payload field of kind `object` or `shape` is checked for the keys the schema names and passed on whole. Today no inbound message has such a field and the host sends only its own objects, so nothing reaches the host or the page that the sender did not already control. The first inbound message with a nested payload (E3 entry ids, E4 prompt parts, E5 card answers) must strip unknown nested keys, or its schema must list every key, before it ships. | E3, with the first nested inbound schema; the appsec delta review of that epic checks it |
| O-2 | **Closed in E3 (2026-12-22): no new directive.** Original: the widening of the Content-Security-Policy accepts only `data:`, `blob:`, `'self'` and the page's own source. A directive E3 needs beyond `img-src` and `font-src` is a new entry in `EXTRA_DIRECTIVES`, reviewed by appsec. | E3 |
| O-4 | Real-CLI check of the input channel, 2026-12-22 (CLI 2.1.348, my own haiku sessions `famspike-e4-*`, a tmux pane as the terminal; all stopped and removed). **Confirmed:** one bracketed paste is a message (about 300 ms to the transcript); `/context` leaves `system/local_command` records and no user record; a message typed while the agent works leaves `queue-operation` `enqueue`, then `dequeue`; Esc stops (about 450 ms); `/model sonnet` and `/effort low` run with an argument and no dialog; `/add-dir` ran with no dialog for a sibling folder (the spike saw the trust dialog for another folder, so the Enter path is covered by tests and the spike only). **Not observable from outside the terminal screen: the permission mode.** The transcript shows a mode only with the next prompt (`permissionMode` on user records), `claude agents --json` and `claude logs` show none, and only the screen says it ("bypass permissions on", "auto mode on", "manual mode on", "accept edits on", plan). Observed order of Shift+Tab, from a session started in Bypass: bypass, auto, default, accept edits, plan, bypass; a session without Bypass skips it, and from outside there is no way to tell whether it is enabled. Therefore the picker takes one step to the next mode and no more, only from a mode the transcript showed; afterwards the mode is unknown (the footer says so) and every further click is refused until a prompt shows it, so clicks never stack and nothing is pressed from a stale reading; a step that lands on Bypass, or leaves Plan (whose next mode may be Bypass), asks for a confirmation that names the effect. The mobile spike SPK-28 owns a verified mechanism. **Superseded for Linux and macOS, 2026-12-23:** the mode is read from the screen (`core/mode-screen.js`, a read-only attach as for the streamed reply) before the first Shift+Tab and after each one, so any mode can be picked; verified on CLI 2.1.348 (own session `famspike-menu`, 7 switches, 0.7 to 1.6 s each). `/plan` also enters plan mode. The one-step rule above stays where the screen cannot be read. | E9 real-CLI leg; SPK-28 |
| O-5 | Settings that shape the composer (send key, Esc to stop, suggestions, context threshold) are not built; `familiar.composer.attachSelection` and `familiar.composer.attachOpenFile` are (wave 3); the contract's defaults hold. Esc and Shift+Tab are always on in the box. | E8 |
| O-6 | Shift+Tab in the box cycles the mode (contract P2-082), so it cannot move focus backwards from the box. Decided 2026-12-22 (accessibility pass): Esc in the box, when Esc has no other job (no popover open, not working, not in Shell state), hands the next Shift+Tab back to the browser, so Esc then Shift+Tab moves focus back and does not step the mode; any other key in between cancels it. Tab already moves forward. No new key is added. | E9 |
| O-7 | Shell mode copy, icon and parity rows for the contract (add to `copy-catalogue.md`, `icon-map.md` and `parity-rows.md` once PR #15 merges). Proposed keys: `cmp.shell` "Shell", `cmp.shell.idle` "Runs as a shell command, without the agent", `cmp.shell.queued` "Runs when the turn ends", `cmp.shell.paste` "This text starts with ! and will run as a shell command", `menu.shell` "Shell command", `menu.shell.hint` "Runs without the agent". Icon: `terminal` for the glyph and the menu row. Proposed parity rows (class ours): P2-332 Shell state of the box; P2-333 Shell command menu row; P2-334 shell warning on a multi-line paste. | contract owner, after PR #15 |
| O-8 | Items of the E4 review rounds not done: tech-lead F19 items 1 to 5 (accessibility of the custom controls, E9), F20 (debounce of the draft save), F21 (split of the two large files, E8), F6 part 3 (`/cd` re-resolution of the transcript inside the 5 s listing window), F18. | E8 and E9 |
| O-9 | `showQuickPick` of New session names folders by `path.basename` and shows the full path as detail; a folder name with `$(` is escaped, other markup is plain text in a quick pick. The CLI, not Familiar, decides whether a folder outside the window is trusted. The appsec review of E7 checks the second sentence. | E7 review |
| O-10 | The side bar view of the panel (D-14, Gap). | Owner decision on scope |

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

The page sends `card.answer` with a choice, a note, or two flat strings for a question (`picks`, `others`); the host checks them against the request it stored and builds the JSON. "Allow and edit freely for this session" exists only for edit tools and is `setMode acceptEdits` for the session; "Always allow" (owner, 2026-12-24) returns the request's `permission_suggestions` unchanged as `updatedPermissions`, and only when every entry is an allow rule (with any added folders): a mode change (`setMode`), a folder alone (seen on CLI 2.1.357: it did not stop the next prompt), a deny or ask rule or an unknown field offers nothing, and no rule is built or widened by Familiar (`src/core/permission-rules.js`). On the key route the choice is the dialog's own row, from a closed list of rows whose effect was observed (`src/core/answer-keys.js`). Free text is cleaned of controls, bidi and tag characters and capped at 2,000 characters.

### E5-6. The user sees every field of what they allow (2026-12-22, contract M-16)

A permission card lists, under the input line, every `tool_input` key that the line and the preview do not show (`run_in_background`, `replace_all`, `description`, an `offset`), verbatim and under the key's own name, with control and bidi characters as chips. The key names are the agent's text too and are drawn the same way. These fields count toward the 200,000 character display limit; over it the card is terminal-only and says it is too large. An edit's preview stays short (60 lines of 300 characters, 50 edits); when anything is cut the card says so and offers "Open in editor" (the whole change, every old and new text and every other field, hidden characters written as `U+XXXX`) and "Open terminal". "Open in editor" is offered for every edit tool. The message `card.plan.open` became `card.open` (a plan, or an edit request).

### E5-7. The Windows hook runs the editor's own program (2026-12-22)

On Windows the hook command is `process.execPath` with `ELECTRON_RUN_AS_NODE=1` in the session's settings `env`, never a bare `node` that the search path could resolve to another program. If the editor was updated and the path is gone, the hook cannot start (a non-blocking error) and the terminal dialog stays. Not run on Windows here: unit tests cover the command and the env only.

### E5-5. Where a card shows (2026-12-22)

The cards sit in their own region directly above the composer (with the Needs you bar below them), not inside the transcript. The transcript belongs to E3; an inline card needs a hook in its list. A pending card in that region is out of view only when the region itself scrolls (more cards than fit in 45 % of the panel).

## Open items (E5)

| Id | Item | Owner and when |
|---|---|---|
| O-E5-1 | **Closed (2026-12-22).** New session (`panel-sessions.js`) starts the draft's session with `--settings <file>` made for the draft id. `--bg` ignores `--session-id` (checked on CLI 2.1.348), so `cards.adopt` links the session id the CLI picked to that folder (`<storage>/hook/bind/<sessionId>`), which a reload finds again. | E7 |
| O-E5-2 | Cards exist only when the CLI would prompt. In `acceptEdits`, `auto`, `bypassPermissions` or with allow rules there is no `PermissionRequest` (SPK-P3 R-MODE); the panel shows "No approvals needed in this mode" from the mode the hook reports. | E9 re-check |
| O-E5-3 | Left and right arrows to change where an approval is saved (FC-CRD-03) are not built: the CLI's permission suggestions are not used (E5-4). | product decision |
| O-E5-4 | What the hook does when the CLI ends it (terminal Esc: SIGTERM and an `Interrupt` event; terminal Enter: no signal, a post-tool event) is observed on CLI 2.1.348, not documented. | E9 contract test |
| O-E5-5 | The risk hints are word and path heuristics (a guide, FC-CRD-10); a command built from variables or a script is not read. | none |

## D-18. The header pill counts the session's own edits (2026-12-22)

**Decision.** The pill is the sum, over the session's Edit, MultiEdit and Write calls, of the lines each call added and removed, read from the transcript with `core/diffrebuild.js` (`summary`, `listFiles`). It shows when the session has edits and hides when it has none. A click opens the multi-file changes view of those edits (`vscode.changes` over the virtual before and after documents of `panel-diffs.js`). Git is not used: `core/gitdiff.js`, the trust dash (D-3) and the "Files edited" button are removed. Orchestrator decision in auto mode, 2026-12-22, because the reference pill showed a count in a folder that is not a repository; the owner may undo it.

**Why.** The first pill counted a git diff, which a session outside a repository, or in an ignored folder, never has. The count is per call (like the group header of the transcript), so an edit that is later undone still counts; the net before and after of a file can differ from it.

## D-19. One motion layer, with tokens and reduced motion (2026-12-22)

**Decision.** Every animation and transition of the panel is in `media/panel/motion.css`, loaded last, and uses only the `--familiar-mo-*` tokens of `src/core/motion-tokens.js`. All values are UNMEASURED conventional ones (100 to 200 ms, ease-out for what appears, ease-in-out for loops) until panel-spec-diff2 measures the reference; each is one line to change. Under `prefers-reduced-motion: reduce` the durations are `0s` and the loops are `animation: none`; the working dots stay as still dots, there is no spinner.

| Motion | Mechanism |
|---|---|
| Hover fades (action row, rewind, table actions, diff button), card fold chevron | transition on opacity or `rotate` |
| Working dots, agents chip pair, flash on a jumped-to message | looping or one-shot animation |
| Popover, History list, jump-to-latest | enter animation when shown |
| Bookmarks pane | enter slide, only when the user opens it (class `mo-slide` set by `panel.js`), so a restored pane does not move |
| New transcript row | `mo-enter` set by the list for an item beyond the old end; a streaming item never replays it |
| Tool group and tool body open, their chevrons | the list draws an item again on a toggle, so `refresh(index, fx)` leaves a hint and `src/webview/motion.js` marks the new chevron (turns from the old angle) and the new body (drops in) |

**Not animated, on purpose.** Height (the list's heights are measured and kept in a Fenwick tree; a height animation would make every frame a measurement); anything that leaves (a closed popover, pane or body is `hidden` or removed at once, so focus and screen readers are not held behind an exit). Only opacity, `translate` and `rotate` move.

**Decided by** the `ui-motion` agent; the owner may undo.
## D-19. The side question (/btw) is answered by an unsaved fork of the session (2026-12-22)

**Decision.** A typed `/btw`, the Side question menu row and the "Ask: text" row open a popup in the panel (contract FC-SQ-01 to 08, LC-160 to 168). The host answers with `claude -p --resume <session id> --fork-session --no-session-persistence --permission-mode dontAsk --settings <tool block> --output-format json "<instruction> <question>"` in the session's folder (`core/side-question.js`, `vscode/panel-sq.js`). The exchanges (20 per session) live in host memory for the life of the window host; nothing is written by Familiar. The session itself never receives the question, so a running turn is not interrupted and the transcript is unchanged. The question is asked only in a trusted window for a session folder inside a workspace folder (`-p` skips the CLI's trust dialog; security review R-5, 2026-12-22); "no tool" is enforced by the CLI (see Tools below), the instruction only spares the model a refused call.

**Why (spike `spikes/btw`, CLI 2.1.348, own haiku sessions `famspike-btw-*`, all stopped and removed).**
- The CLI answers `/btw` only on its screen, an overlay ("c to copy, f to fork, esc to close"). With `/btw` typed into an attached session the transcript kept its line count (50 to 50), and the marker text was found only in `~/.claude/history.jsonl` (the prompt history), in no session or thread file. There is nothing for the panel to read, so the panel cannot show the CLI's own answer. A second `/btw` typed during a running turn did not interrupt it and also left the transcript untouched, but its overlay answer could not be read back either.
- A fork with `--no-session-persistence` created no file and left the original transcript unchanged (50 to 50 lines, file count 3 to 3). It answered in 5.8 s.
- Cost: a variant that set its own tool list (`--tools ""`) and system prompt missed the prompt cache of the session (87,545 tokens written, 0.0175 USD on haiku). The variant that keeps the tool list and system prompt and puts the instruction in the question read 50,770 tokens from the cache and wrote 4,954 (0.0015 USD): 11 times cheaper. On a large session on a larger model the difference is the difference between a cent and dollars, so the instruction travels in the question.
- Tools (2026-12-24, replaces O-SQ-1; real CLI against a local mock of the API, temporary HOME, 2.1.357 and 2.1.348): `--settings` carries `permissions.ask: ["*"]`, which `dontAsk` refuses, and a `PreToolUse` hook on `*` that exits 2. With allow rules and allow hooks for Bash, Read, Write, WebFetch and an MCP tool, none of them ran; the ask rule holds with `disableAllHooks`, the hook holds when only managed permission rules apply. The request's tool definitions and system prompt are byte-identical to the session's, so the cache key is unchanged. `--disallowedTools "*"` and `--tools ""` remove the tool definitions (cache miss). Not covered: an organisation whose managed settings ignore both outside permission rules and outside hooks, and a CLI mod the user installed, which can approve a refused call.

**Open items.**
| # | Item | Options | Recommendation |
|---|---|---|---|
| O-SQ-2 | The user's own hooks (SessionStart and others) run in the `-p` fork | accept; or `--setting-sources` without user hooks (changes the prompt, cache miss) | accept |
| O-SQ-3 | An answer is not seen by the session's later turns, and the CLI's own `/btw` thread (the last 20, visible to its model) is not shared | none needed: the contract says the popup is separate | none |
| O-SQ-4 | Windows and macOS not run: the fork uses `host.run` with `group: true`, the same path as the other CLI calls | covered by the big test run | the E2E run |

## D-W3-agents. Agents pane, inline agent transcripts and background output (wave 3, 2026-12-22)

**Decision.** The agents chip and the Agents row of the Command menu open the Agents view as a centred modal popup (owner request, 2026-12-22: "the modal popup is good and clean"; deviation DV-A9 from the side pane of FC-AGT-01 in contract 0.3, which the first version of this wave built). The Bookmarks and Workflow runs panes keep their pane form. It lists the main agent, every sub-agent (helpers indented under the agent that started them, running first) and, in a section, every background command, each with a status mark, tokens, tools, elapsed time and, on a second line, the last action. The selected row shows its prompt and tool calls (an agent) or its output (a command). An Agent row of the conversation expands to the agent's own transcript. The chip count is the running agents plus running commands (the main agent is not counted).

| Part | Decision | Why |
|---|---|---|
| Sources | Read only: the main jsonl (`MainLedger`: the calls, launch results and `<task-notification>` records, read incrementally, O(new bytes)) and `<session id>/subagents/agent-<id>.jsonl` with its `.meta.json` (`SideFiles`, incremental, idempotent folds). Nothing is written and nothing is typed into a session. | The files are the only place the figures exist; a rewrite or shrink starts a ledger over. |
| State | A call that ended (a result or a final notification) is done, failed or stopped; an unfinished one runs while the session lives (a call not sent to the background also needs the session to work), else reads stopped (stopping the process kills background work). An agent shown only by its own file (started by another agent) runs while its parent runs or its file grew within `NESTED_QUIET_MS` (120 s). **[UNVERIFIED]**: no record says when such an agent ended. | Matches what the CLI writes; the heuristic is isolated in one constant. |
| Figures | Tokens, tools and time come from the final notification (`<usage>`: `subagent_tokens`, `tool_uses`, `duration_ms`, CLI 2.1.353), then the launch or foreground result, then, while running, the agent's file (context size of its last reply, number of tool calls). **[UNVERIFIED]**: the CLI's own token total could not be reproduced from the file, so a running figure is the context size, replaced by the CLI's figure when the agent ends. A figure that is absent is left out with its dot. | FC-TRN-07, P2-129, P2-380. |
| Stop one agent | Not offered: `claude stop` ends the whole job and the CLI has no per-agent stop outside its terminal screen. The pane shows Stop agent disabled with the catalogue reason and a link that opens the terminal (`composer.terminal`). | FC-AGT-03 fallback (SPK-P4 not run). |
| Command output | The path comes from the transcript (untrusted): only `<task id>.output` inside a folder named `tasks`, not a link, last 64 KiB first, "Show earlier output" x4 (32 MiB transport bound). Text is made visible (escapes, bidi). | The page never sends or receives a path. |
| Caps kept | 200 rows then "Show earlier agents"; 50 tool calls then "Show N earlier calls" (the host sends the last 1,000); inline transcript pages of 100 items, a text item cut at 4,000 characters with Open transcript (the whole file as a read-only tab). Each is a display bound; everything stays reachable. | Owner rule: no artificial limits. |
| Closed group (FC-CGP-01) | A group opens while it runs; when the user closes it the running Agent rows stay under the header and every other row hides until it is opened. | Q-23 of the spec diff. |
| Fixed on the way | `hubot` in `panel-icons.js` held only the mouth path; it is now the whole codicon. `task-notes.js` also reads `subagent_tokens`. | Found while drawing the pane header. |

## Session states: read-only holder poll (2026-12-22)

**Decision.** While a session is read-only (held by an interactive process outside Familiar), the host reads the agent view every 5 seconds (`HOLDER_POLL_MS` in `src/core/session-state.js`); otherwise the composer footer keeps its 20 second rhythm. FC-SES-07 asks for the switch within about 5 seconds.
**Why.** The agent view offers no push or watch; a poll at the stated rate is the only source. It runs only for a visible panel whose session is held, so the cost is one listing per 5 seconds there and nothing elsewhere. "Continue here" lifts the read-only line for as long as the holder stays; it does not start a process.

## D-W3-inline-code. Inline code is deliberately more highlighted than the reference (wave 3, 2026-12-22)

**Decision.** The inline code fill under a dark theme is `#3A3D42` (`inline-code-bg`), with border `#6A6F78` and text `#F2F2F2`, all in the single `FIXED` table of `src/core/panel-tokens.js`. Each role keeps its theme variable in `COLOURS` as the fallback for every other theme (`textPreformat-background`, `editorLineNumber-foreground`, `foreground`). The measured reference sample `#28292A` (SR-07) is not used.

**Why.** The owner asked for inline code to stand out more ("block ini harus lebih terhighlight"): a deliberate deviation from the 1:1 default, decided by the orchestrator on 2026-12-22. Contrast: fill 1.5:1 and border 3.3:1 on the dark panel, text 9.7:1 on the fill. The code is the wrapping chip of `fix/inline-code` (a fixed chip height clipped list items).

**Undo.** Set `inline-code-bg` back to `#28292A` in `FIXED` (one line) and drop the border role.

**The popup (2026-12-22, `feat/ui-agents-modal`).**

| Part | Decision | Why |
|---|---|---|
| Shape | A layer over the whole panel holding one dialog: `role="dialog"`, `aria-modal`, 480 wide but never wider than the panel minus 32, at most 80 % high with an inner scroll, one border, the surface, radius and shadow tokens of the composer popovers (each with a `var()` fallback). It works at 320 px: figures drop under the name instead of being cut. | Owner request; sized to its content. |
| Modal | The panel's other regions are `inert` while it is open (no focus, no click, no reach for assistive technology), Tab wraps, Esc closes from anywhere, the close cross and a click on the backdrop close it, and the focus returns to the control that opened it (the chip, else the box). | One mechanism (`inert`) instead of a hand-made trap. |
| DOM | Built on the first open and never at rest (the page is over its element canary); rows are reconciled by ref, so a row node is patched and never rebuilt. | Keeps the DOM small; no flicker, no focus loss. |
| Live | The host re-reads every second while the popup is open and sends only a change; the page counts a running row's elapsed time itself once a second and writes only text that changed. Nothing in the update path reads layout. | Owner request: real time. |
| Detail | Choosing a row opens its detail inside that row's own item (prompt and tool calls, or the output), so the popup stays one surface; a live output is patched in place and keeps its scroll position. | One level of chrome. |
| Size | 200 rows are drawn, "Show earlier agents" adds 200 more; no row is refused. | Owner: no limits; the DOM stays bounded by the user's choice. |

## D-bubble. The user bubble has one icon, Rewind to here (2026-12-22, reverses an earlier change)

**Decision.** A user bubble carries one icon: Rewind to here (LC-037, glyph 16, centre 16 left of the bubble and 19 below its top, a hover box, dimmed at rest, shown on hover and on keyboard `:focus-visible`). A click starts the existing rewind: Esc twice and the terminal, where the CLI's own dialog asks what to rewind; while the agent works it is disabled with "Stop the turn first". The Edit and resend icon, the two-button column, the message menu idea and the `trn.edit` copy are removed.

**Why.** The owner, 2026-12-22: the reference has one icon, and a second one under it was an extra nobody asked for ("don't invent extras"). It reverses the earlier decision of the same day (wave 3, ui-bubble) that added an Edit and resend icon under Rewind to satisfy FC-TRN-20.

**What the user still has.** Rewinding through the CLI dialog. Whether the dialog puts the old prompt back into the CLI's own prompt box is the CLI's behaviour, which Familiar does not control or verify (UNVERIFIED here); Familiar's own box is not filled by it.

**Also in this change (DOM budget, no visible change).** The icon and the time under a bubble are built when the pointer or focus first reaches it, a bubble is one tab stop (`tabindex 0`, contract focus ring) and the icon follows it in the tab order, and a short message is one element. The time stays available to a screen reader as the bubble's `aria-description`.

**Undo.** `git revert` the commit "Bubble: one Rewind icon" (it removes `beginEdit` of the composer, `startEdit` of the transcript, `trn.edit`, the `.msg-acts` column).

## D-rewind. Rewind asks, then drives the CLI's dialog; Copy beside it (2026-12-23, owner; amends D-bubble)

**Decision.** A user bubble has Rewind to here and Copy at its right (owner; a gutter is always reserved there), the same small buttons as a reply's row; the time stays under the bubble. Rewind opens a confirmation in the panel. Only after it, Familiar presses Esc twice, Up to the message, Enter and the choice's digit in the CLI's dialog, reading the screen before every key (`src/core/rewind-screen.js`), for CLI 2.1.348 and 2.1.357 on Linux and macOS (the versions of the answer cards; the Rewind drive was checked on 2.1.357 on Linux, 2026-12-24); anything else, or a screen that does not match, ends with the reason and "Open in Terminal".

**Observed (CLI 2.1.348).** A draft in the CLI's box makes the first Esc pair clear it instead of opening the dialog (why the old Rewind often did nothing). A digit chooses at once. The CLI puts the old message back in its box and writes nothing to the transcript until the next prompt, so Familiar clears the box, cuts its own list and refills its composer; a window reload before that prompt shows the old messages again.

**Copy.** The plain text holds only what the message shows. Pictures and files are remembered in Familiar's storage under a hash of that text, so a paste restores the chips; no path or marker is in the plain text. A webview cannot put files on the clipboard, and writes pictures as PNG only.

## D-9a. One answer key may reach a waiting session, after a click on its card (2026-12-22, owner order; amends D-9)

**Owner order (2026-12-22, translated).** "The Familiar chat panel must be able to do approvals just like the terminal. Don't be silly. A user must not have to open the terminal just to approve." The plan is `docs/chat-panel/plan-e5b.md` with the evidence in `docs/chat-panel/spikes/confirmations.md`.

**Decision (O-1 approved, narrowly).** A write into a waiting session is allowed only when all of these hold: it is caused by one click of the user on a card of that session that shows the exact request; it is one key from the closed table `ANSWER_KEYS` (`src/core/answer-keys.js`); the pre-flight of the answer gateway passed at that moment (a fresh row says the session waits for that kind of prompt, the transcript has exactly one unresolved call with the card's id and fingerprint, and for a digit the label layout was verified); it is sent once per card; it is never sent on a timer, on a retry that did not re-check, or from text of the page or of the session. Everything else in D-9 stays: no paste, no CR typed for a message, no Ctrl+U, no Shift+Tab into a waiting session; Esc (Stop) stays allowed. A card click is the user's answer to a question the CLI asked: it sends no text, no draft, no message and no slash command, so it is not an injected prompt (wave 3 rule). The setting `familiar.cards.keyAnswers` turns the gateway into a no-op.

**Why.** Without it a prompt that is already open and has no hook request (after a reload, a session started elsewhere, a non-tool dialog) is answerable only in the terminal, which the owner rejected. Option (c) of the plan, any dialog and any key, stays refused.

**Residual risk accepted (plan R-8).** A terminal user pressing in the same millisecond: the second key meets a closed dialog or the next prompt; the pre-flight and the verification after the key bound it, and it is documented.

## D-9b. The other owner answers of E5b (2026-12-22, owner order, recorded by the orchestrator)

| Id | Answer |
|---|---|
| O-2 | The 23 interactive TUI pages get a read-only mirror and a Close (Esc) button, not full answers. |
| O-3 | A gate that exists before a session does (workspace trust, first run, custom API key, `/login`) gets a setup card that runs the step in a visible terminal titled for the step. No blind keys. |
| O-4 | See D-9c. |

## Mermaid box and the preview panel (2026-12-22, owner: "Mermaid, clean, can be enlarged in a separate panel"; generalised to every drawn format 2026-12-23, WP8)

| Part | Decision | Why |
|---|---|---|
| Box | A rounded box (radius 7, 1 px border, fill a step lighter than the panel) with three actions at the top right: "Show source" (an underlined link that toggles the drawing and the source text in the same box and then says "Show diagram"), Expand and Copy (the source, never the picture). The drawing is centred at its own size and shrinks only to the box width. Measured from the reference (LC-279 to LC-285); the dark values are in `FIXED` (`dg-*`), every other theme kind resolves theme variables (unmeasured). | Owner directive: match the reference 1:1 by default |
| Theme | One function (`src/webview/diagram-theme.js`) turns the `--familiar-dg-*` tokens, read from the computed style, into the Mermaid `base` theme variables and a short style text (rounded nodes, line widths, no shadow). | Mermaid needs real colours, not `var()`; one place for the dark, light and high-contrast kinds |
| Limits lifted | No node, edge, time or per-reply limits, and Mermaid's own `maxTextSize` and `maxEdges` are raised to the largest safe integer (they are in the `secure` list, so a diagram cannot change them). The first inline zoom (1x to 8x) is gone: Expand is the way to see a diagram larger. | Owner directive: no artificial limits |
| Timing | A diagram is drawn only when it is on screen and the browser is idle, one at a time, with a yield to the browser before the parse and before the draw; a drawn source and theme is cached (24 entries, a memory bound). A fence that is still open (a cut or streaming message) shows its source and is drawn once, after its closing fence. A render error shows the source and one line. **Known limit:** Mermaid draws on the main thread, so one very large diagram can hold the page while it is laid out; a worker cannot be used (the library needs a document) and an iframe would need `frame-src` in the policy. | A click between two diagrams is always handled |
| Expand | The page posts `preview.open { key, lang, source }` only from a click (or Enter on the focused box); `preview.update` follows when the source of the block on show changes. The host finds the format again with the same `detect()` (a source-only or unknown one opens nothing) and opens ONE `familiar.preview` webview panel in an editor tab beside the chat; a second block or file **reuses** it. Every format with a preview uses it unless it names its own `open`. | One viewer for every format |
| Files | A click on a path opens the file in an editor tab whatever its type, and a folder in the Explorer or the file manager (owner, 2026-12-23). The preview panel opens from a rendered block's own button, and for a `.drawio` or `.excalidraw` file, which the editor shows as XML or JSON, from **Open Preview** in the editor title. The panel has "Open in editor"; it watches the file's folder, so the preview follows a save. | A click always reaches the text |
| Panel page | `core/diagram-viewer.js` `viewerHtml` and `dist/webview/preview.js`: the format's own renderer; a picture in an `<img>` of a `data:` URL or a node built from text nodes. Zoom out and in (buttons, plus and minus, Ctrl or Cmd with the wheel, 5% to 3200%), Fit (key 0), 100% (key 1), pan (a picture is also dragged), Show source, Copy source (the host holds the source). A live update keeps a chosen zoom. A restored tab reads its file again. | |
| Panel CSP | The chat page's `policy()` with `core/render-csp.js`, so a format that widens the chat page widens the panel the same way and no further. The script and the token style carry a fresh nonce per panel; no inline handler or style attribute. | As narrow as the chat page |

## No count or size limit (owner rule 2026-12-22, FC-CGP-06): what was removed

| Removed | Now |
|---|---|
| Side question: 20 kept exchanges, 2,000-character question, 300-character failure reason | Every exchange is kept in memory; the popup draws the newest, 5 earlier ones, and 5 more each press of the older-questions button. Only an empty question is not asked; the CLI's reason is shown whole |
| A large record is not drawn above 1 MiB; Open reads at most 32 MiB | Drawn in 64 KiB pages with a Show more button; Open opens the session file at the record's line (no copy in memory) |
| Picture thumbnails above 16 MiB fall back to the icon | The page shrinks any picture that fits one message (about 192 MiB) off its main thread |
| History: 2,000 sessions kept, 5,000 transcripts scanned, 100 rows, a 200-character search | Every session is listed, 100 rows at a time with a Show more button; any search length |
| Changes view: 1,000 files and a notice about the rest; drop of at most 500 sessions; 20,000 indexed files; 2,000 command names; 200-character chip names, queries and command text | No limit |

Kept, each a technical safeguard that refuses nothing: syntax colouring of blocks up to 2,000 characters only (appsec F-4: one synchronous highlight call, cost grows with the square of the length; the contract says 4,000, the measured 400 ms at that size is why the code keeps 2,000; a longer block draws as plain code in the same box, and colouring in idle slices is not possible because highlight.js 11 has no incremental call and cutting a block would colour a multi-line comment or string wrongly), the one-line display cut of titles and labels in the trees and dialogs (`text.cleanDisplay`, 200 characters, a hygiene rule for untrusted text), and the wire ceilings of the protocol (64 Mi characters, 100,000 items) that only stop a corrupt message.

## D-digest-ui. The decision digest's chip, dialog and settings (wave 3, 2026-12-22, `feat/digest-ui`)

**Decision.** The digest's footer chip sits in the composer's status row (`#cmp-digest`, after the background tasks), not in the footer's left group as spec 5.2 says: the footer is full at 320 px and the status row has room. The row is 20 high and grows to 26 only while the chip shows. The dialog is the Agents popup's own layer, dialog, head and scroll classes with its content classes added (`dgs-*`, in `media/panel/agents.css`; the chip's rules are in `media/panel/composer.css`), built on the first open. The modal rules (inert, Tab wrap, Esc, backdrop, focus return) are in `src/webview/modal.js`; `agents.js` still holds its own copy of them (follow-up: make it use `modal.js`).

| Part | Decision | Why |
|---|---|---|
| Rows never move | A row that arrives while the dialog is open waits behind the "N new. Show" bar, which sits in the header row (not in the list) so showing it shifts nothing; a state change patches the row where it is; a row whose revision was replaced freezes as "Replaced by a newer version" (no button; the host refuses a click on it anyway). An empty dialog draws arrivals at once. | AC-9, R-D9; a button for a question that changed under the pointer is a wrong answer |
| Paging | 50 rows per section and 12 options per question are drawn; "Show N more" adds a page. Nothing is dropped. | Owner rule: no artificial limits; render cost only |
| Click | The page posts `digest.answer { key, option }` (plus `mode: 'draft'` for Shift) and never a text. A second click on a row inside 400 ms is ignored (AC-17; the host also single-flights). Keyboard: one tab stop per option set, arrows, Home, End; after a keyboard answer the focus moves to the next open question. | Spec 8.2 |
| Undo (Q-D2) | Undo posts `digest.undo`; the host puts `undo #n` in the composer; the dialog closes when the host's `composer.insert` arrives (the composer is inert behind it). No armed state. | Owner decision Q-D2 |
| Names | An option is named `label, recommended`; a disabled option (`aria-disabled`, still focusable) points at its reason; an item's name is `id, text` cut to 160 characters (the visible text is never cut); hidden characters are chips (`U+XXXX`) built from the host's own `UNSAFE_RE`, so an option the host refuses always shows with a chip. | Spec 8.3, 9.2 |
| Announcements | One polite region, only when the waiting count rises (not on the first value, not on a fall), at most once per second; one assertive "Not sent". | Spec 8.3 |
| Motion | The dialog fades in with the shared 120 ms token (instant under reduced motion); a row collapses at once (the spec's 80 ms height animation is not built: no layout property is animated, per `motion.css`). | The motion layer's own rule |
| Colour | Only theme variables through the token table (`digest-tokens.js`); no new FIXED value. Measured against the installed Visual Studio Code theme files (Dark Modern, Light Modern, 2026 Dark and Light): text 4.5:1 or more everywhere, recommended button 4.53:1 at the lowest (Dark Modern); the secondary button is transparent in the dark themes, so every button has a 1 px border. | Spec 8.4 |
| Settings | `familiar.digest.enabled` (default true) and `familiar.digest.answerMode` (`send` or `draft`, machine scope). Counts: 56 commands, 20 settings. | Q-D1, plan 3 |

**Interpretation to confirm.** An option that is not clickable (hidden characters) is never marked recommended, even when the assistant marked it (vectors: "an unclickable option is never marked recommended"); the spec says only that the first recommended option is marked.

**Undo.** `git revert` the digest-ui commits; the two settings and the Commands menu row go with them.

## D-9c. Approval cards for terminal sessions: environment plugin, read-only notice, no global write (2026-12-22, owner order, orchestrator decisions O-4a to O-4d)

**Owner order (2026-12-22, translated).** A write to the global settings file is allowed in principle, but it should be possible inside the extension, the way the vendor's extension does it. Spike: `docs/chat-panel/spikes/hook-in-extension.md`.

| Id | Decision |
|---|---|
| O-4a | Accepted: sessions started in a terminal that Visual Studio Code opens get the approval hook through `CLAUDE_CODE_PLUGIN_DIRS` (CLI 2.1.280 and later), set with the extension's environment variable collection. The plugin folder is `terminal-plugin` in the extension's own storage; nothing is written to `~/.claude/settings.json` or any file the user maintains. |
| O-4b | External terminals and the vendor's panel get a read-only card ("This request is waiting in the terminal where the session started"): the request is shown, nothing can be pressed, nothing is written. Reviewed again after a month. R5 (a write to the global settings file) is not built. |
| O-4c | Minimum CLI 2.1.280. An older CLI gets no variable and one note. Windows gets none either: the hook is not built there (security finding F-4). |
| O-4d | The setting `familiar.cards.terminalSessions` (machine scope, default off) and the first-run question (asked once, when the first panel tab opens) switch it on; it applies to new terminals only. The command **Familiar: Stop Approval Cards in Terminals** turns the setting off, clears the variable and removes the folder. |

**AR-1 exception.** The lint of the copy tables refuses every string that names the terminal as the place to answer. The R4 line names the terminal as where the request waits, so it is one separate key, `card.terminal.waiting`, listed as the only exception in `test/core/copy-lint.test.js`; the test fails for a second exception, for a changed text and for use of the key outside the read-only card.

**Acknowledgement (review F-10).** The hook of the terminal plugin is loaded by every `claude` run in an editor terminal, including scripts and `claude -p`. A window with no tab for the session cannot answer, and the CLI would have denied at once, so the plugin's hook carries an acknowledgement bound of 2 s (`TERMINAL_ACK_MS`, the last hook argument). The window that has a tab for the request's session writes a signed `ack/<id>` file when it draws the card (signature over `familiar-ack-v1`, the request id and the SHA-256 of the request bytes, so a forged ack, one for another request or other bytes, a decision signature and a link are all ignored); another window with no tab writes nothing. Without a valid ack within the bound the hook ends with no output (event reason `noack`) and removes its request, so the terminal or the `-p` default stays in charge. After an ack the wait is the usual 10 minutes. The bound is the only limit: a host that needs longer than 2 s to see the request loses the card for that request, and the terminal dialog answers it. Sessions Familiar starts itself keep the old behaviour (no bound, the hook waits for a window that returns), because they have no ack argument. A request that arrives while no tab exists (a closed tab, a reload) now falls open after 2 s for terminal sessions.

**What stays until a terminal restarts.** The collection is not persistent: it lives while the extension is active. Disabling or uninstalling the extension, turning the setting off or running the stop command removes the variable from terminals opened afterwards. A terminal that was open keeps its value until it is restarted; its sessions then load a plugin folder that may be gone, which the CLI reports as a non-blocking hook error, and the terminal dialog stays in charge. The same holds for a hostile repository whose `disableAllHooks` is true: the hook does not run and the terminal dialog stays.

**Not covered.** A session whose process was started outside an editor terminal, or by the vendor's panel (R4 only), a background job started with `/bg` from such a terminal (the variable is carried or not: not tested), and Windows.

**Undo.** `git revert` the B6 commits; for a user: the stop command.
**The popup's three views (2026-12-22, orchestrator decision A + B after the owner's eleven captures; contract section 19, LC-320 to LC-336).**

| Part | Decision | Why |
|---|---|---|
| Frame | 520 wide (the trace view 1000), top-anchored 8.3 under the header and growing down to a limit 8.3 above the bottom, radius 7, a 50 % black overlay over the whole panel. A panel narrower than 568: the dialog is the panel minus 16 (our rule, LC-333; the reference narrow state is not captured). | Sampled values of the captures. |
| List | Title and "{n} agents" subtitle; the main agent row (session name, "Main agent · model · tokens in context"); the agents as a tree (line at 21.8, a curved tick to each dot) on a 51 pitch with the status word and, at the right, the time over the tokens; a divider and "{n} background tasks" with the command as title and "shell". | LC-324 to LC-327. |
| Detail | A separate view with a back arrow: status, time and tokens; type, model and mode; the report clamped to five lines (Show more, Show as written); a collapsible Prompt; the number of tool calls; "Open transcript" pinned at the bottom. A command: the Output box (384 high, its end kept in view by `column-reverse`, no script or layout read) and Stop. The main agent: a summary. | LC-328 to LC-331. |
| Trace | "Open transcript" widens the dialog: the prompt clamped to three lines, the agent's tool calls drawn by the transcript's own group renderer (100 calls a page, "Show N earlier tool calls"), the report and its time; the footer button there is "Open in editor", which opens the agent's own `agent-*.jsonl` with `vscode.open` (streamed by the editor, no text copied into the extension; set read-only for the session when the editor has the command). | LC-332; the paging rule of `fix/no-limits`. |
| Stop | Disabled, with its reason and a link that opens the terminal, for an agent and for a background command. | The CLI has no per-agent or per-task stop outside its terminal screen (`claude stop` ends the whole job, killing every agent and command); our own fallback (FC-AGT-03 is class "ours", no owner decision covers it), kept disabled until a per-task stop is proven by the spike SPK-P4 (own haiku sessions, temporary HOME). Needed to enable it: a CLI verb or a documented key for one task (SPK-P4), then a write through the existing guarded input channel (never into a waiting session). |
| Colours | The sampled dark values are `FIXED` entries `agt-*` in `panel-tokens.js`, each with a theme variable as its fallback in `agents-tokens.js`. | Wave 3 colour rule. |

**Data behind the detail (verified against the real files of CLI 2.1.353, shapes only).**

| Field | Source | State |
|---|---|---|
| Status, time, tokens (finished) | final `<task-notification>` usage, else the launch or foreground result, else the agent's own file | exists; the running token figure is the context size of the agent's last reply (the CLI's total could not be reproduced) |
| Agent type, description | `subagent_type` and `description` of the call, `agent-*.meta.json` (`agentType`, `description`, `toolUseId`) | exists |
| Model | `message.model` of the agent's replies (the label drops the `claude-` prefix, as the composer's) | exists; absent for an agent that has not replied (left out with its dot) |
| Mode | "background" when the call had `run_in_background` | exists; the foreground word of the reference is not observed, so none is shown |
| Report | the agent's last text; shown once the agent is no longer running | exists |
| Prompt, tool calls | first user record, tool_use blocks and their results | exists |
| Main agent's model and tokens in context | the composer's session facts (`model`, `tokens.used`) | exists |
| Shell output | the task's `<id>.output` file (read-only, last 64 KiB, grows on request) | exists while the CLI keeps the file |
| Permission mode of an agent | not found in any sub-agent record | **missing**: would need the CLI to write it; shown nowhere |
| Stop for one task | none | **missing**, see Stop |

## D-clock. The cache clock stays visible while a reply runs (2026-12-22, owner rule: match the reference by default; reverses decision 13 of contract 0.4)

**Decision.** The footer shows the prompt-cache clock (round face glyph 16, minutes at 12 px in the muted colour, 13 before the mode glyph; LC-080, LC-253) while the agent works, as the reference does (captures S19, S20, S28 to S38). Orchestrator ruling on Q-22, option B.

**Why.** Decision 13 hid it during a turn because the request in flight restarts the cache; that was a design call of ours, not the owner's, and the standing rule is to match the reference first.

**How.** The panel no longer passes the working state to `cacheClock`, so a working session is read like an idle one: the latest real reply sets the lifetime and the minutes. `cacheClock` itself keeps its `sessionState: 'working'` branch, because the shared conformance corpus (also used by the mobile app) tests it. The per-record lifetime, the warm, cooling and cold states and the accessible names are unchanged. During a long turn the figure counts from the last written reply, so it can reach cooling or cold before the new reply is recorded; that is the reference's behaviour too **[UNVERIFIED]**. The clock text is still the first item to overflow into the menu at narrow widths (FC-CMP-11).

## D-W3-scroll-perf-threshold. The layouts-per-frame limit of the scroll-perf test goes from 3 to 4 (2026-12-22)

**Decision.** `test/page/scroll-perf.test.js` allows 4 layouts per frame (was 3). Decided by the orchestrator on 2026-12-22 on the wave3-int integrator's flag, under the rule that a check must measure what it was meant to measure.

**Why.** The measured count is 2.6 to 3.2 layouts per frame with the late-picture fix and 2.9 to 3.5 without it, so the count cannot tell a fixed build from a broken one; the old limit sat at the measured value and flaked under load. The metrics that do discriminate (rows reinserted, main-thread ms per frame) keep their limits. The product fix is real: the list's ResizeObserver watches the border box, so the correction runs before paint, and a new test (a real image decoded late above the view, 12 runs on a 4x slowed CPU) fails when the correction is removed. `scroll-anchor.test.js` ran 15 of 15 consecutive times without a failure. Data: the comment in the test.

**Undo.** Set the limit back to 3 in `scroll-perf.test.js`; expect load flakes.

## D-9c. Both approval settings default on in the development line (2026-12-22, owner order)

**Decision.** `familiar.cards.keyAnswers` and `familiar.cards.terminalSessions` have `"default": true` (machine scope stays). The terminal setting's first-run question (O-4d) became one information notice, shown once per profile. The key route is as built and reviewed: closed key table, identity from the job-file `needs` line (one-line Bash, Read, WebFetch), CLI 2.1.348 up to below 2.2.0, fail closed.

**Why.** The owner is the risk owner and accepted the dogfood period that the independent review required for default-on ("then fix it", after being told the approvals icon would often read "not watched").

**Guard.** `tools/release/key-route-approval.js` (run by `npm run preflight`) fails a release while `familiar.cards.keyAnswers` defaults to true unless `docs/security/key-route-release-approval.md` exists with `Approved: YYYY-MM-DD`, `Owner: <name>`, `Commit: <sha>`, `CLI range: <from> to <below>` and the review's conditions: B5 dialog signatures, a real-CLI contract test per CLI release, the dogfood result; it must also name `familiar.cards.terminalSessions` while that defaults to true. That file is the owner's to write at release time. The notice of the terminal setting uses its own stored key (`familiar.terminalCards.informed`), so a profile that clicked Not Now to the old question is told too.

**How (revised 2026-12-22, orchestrator follow-up after the mobile team's false-cold finding).** A turn's request records are written only when each request ends (p99 about 55 s), so counting from the last record during a turn could show a false cooling or cold, and the reference shows the full lifetime while working (for example "59m"). Rule: while a turn works, the clock shows the full lifetime of the last record's TTL, state warm, never cooling or cold (the turn's own requests keep refreshing the cache); between turns and when the turn ends it counts down from the last real reply (which is the last request of the turn) as before; an unknown TTL uses the default of five minutes; where there is nothing to show (no counting reply, no cache tokens, a compaction) it stays hidden. A failed or stopped turn leaves its error reply out, so the count falls back to the last real reply. Implemented as `workingClock` in `src/core/cache-clock.js`, a separate function the shared corpus does not pin, called from `composer-session.js` while the session works. `cacheClock` is unchanged: it still hides the clock for `sessionState: 'working'`, because the 76-case corpus pins that and the mobile app uses the same corpus. Warm, cooling and cold, the accessible names and the narrow overflow order (FC-CMP-11) are unchanged.

**Gate hardening (review round 10).** The default is read from `contributes.configuration` as an object or an array and from `contributes.configurationDefaults`; the approval file is read as plain lines (a comment or a code fence is not an approval); its `CLI range` must equal the key table's gate (`2.1.348 to 2.2.0`, from `waiting-hint.js`); its `Commit` must be an ancestor of HEAD with the key-route files unchanged since (git, a warning when git is missing). The terminal notice is shown by `TerminalEnv`'s `beforeApply`, right before the variable is first applied (activation, or when the key arrives), so no terminal carries it before the user was told.

**Guard.** `tools/release/key-route-approval.js` (run by `npm run preflight`) fails a release while `familiar.cards.keyAnswers` defaults to true unless `docs/security/key-route-release-approval.md` exists with `Approved: YYYY-MM-DD`, `Owner: <name>` and the review's conditions: B5 dialog signatures, a real-CLI contract test per CLI release, the dogfood result. That file is the owner's to write at release time. The terminal default is a note only.

## D-9d. No key without the dialog on the screen (2026-12-23, condition B5 of the security review)

**Decision.** Right before a key, Familiar reads the session's screen through a second, read-only `claude attach` at the terminal's current size and requires the bottom of the screen to be the dialog of the one unresolved call: its title, command or target, question, option numbers and footer (`src/core/dialog-signatures.js`). It applies to every key, Esc included. The versions listed there are those the real-CLI contract test passed on (`node tools/release/dialog-contract.js`, recorded in `tools/release/dialog-contract.json`); the release preflight requires that record, made with the present code, while `familiar.cards.keyAnswers` defaults to true.

**Consequences.** A new CLI release turns the card buttons into Open terminal until it is driven and listed. Cards of MCP and other tools, which could be denied before, now offer Open terminal only.

## D-W3-no-previous-design. The "Use the previous design" row of the command menu is removed (2026-12-22, owner rule: every row must work)

**Decision.** The Settings section of the command menu has two rows, Extension settings and Focus view. The row "Use the previous design" (FC-MNU-02, copy `menu.oldLook`) is gone from the menu table, the copy table and the host. Decided by the orchestrator on 2026-12-22 on the frontend engineer's flag, under the owner's rule that a row must work. Focus view (FC-TRN-10) never hides tool calls, thoughts or thinking (owner, 2026-12-22): it collapses every tool-call group and row to its header line, new ones arrive closed (a running group too), each still opens, and turning it off restores what was open or closed before.

**Why.** The reference offers a switch back to an old look. Familiar has no earlier design to switch to, so the row could only be a placeholder or open an unrelated setting (`familiar.officialPanel.enabled`, tried and dropped).

**Contract.** FC-MNU-02 loses the row and the total drops by one (34 rows in Familiar after the 0.4 count of 35 less this one); `spec-diff3` updates the contract rows on `docs/chat-panel-plan`.

**Undo.** Restore the row `{ id: 'oldLook', ... action: { host: 'oldLook' } }` in `src/core/composer-menu.js`, its two copy keys and the host action, once there is a previous design.

## D-approvals-icon. The approvals state moves from a strip above the composer to a header button (2026-12-22, owner order, `feat/approvals-icon`)

The owner asked why "Approvals appear here once you allow Familiar to watch this session" was still above the composer and asked for the information next to the bookmark icon.

- **Removed:** the notice `hookoff` (copy key `card.notice.hookoff`, its tests); the card region notice has only `none` and `bypass` left. The read-only terminal card (R4) stays: it is a real card about a real request.
- **Button** `#approvals`, between the diff pill and the bookmark (our own, like add-folder). Placed there because the vendor buttons are anchored to the column's right edge: bookmark, history and new chat keep their centres and the 30 pitch; only the pill (and add-folder with it) moves 30 px left. The other option, left of add-folder, is not "next to the bookmark" and would leave the pill between.
- **Contract rows to change** (spec side): LC-020 "Left to right: bookmark, history, new chat" is unchanged for the vendor buttons. LC-150 and LC-246 become: from the left add-folder, diff pill, approvals (ours), bookmark, history, new chat; pill right edge to the approvals centre 18, approvals to bookmark 30 (was pill right edge to bookmark centre 18); with the pill hidden add-folder, approvals and bookmark are on the 30 pitch. The focus order follows.
- **States** (one source, `src/core/approvals.js`; the tab badge's `cards` source uses the same `needsYou`/`pendingCount`): watching (shield with a check, no dot), not watching (shield with a slash, warning dot 6), a request waits (amber card-accent dot 8, glyph by whether the session is watched). Name and tooltip say it in words. Unseen until the host sends `card.approvals` (no claim on a guess).
- **Popover** (lazy, History surface): what the session is, why (hook active; started where Familiar cannot reach; CLI older than 2.1.280 or Windows; the terminal setting off), and the key route line when `familiar.cards.keyAnswers` is off. Buttons only for a setting that is off: "Turn on for terminals" (runs the first-run consent question with its exact text; writes only on Turn On) and "Open settings" (filtered to `familiar.cards`). Never more than two, never a hidden write.
- **Real time:** `card.approvals` is sent on ready, on every card change, on covered/mode changes, on a change of the terminal state and of the two settings; no polling.
- **Fail closed (round 10, F-12; `fix/approvals-button-safe`):** "watching" needs the hook armed for the session (a settings file that names this window's signing key and the shared spool folder, or the user-scope hook), a signing key in this window and a running spool; otherwise the state is "not watching" with route `nokey` or `nospool` (words in the popover, no button). A waiting request still shows as pending; bypass keeps its own words. A start or restart of the spool and a key that arrives late recompute every tab at once. The terminal route never gives "watching" by itself: only a hook file or the user-scope hook does. "Turn on for terminals" asks the O-4d consent text (kept in `terminal-cards.js`) for a user who turned the setting off.

## Mermaid chart colours (2026-12-22, owner: "fix your Mermaid colouring to be like this", the vendor's gantt)

| Part | Decision | Why |
|---|---|---|
| Palette | One palette for every diagram type: neutral nodes and edges (`dg-node-*`, `dg-line`), an accent family (bar and series fills from `#2D455F`, emphasis border `#57A3F8`) and a coral (`#EF8773`) for today and critical items; text `#BFBFBF`, grid `#262729`, axis `#9D9D9E`. Gantt values are measured (spec-diff3, LC-370 to LC-379); active, done and critical bars and the series of pie, timeline, git graph, quadrant, journey and xy chart are ours (dark, mixes of the accent and coral that keep 4.5:1 text). | Owner request |
| Function | `diagram-theme.js` `libraryOptions(read, dark)` is the one place: theme variables (gantt, pie, scale, git, journey, quadrant, state, class, ER, requirement, packet, xy chart), a short style text (grid, axis, bar borders, per-state bar text, journey dots, ER marks) and the layout. The tokens are read from the computed style, so the page's cache key changes with the theme and a theme change draws again (tested). | The drawing is an `<img>`: colours are baked in at render time |
| Text | Text on a bar, slice or section is `dg-text-light` or `dg-text-dark`, whichever reads better on the resolved fill (`diagram-colour.js`); 4.5:1 is tested for every series, bar state and scale in the dark and light kinds. The light kind has its own fixed fills (dark steel blue with white text) so contrast does not depend on the theme's mid-tones. | A theme variable can be any colour |
| Types | The full `mermaid` 12.4.1 (since 2026-12-23, `docs/dependencies-transcript.md` DR-4) draws every diagram type it detects, mindmap and architecture included. The types that keep fixed colours of their own get the tokens in `renderers/mermaid/theme.js`; sankey, C4 boxes, event modelling boxes and architecture icon tiles keep the library's palette. | Measured by `test/page/diagram-types.test.js` |


## D-todo-header. The task list moves from a dock above the composer to a header button with a popover (2026-12-22, owner order, `feat/todo-header`)

**Decision.** The pinned "Task list" dock above the composer (`feat/ui-todo`, decided by the builder as an interim design) is removed. The task list is a checklist icon button in the header, between the context text and the add-folder button (order: title, context text, task list, add folder, pill, bookmark, history, new chat), shown only while the session has a list. Hover shows a text summary (the tooltip, "Task list: 3 of 7 done. Now: Fixing the footer"); a click opens a popover under the button.

| Part | Rule |
|---|---|
| Button | Our own checklist glyph (`checklist`, stroke), 16 in the 28 box, the header hover; a 6 px mark on its top right corner: the activity colour while a task runs, the done green when all are done, none otherwise. The tooltip and `aria-label` say the same in words, so colour is never the only signal |
| Tooltip | Text only, through the existing tooltip mechanism (`title`); the running task in its present-tense form, "Next:" when none runs, "all N done" when every task is done; the task name is cut at 80 characters in the tooltip only |
| Popover | Built on first open, `role="dialog"` named "Task list", anchored under the button with its right edge on the button's right edge when it fits, clamped 8 px inside the panel, 362 wide at most (the Bookmarks pane's width) and never wider than the panel minus 16 (304 at 320), at most 60 % of the panel high with an inner scroll; the History popover's surface, border, radius and shadow; no backdrop |
| Content | Title and count, then the tasks (hollow ring waiting, activity ring running in its present-tense form, green check done with muted strikethrough); rows are drawn 100 at a time with "Show N more" (a rendering cost limit; every task is reachable) |
| Live | The host's `transcript.todos` message updates an open popover in place: rows are patched, never rebuilt, so the focused row keeps the focus; a task that becomes the running one is announced politely |
| Keyboard | Focus goes to the running task (else the first); Up, Down, Home and End move between rows; Escape closes and returns focus to the button; a click outside closes without taking focus; focus leaving the popover closes it |
| Narrow | The icon never hides (it is an action without text); at 480 px and below the context text is hidden by its owner (`feat/header-context`); the title truncates before any button |

**Why.** Owner order of 2026-12-22: the todo belongs in the header next to the context window and add-folder button, with a summary on hover and a popup on click like the Agents modal, but anchored. The dock took vertical space in the dock that the composer, cards and the Needs you bar compete for; the dock floor (heading line) is gone from the dock height rule.

**Removed with the dock.** The `.tx-todo` region and its CSS, the `tx-todo-head` and `tx-todo-max` tokens, the dock-floor term for the task list in `.dock`'s max-height and its test terms. The "Task list" rows in the transcript (kind `todo`) stay. FC-TRN-10 (focus view keeps the to-do list visible) holds because the button is in the header.

**Alternatives declined.** Keep both the dock and the button (two surfaces for one list); a centred modal like Agents (the owner asked for an anchored popup); a custom hover card (the owner asked for the existing tooltip).

## D-W3-cli-capabilities. Models, versions, effort levels, switches and commands come from the installed CLI; the catalogue is a seed (2026-12-22, owner order)

**Decision.** The owner's order: "I don't care whether a model or version is new or taken down by Anthropic: you must always be able to adjust without coding again, including the capabilities of all the composer features." `src/core/cli-capabilities.js` asks the installed CLI (Agent SDK control protocol, `initialize` and `set_model`, https://code.claude.com/docs/en/agent-sdk/typescript.md, read 2026-12-22) and the picker, the effort slider, the Ultracode, Fast mode and flagged-message switches and the `/` menu follow that snapshot. `src/core/models.js` is only the seed: prices for a version the CLI did not describe, and the whole picker when the CLI cannot be asked.

**Evidence (CLI 2.1.348, temporary HOME, 2026-12-22).** `initialize` answers in 85 to 160 ms with `models` (one row per family alias: value, resolvedModel, displayName, description with price, supportedEffortLevels, supportsFastMode), `commands` (48, with argument hints), `output_style`, `fast_mode_state`, the CLI version; no model turn, no transcript or job file (only the CLI's own plugin-store file changed). Versions are not listed: a candidate id is confirmed with `set_model`, which the CLI checks against the API ("not available on any account" for an id that does not exist; about 1 s for an id that does, 3 s for one that does not, one at a time). Without credentials `initialize` still answers and `set_model` says it cannot validate: that proves nothing and the id is left out. The owner's own account reports `/model sonnet5.6` as not found and `/model sonnet` as 5.5, which is why a seed version is never offered unless the CLI confirmed it.

**Safety.** The CLI runs in `<globalStorage>/cli-discovery` (owner decision 2026-12-22, after the security finding on `os.tmpdir()`): created once with mode 0700, checked before every run (not a link, ours, closed to others, no `.claude`, `CLAUDE.md`, `.mcp.json`; no parent up to the home folder holds one that others can write), kept empty, never repaired. Flags: `--safe-mode --setting-sources user --strict-mcp-config --mcp-config {"mcpServers":{}} --tools ""` (`claude --help`, read 2026-12-22); project, plugin and user custom commands are therefore not in the snapshot and still come from the session's own command list. Nothing secret is cached: a label and a hash of the account.

**Not from the CLI.** The permission modes the footer picker offers: the control answer only names the current mode, so the list stays ours (the confirmation rule of decision 25 holds). The Focus view is the panel's own switch.

**Undo.** Do not construct the `CapabilityService` in `panel.js`: the seed catalogue answers as before.

**How (revised 2026-12-22, orchestrator follow-up after the mobile team's false-cold finding).** A turn's request records are written only when each request ends (p99 about 55 s), so counting from the last record during a turn could show a false cooling or cold, and the reference shows the full lifetime while working (for example "59m"). Rule: while a turn works, the clock shows the full lifetime of the last record's TTL, state warm, never cooling or cold (the turn's own requests keep refreshing the cache); between turns and when the turn ends it counts down from the last real reply (which is the last request of the turn) as before; an unknown TTL uses the default of five minutes; where there is nothing to show (no counting reply, no cache tokens, a compaction) it stays hidden. A failed or stopped turn leaves its error reply out, so the count falls back to the last real reply. Implemented as `workingClock(records, now, { working, hostOffsetMs })` in `src/core/cache-clock.js` (the mobile corpus area `workingClock`, 84 cases, all agree; provisional sha, the adapter mapping waits for the final one), called from `composer-session.js`. `working` counts only as JSON `true`; not working is exactly `cacheClock` with the host offset; while working `now` and the offset are not read and a real reply needs no timestamp (a full lifetime has no age; corpus case 8). `cacheClock` is unchanged: it still hides the clock for `sessionState: 'working'`, because the 76-case corpus pins that and the mobile app uses the same corpus. Warm, cooling and cold, the accessible names and the narrow overflow order (FC-CMP-11) are unchanged.

## D-W3-queue-items. Familiar holds the queue: one item per message, each with send now, edit and remove (2026-12-22, owner order, `feat/queue-items`)

**Decision.** While a session works, a message is not written into the CLI. `src/vscode/panel-queue.js` holds it as its own item (`src/core/send-queue.js`), keeps the queue in the editor's saved state (`familiar.sendQueue`, by session id), and the page (`src/webview/queue.js`) draws one dashed item per message right above the box: the word "Queued" at rest, three icon buttons on hover or focus (remove, edit, send now), measured in contract rows LC-390 to LC-396. When the turn ends the first item goes out through the normal send path, the next after the next turn (a hold of 8 s covers the moment before the new turn shows as working). A session that waits for an answer, or a panel that is read-only, is never written to, so its items wait.

**Per item.** Send now writes that item as typed (the CLI queues it into the current turn by its own rules) and the others keep their order. Edit opens the panel's dialog shell with the text and the names of the files; Save keeps the position; Esc and Cancel change nothing; the text never goes into the box. Remove asks nothing and shows "Removed · Undo" for 5 s; the host keeps the item for 30 s so Undo puts it back in place.

**Removed.** The shared "Send now · Edit" bar, the CLI take-back (Up key frame, Ctrl+U and Backspace clearing) and the send-now chord (Ctrl+X Ctrl+S). Ctrl+Enter (Cmd+Enter on macOS) stays: it sends the typed text to the CLI at once, or the first held item when the box is empty. Nothing is written that the user did not choose. Commands (a text starting with `/`) are not held: the CLI runs them as typed.

**Reason it is Familiar's.** The CLI offers only "send all now" and "take all back"; exact per-item handling needs the queue on our side.

**Limits kept.** The hold decision reads the footer facts, never a fresh listing (a CLI that hangs must not hold a message back); a turn that began after the last read is written as typed and the CLI queues it itself, which shows as a normal Queued bubble. Files of a removed item are deleted when it falls out of the undo list; those of a panel that closes stay until the attachment sweep.

**Undo.** Revert `feat/queue-items`: the page goes back to bubbles with the CLI's own queue.
## D-W3-fast-mode-addition. Fast mode is our addition to the Model section (2026-12-22, orchestrator on spec-diff3's N-102)

**Decision.** The reference's Model section has Switch model, Effort, Ultracode and the flagged-message switch. The row "Fast mode" (it types `/fast`, which opens a terminal dialog) is ours. It is shown only when the CLI capability snapshot lists `/fast` and the current model supports fast mode; it is disabled with the reason when the account cannot use it, and absent when there is no snapshot. Code: `gate()` in `src/core/composer-menu.js`, `togglesOf()` in `src/core/cli-capabilities.js`.

**Why.** The reference does not show the row, and a row for something the CLI or the account does not offer would be a placeholder.

**Undo.** Delete the `fast` row from `ROWS.model` in `src/core/composer-menu.js`.

## D-ttl. The footer clock opens a cache lifetime popover; the choice is the CLI's `promptCacheTtl` setting (owner request 2026-12-22, "make this editable")

**Decision.** Clicking the clock (or Enter on it) opens a popover under it: the lifetime now (from the last reply's usage fields), the two lifetimes the CLI accepts, "5 minutes" and "1 hour", each with its cost line, and the scope. Choosing one writes `promptCacheTtl` to the CLI's user settings file (`<config folder>/settings.json`) with the hardened writer `src/core/claude-settings.js` (atomic write, backup once as `settings.json.familiar-bak`, other keys kept, a file that is not plain JSON or a link outside the config folder refused, no write when unchanged). Nothing is typed into the session. The footer follows the new lifetime when the next request's record shows it.

**Spike (2026-12-22, scratch session `famspike-ttl-1`, haiku, in `.cache/20261222_ttl-spike/`, CLI 2.1.348; transcript copy `spike-transcript.jsonl`).** One background session, prompts sent through `claude attach`; between prompts a project-local `.claude/settings.local.json` in the scratch folder was written or removed (no global file touched; a temporary HOME was not used because the CLI needs the account's sign-in, a scratch project folder gives the same isolation for settings).

| Turn | Settings file before the prompt | `ephemeral_5m` / `ephemeral_1h` written, `promptCacheRequested` |
|---|---|---|
| 1 | none | 0 / 50,619, `1h` (account default: subscription within plan usage) |
| 2 | none | 0 / 6,725, `1h` |
| 3 | `{"promptCacheTtl":"5m"}` written while the session ran | 43 / 0, `5m`; cache read 57,342 (the old entry was still read) |
| 4 | `{"promptCacheTtl":"1h"}` | 0 / 85, `1h` |
| 5 | file removed | 0 / 43, `1h` (default again) |

So an edit to the setting applies to a running session from its next request, with no restart. A resumed session earlier did not inherit `--settings` (spike SPK-cache), and a process environment variable passed to `claude --bg` had no effect there; the settings file is the route.

**Documented route** (https://code.claude.com/docs/en/prompt-caching.md and https://code.claude.com/docs/en/settings-reference.md, read 2026-12-22): `promptCacheTtl` is a string, `"5m"` or `"1h"`, accepted in any settings file, CLI 2.1.242 or later; it covers the main conversation only (`subagentPromptCacheTtl` covers helpers, forks and compaction, which default to 5 minutes). Default: 1 hour on a subscription within plan usage; 5 minutes with usage credits, an API key or a cloud provider. Precedence: `FORCE_PROMPT_CACHING_5M` first, then `CLAUDE_CODE_PROMPT_CACHE_TTL`, then the setting, last `ENABLE_PROMPT_CACHING_1H`. No slash command sets it (`/config` lists a short set of options, not this key).
**Cost** (https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-22): a 5-minute cache write costs 1.25 times the base input price, a 1-hour write 2 times; a read costs 0.025 to 0.1 times and refreshes the entry; the one-hour lifetime pays off after two reads.

**Rules.** The choices are not offered (read-only popover with one honest line) when the CLI is older than 2.1.242 or unreadable, or when the extension host's environment has `FORCE_PROMPT_CACHING_5M` or `CLAUDE_CODE_PROMPT_CACHE_TTL` (they outrank the setting). The write is to the user file only, so it applies to every session on this computer; a project file that sets the key still wins (the transcript's usage shows the lifetime actually in force, and the clock follows it). The popover says it applies "from the next request", as proven above.

## D-digest-header. The Decisions entry moves to the header, the dialog becomes a popover (wave 3, 2026-12-22, owner request, `feat/digest-header`)

**Decision.** The footer chip is removed. A Decisions icon button (own fork glyph `decisions` in `panel-icons.js`) sits in the header immediately right of the approvals shield: order `title, context text, todo, pill, add folder, approvals, decisions, bookmark, history, new chat`. It is hidden until the host counts a waiting question or an unseen decision, takes no slot while hidden (the approvals rule) and keeps the 30 pitch otherwise; a number badge shows the waiting count; its name and tooltip read "Decisions: 2 waiting · 58 decided". The dialog is a popover under the button like the task list's: absolute in the header, right edge on the button when it fits, clamped inside the panel with an 8 px margin, at most 70 % of the panel high with an inner scroll, 520 wide (narrower than the panel minus 16). It is not a modal: nothing is made inert, Esc and the close cross return the focus to the button, a press outside or Tab out closes it. The Commands menu row opens it too (anchored to the header when the button is hidden).

| Row part | Decision |
|---|---|
| Meta line | `#92 · 15 hr. ago · Read from text` muted, the tag as plain muted text (no pill); Undo and Seen as small text buttons at its right, shown on hover, on focus within and always on touch (always for the focused row) |
| Text | Inline Markdown through the panel's own renderer (a closed list of tags: bold, code chips, inert links that the host opens, no images, raw HTML as literal text); hidden characters are spelled `U+XXXX`; clamped to 3 lines with Show more inside the clamp (a measured pass hides it when nothing is cut) |
| Decision details | One muted line `choice · evidence` |
| Questions | Meta line, text, option buttons with the Sends line on the same line; nothing reserved below |
| Focus | The row that takes the focus on open draws no ring until a key is used |

**Undo.** `git revert` the commit "Digest: header button and anchored popover, compact rows"; the footer chip and the modal return.

## D-compaction. Auto-compact on "Prompt is too long", a wavy Compacted divider, Compact now beside the figures (owner requests 2026-12-22)

Spike and evidence: `docs/chat-panel/spikes/compaction.md`.

**Auto-compact.** `src/core/auto-compact.js` is a pure state machine the host drives on every transcript read. A "Prompt is too long" error record (`type: assistant`, `isApiErrorMessage: true`, text beginning `Prompt is too long`) the CLI did not answer within about 2 s makes Familiar send `/compact` once through the input channel and queue the failed message again as a visible queued item (text only; a message with an image or a command is not re-queued). Rules: one error, one compaction (the handled key is kept, no loop); a compact boundary after the error (the CLI's own retry, which the docs say it does when its auto-compact is on) means Familiar adds nothing; `Prompt is too long · automatic compaction failed` or `single exchange` means a compaction would fail the same way, so only the failure is reported, once, with a Compact now retry; a compaction ends on a boundary newer than the one before the send, and ends as a failure when the session is idle for 2 s with no boundary or the error comes back. Setting `familiar.autoCompact` (machine scope, default true) turns it off. The owner's own `autoCompactEnabled` is false in the CLI settings, which is why the error stays visible for them.

**Limits of the automatic send (approved as a narrow exception to the no-injected-prompt rule, 2026-12-22).** Only `/compact` and text the user typed are sent. (1) The error must still be the last word of the conversation: a later user record or real reply makes it history, so opening an old session sends nothing. (2) Once per error across tabs, reloads and windows: a claim file per error in the extension's global storage (`auto-compact/`, created with `wx`; `src/core/auto-compact-claims.js`; no message text) is taken before sending. (3) The compaction is labelled "Auto-compacted" although the CLI records the typed command as manual: the claim keeps the boundary's uuid and the page is told. (4) Re-queued text must be typed: not from the harness, the system, another agent or a hook, and not opening with a tag (so a message that starts with pasted-content markup is not re-queued either); it is sent whole, with no editor mention added. A failed compaction is not retried by itself.

**Compact now never blocks.** A running turn no longer disables it: the host puts `/compact` in the queue as a visible item (`input.pending`, state queued, the same client id the delivery follows) and it runs when the turn ends. The menu row says "Queued: runs when the turn ends". Only an ended or read-only session disables it.

**The divider.** Every compact boundary, live and in history, draws a wavy 1 px rule (inline SVG, the description colour at 0.5 opacity, both tokens in `panel-tokens.js`) either side of "Compacted · 97% of 1M context · 14:32" ("Auto-compacted" for trigger `auto`; "Compacted · 14:32" without `preTokens`; "Compacted" without a time). The summary stays folded under the label. The percentage is `preTokens` over the session's window, rounded; the boundary record states no window and the capability snapshot has none per model, so the window follows the context ring (200k, or 1M when the session is on the large window or the figure does not fit): **the model at the time is not in the record** and a session that changed window since is approximated. The tooltip has the full `YYYY-MM-DD HH:mm +07:00 (UTC time)` and the token figures before and after. This amends FC-TRN-23 (a plain rule): owner request, our own design, no parity claim; the wavy end-of-session rule (FC-TRN-15) differs by its words, its time and its position.

**While it runs.** The transcript shows a "Compacting conversation…" row with a sliding wavy line (the CLI's own wording, spike section 2); the context ring appears even below its threshold and turns; reduced motion stops both (the durations are tokens and go to zero). The footer fact `compacting` is true from the host's send until the boundary, so a compaction the CLI starts by itself cannot be shown before its boundary (no record exists at its start).

**After an automatic compaction.** The failed message is not written into the CLI: it is held at the front of the queue (send now, edit, remove) before `/compact` is typed, and goes out when the compaction's boundary shows. A compaction that fails leaves it held: sending it by itself would fail again and compact again. `/compact` itself is typed as before.

## D-W3-queue-bottom. Held messages are the last content of the chat; nothing written is dropped before it is seen (2026-12-22, owner order, `fix/queue-actions`)

**Placement (replaces "right above the box").** Delivered messages and replies, then the working line (elapsed time and the output tokens of the turn), then the held items, then the composer. The items are inside the transcript's scroller: they scroll with it and cover nothing. A view at the end stays there when an item is added; a reader who scrolled up is not moved. A sent item leaves the bottom and rises into its place as a user bubble above the working line (no motion under reduced motion).

**Release.** A held item goes out when the turn ends. A turn has ended when the job's `state` is no longer `working`, even while `status` stays `busy` for background tasks and agents (CLI 2.1.348).

**Never lost.** A written message stays in saved state until the transcript shows it. One that is not sent, or not matched once the session is idle, comes back as a held item marked "Not confirmed": it has send now, edit and remove, and is never sent by itself. A bubble the CLI already holds reads "Sent, waiting for the agent" and has no actions.

**Undo.** Revert `fix/queue-actions`.


## D-compact-trigger. Compacting is reachable at any usage (owner report on build 807e550, 2026-12-22)

**Report.** "trigger compaction tidak ada". **Cause.** The only visible trigger was the context ring, hidden below `familiar.contextRing.threshold` (50 %), whose popover holds Compact now; the header figure was not clickable; the three-dot menu had no compact item. The command menu ("/", Session section) did have "Compact conversation", two clicks deep. **Now.** Three-dot menu: Compact Conversation (off, with its reason, for a session that is not a running background job). The header context figure is a button that opens the popover (it is hidden at 480 px and narrower, where the menu item remains). A "Prompt is too long" row has Compact now, so an error Familiar does not answer (setting off, another window already answered it, an older error) has its action beside it. A blocked Compact now shows a note instead of doing nothing.

## D-context-pie. The context ring is a purple pie, shown at every level (2026-12-23, owner, `fix/context-pie`)

**Decision.** An outer arc and a translucent wedge (opacity 0.4), both clockwise from 12 o'clock to the exact share of the context in use, over a track at opacity 0.2; same size and hit target. Purple (the idle colour of `docs/status-icons.md`, fixed in dark, light and both high-contrast kinds) at every level: no orange or red on the ring or the popover bar (owner, 2026-12-23, superseding the tones of FC-CMP-14). From 80 % and 95 % the warning is words in the tooltip and the popover. `familiar.contextRing.threshold` defaults to 0 (was 50): a default, so a minor change (`docs/stability.md`).

**Undo.** Revert `fix/context-pie-2` and `fix/context-pie`.

## D-inline-code-size. Inline code is fitted smaller than the body text (2026-12-22, owner, `fix/inline-code-size`)

**Decision.** Inline code gets an x-height of 0.92 of the body text's, at most 0.92em, measured at run time against the editor's font (`src/webview/code-size.js`). The size is in em, so headings, popovers and notes follow. The chip has a line of 1, no vertical padding, 2 px at the sides and a 1 px border: it stays within the text box of its line. The rule applies to `code.inline` in every surface and to the file name of a card title. Block, diff and shell code are unchanged. This replaces the "inline code in running text 13 px" part of the Code size row.

**Why.** An equal x-height still read as larger: a monospace face is wider and has taller ascenders, and the chip box was taller than the text box. The decisions popover and cards did not match the old `.md` selector and drew code at 100 % of their text.

**Undo.** Revert `fix/inline-code-size`.

## D-history-chat. History lists this chat's messages; sessions move to the sidebar and a quick pick (2026-12-22)
- Owner request: "history ini kamu ganti aja menjadi history user chat, tapi saat search dia bisa cari ai chat gitu. saat di klik dia akan scroll to chat". The header's History popover no longer lists sessions (D-14 is superseded for the list; its anchor, widths and combobox keys stay).
- **List.** No query: the user's own messages (prompts and typed slash commands), newest first, the first line, a picture marker, the time at the right (HH:mm today, else 5m, 3h, 2d; tooltip `YYYY-MM-DD HH:mm +07:00` in local time). A query: user messages and assistant reply text (never thinking, tool calls or results, meta, compaction summaries or notices), every word must be in the message, case and accents ignored (NFKD, marks U+0300-U+036F removed, same length so offsets carry over), a snippet around the first hit with the hits marked as `<mark>` built from ranges (no markup from the transcript).
- **Index** (`src/core/chat-index.js`, `chat-text.js`, `chat-read.js`, `chat-fold.js`): in the extension host, one per panel, built from the tail backwards in batches and kept current by the transcript's own updates; it stores entry index, uuid, role, time, NFC text and its fold, a picture count. A record is read through a filter that drops every run of 2,048 or more base64 characters, so a picture line of many MiB is never held (at most one 256 KiB chunk at a time). Time O(bytes read) to build, O(L) per query, spread over 8 ms slices; space O(L) for the text and its fold (two copies, the price of showing the text as written and matching without accents). No cap on rows: the page asks for pages of 100 when the end of its list is scrolled near.
- **Jump.** `history.choose { i }` (the entry index the row was shown under, checked against the host's index) answers `transcript.reveal { epoch, item, terms }`. The page scrolls the virtual list to the entry (the height table covers every entry, so a message above a compaction divider is reachable), keeps it clear of the pinned bar, flashes it for 1.5 s (a still tint under `prefers-reduced-motion`) and marks the words with the CSS Custom Highlight API.
- **Sessions.** Switching, renaming, archiving and deleting stay in the sidebar (its context menus) and in the new command `familiar.switchSession` ("Familiar: Switch Session…", `src/vscode/session-picker.js`), whose rows have Rename, Archive (background sessions) and Delete (sessions no chat tab holds) buttons that run the sidebar's commands.
- **Up-arrow recall** (`media/panel/composer-recall.js`, host side in `panel-chat.js`): the page holds the latest 100 of the chat's own messages and asks for older pages before the walk reaches the end; the host sends the changed tail live.

## Status bullets, owner-final (2026-12-22)

**Owner-final: changing it needs the owner.** The owner's sheet supersedes the bullet rule of 2026-12-19 and D3 of 2026-12-21. Colour is the state (idle purple, running orange, needs input yellow, done green, killed red, archived grey), shape is where the folder lies (open folder, below one, elsewhere) and whether the conversation was forked (`forkedFrom` in its transcript, or an unmarked copy of an older one). The pending permission, question and plan cards and the approvals button's pending dot are the same needs-input yellow, and the status sort orders by these six states. "In Claude Code panel" keeps its state key and words but has no colour of its own. Blue is used by one status mark only: the dot on the icon of a Familiar panel tab whose session needs input. The full matrix, the colour values and the rules are in [status-icons.md](status-icons.md).

## D-agents-compact. The Agents window is one line per row, counts what runs, and says state by colour (2026-12-22, owner, `fix/agents-compact`)

**Decision.** Replaces the two-line rows of the list below. One line per row (28 px), the name ellipsised with the whole text in the tooltip. No state word on screen: the mark has the owner-locked status colour of [status-icons.md](status-icons.md) (running orange, needs input yellow, done green, failed or stopped red, idle purple, no result grey); the word stays in the tooltip and the spoken name. A background command has a shell icon before its title. Finished agents and tasks are folded behind "{n} finished".

**What "running" means, for the composer chips and this window** (CLI 2.1.348, checked against the live processes of one session): a background command is one the transcript of the session or of any of its sub-agents launched (asked for, moved to the background later, or a Monitor), in the current process, with no `<task-notification>`, no successful `TaskStop`, and whose agent was not stopped or failed. A non-zero exit is "failed" because the CLI reports it so; the tooltip gives the exit code.

**Known limit.** A command that dies without any of these records stays "running" (the files hold no other sign).

**The hand-off guard** (`core/tasks.js`, rules in `core/work-scan.js`) counts the same way: sub-agents' commands, `TaskStop`, Monitor, and nothing of an agent that was stopped or failed. It fails closed: a sub-agent file it cannot read makes the count unknown. It reads every file whole (a shell can run for hours), once and then only what was added, asynchronously; the first check of a very large session takes a few seconds.

## D-agents-modal. The Agents window is centred and bounded (2026-12-23, owner, `fix/agents-modal`)

**Decision.** Replaces the top-anchored frame of the measured reference (8.3 under the header, growing to the bottom). The dialog is centred horizontally and vertically in the panel, `min(560px, panel - 32px)` wide (the agent's transcript view stays 1000) and at most 70 % of the panel's height; the header and footer stay, the list scrolls.

## D-decisions-compact. The Decisions popover: icon actions, inline Show more, search and Explain (2026-12-23, owner, `fix/decisions-compact`)

**Decision.** Replaces the text buttons of `fix/popovers` and the dim one-line "Seen" row. Undo, Explain and Seen are 24 px icon buttons in the meta line, always shown; Seen is final and turns the check the status green. A text over 3 lines is cut by measuring so that "…" and a small "Show more" end the third line (`webview/inline-clamp.js`; CSS line clamping cannot place a control there). The search covers every row, drawn or not.

**Explain** is a message of the user's own, built by the host (`digest-text.js`): the item's number, a title of at most 80 characters (left out when it is text the composer would have to show first) and a fixed request that asks for the reply in the user's language and to change nothing. Unlike Undo, which only fills the composer, it is sent at once through the composer's path (queued while the agent works). With `familiar.digest.answerMode` = `draft`, or a session that takes no message, it goes into the composer. It marks nothing; the transcript never reads it as an answer or an undo. "Asked" ends with the first reply after the prompt.

**Mobile parity.** `digest-view.matchesRow` and `digest-text.explainText` are pure and can be ported as they are.

## Mermaid finish, proportion and contrast (2026-12-23, owner: "step number", "styling", overlapping marks, "tidak proporsional")

| Topic | Decision | Proof |
|---|---|---|
| Size | Labels are 13 px, one step under the 14 px chat text, sequence diagrams included (the library's own message size is 16 px). A drawing is never shown above its natural size, in the reply or by Fit in the preview panel; a wider one shrinks to the message. | `test/page/diagram-size.test.js` at 400, 900 and 1400 px |
| Sequence spacing | Messages 30 apart, boxes 32 high and 32 apart, notes and frames 8; the person of `actor` is scaled to a box's height (`renderers/mermaid/actor.js`). | same |
| Numbers | An accent circle of radius 9 with bold digits that read on it; the number of a self message sits in the middle of its loop, off the label. | `test/page/diagram-contrast.test.js` |
| Finish | Frames with a thin solid border and a tinted tag, notes and activations tinted with the accent. | picture review |
| Contrast | Every text of every type reaches 4.5:1 (large 3:1) against what is painted behind it in dark, light and both contrast themes. Text on a mid-tone fill that neither token reads on is white or black; where one text colour serves several fills the fills are tinted. Node borders use the description colour outside the dark kind. | `test/page/diagram-contrast.test.js` |

## D-9d. Release 2.0.0 ships both approval settings on (owner, 2026-12-23)

**Decision.** `familiar.cards.keyAnswers` and `familiar.cards.terminalSessions` have `"default": true` in 2.0.0, as in D-9c. This supersedes the earlier plan to ship them off.

**Condition.** A release with `keyAnswers` on needs the owner's written approval in `docs/security/key-route-release-approval.md` (conditions in D-9c); only the owner writes that file, and `tools/release/key-route-approval.js` fails the release preflight without it.

## D-mode-ask. A mode change asks only where it can end in Bypass, and never in a modal dialog (2027-01-01, owner)

**Decision.** Supersedes decision #25 and contract rule FC-CMP-16 ("a modal dialog of the host" for every mode step) and point (2) of D-10 (every mode step is confirmed). A question is asked only when the switch can end in Bypass: the target is Bypass; or, where the screen cannot be read, any blind step, because the button shows what the transcript said last and the session may stand right before Bypass by now, whether or not it was ever seen in it (security review of 2.5.3, F1). A plan approval asks only for **Approve, bypass permissions**. The question is the notification of every other question (`notify.confirm`): the host asks it, and 60 s without an answer is no. `notify.js` has no `modal` option any more, and `test/vscode/batch2.test.js` refuses `modal: true` anywhere in `src/vscode`. The mode menu lists Bypass last (display only: the CLI's Shift+Tab cycle, `MODES`, is unchanged).

**Why.** Owner, 2027-01-01: a system dialog when switching to Plan mode is wrong; confirmation is for Bypass permissions only.

**What the page can now trigger without a question of the host.** In a live session that is not open elsewhere: a switch to Ask first, Edit freely, Plan only or Auto (a walk the screen verifies), and the plan approvals that switch to Auto or to Edit freely. A script that took over the page could therefore loosen a session as far as Auto.

**What it cannot.** Switch to Bypass, or take a blind step, or approve a plan into Bypass: those need the click on the host's notification, which nothing the page sends stands for. The answer travels with the switch: when the reading taken just before the walk is not the one the question was skipped for (the session left Bypass meanwhile), nothing is pressed and it is asked. Press into a session that waits for an answer, does not run or is open elsewhere. Pass a looser mode while a turn runs. Start a second change of the same session while one is under way, or press twice from one reading.

**Passing through a looser mode.** In a session that has Bypass, the CLI's cycle leads through Bypass, for example from Plan to Auto. No question is asked for that (the owner wants one for Bypass only, and passing through it while no turn runs runs nothing). Instead:
- While a turn runs, such a switch is refused with a note that names the mode on the way. Whether one runs is read from a fresh listing before the walk and again before the press that enters a looser mode. A failed read, no job, a state the listing does not name as over, background agents or commands, and a message or a prompt command typed in the last 8 s with no reply or stop on record yet count as running.
- A walk that does not reach its target while it stands in a mode looser than both ends goes on pressing, within the press bound, until it is out of it. When it cannot, or the screen says no mode after a press, one warning notification names the loosest mode the session may be in ("The session may now be in Bypass. Pick a mode again"), also when the tab is hidden or closed. It holds nothing; only the messages that already waited behind that walk in the channel come back as Not sent, once.
- A closed tab does not stop a walk.

**A walk and other writes.** The walk runs inside the input channel's per-session queue (`input-channel.js` `exclusive`), so no message of the same window is written between two presses; nothing else waits for it. Across windows a walk takes a lock of its own (`lock.js`, folder `familiar-locks-<user>-walk`), tried once: the second window says "Another window is switching the mode". Only walks take it. A walk is given up after 45 s and then presses nothing more; a lock left behind ends by its age (60 s). What stays open: a terminal, the Claude Code panel, the mobile app, a message from another Visual Studio Code window and a Familiar of before 2.5.3 can write into the session while it is walked, and a second change made there at the same moment is not seen until the next reading of the screen.

**Tried and dropped: a held switch.** Before this release shipped, a switch refused because a turn ran was instead kept ("<mode> after this turn") and made at the end of the turn, with the messages queued behind it and every send taking the same lock as the walk. Each round of review found new faults in sending messages: Rename of a running background session waited 50 s and failed on the shared lock, queued messages stayed as long as a dev server or an agent ran, and the held choice was lost at a reload or outlived its session. The owner did not ask for it, so it was removed: sending is as in 2.5.2, and a refused switch says why and does nothing.

**No blind step on a readable screen.** Where screens are supported (Linux, macOS) and this one says no mode, nothing is pressed. The one blind step remains on Windows only. The status line is found under the input box, whatever rows stand around it, and never in the list of running agents below.

**The footer's truth.** Opening the mode menu reads the screen once and corrects the button. In Ask first, Edit freely and Auto the menu shows "A hook on this computer answers requests for you" when the transcript holds an allow decision of a `PermissionRequest` hook in the current mode that Familiar's own answers do not account for (`composer-session.js` `hookAllowed`).

**Undo.** `git revert` the commit "Ask about the permission mode only where it can end in Bypass".

## D-plan-review. A plan is read and answered on its card (2027-01-01, owner: "a proper flow in Familiar's own version")

**Decision.** The plan card is one component with three answers: approve (two buttons), say what should change, keep planning. It draws the plan with the transcript's Markdown renderer instead of a few raw lines, and the review tab uses the same words and answers. **Edit plan** opens the plan's own file. The plan's row keeps how it ended, and says "by a hook" only when the transcript records a hook's decision.

**An approval is for the text on screen.** With the input unchanged the CLI takes the plan file, and with `updatedInput.plan` changed it takes that text ([spike](chat-panel/spikes/edited-plan.md)). So the file the request names is read before every approval, wherever it is; an edited text goes as `updatedInput.plan`; the click carries a mark of the text it saw. Card, review tab, Bypass question and Retry pass one check of that mark against the file, and the write checks it once more. A long plan is unlocked only by a tab that is in view and was given that very text. A link, a non-file or anything but a `.md` file refuses. An approval that was not taken in time is removed from disk, and **Retry** reads the file again before writing it anew. A missing or unreadable file does not refuse: the CLI then goes on with the input's own text. Only a `.md` file directly in `<config>/plans` is opened for editing. The page names neither a path nor a decision.

**Accepted limit.** The file can change in the milliseconds between Familiar's read and the CLI's read of an unchanged plan, as it can without Familiar.

**Room.** While a plan waits, its card may take up to 70 % of the window and the dock everything under the header, so the answers are on screen at 320 px and in a short window.

**Measured.** What the CLI asks in each mode and what each answer does: [requests-by-mode](chat-panel/spikes/requests-by-mode.md).

**Undo.** `git revert` the commits of `feat/plan-flow`.

## D-plugin-panel. What plugins draw above the CLI's input box is shown, and never guessed at (2027-01-01, owner)

**Decision.** The panel shows the rows between the CLI's `[-]` mark and its input box in a tray behind the message box (`src/core/plugin-panel.js`, `src/webview/plugin-panel.js`, `plugin-blocks.js`, `plugin-icons.js`). Nothing knows any one plugin. The rows are read with their colours and weights, understood block by block (table, progress bar, list, columns, key and value, heading, paragraph), and then checked: the words of what will be shown must be the words of the rows, in order, with no run of blanks in a proportional font. Every table, check list and aligned list is one model; the kind of a column (number, state, measure, words) comes from its cells alone, never from a plugin's name or a head word. A block that fails, has no known shape, or says something by colour or style alone (● beside ○, struck through, inverse) is shown as drawn in the mono font: in doubt, drawn. The figure of a bar never overrides the bar, and a column is row numbers, which may go out of sight, only when they run on from 0 or 1 beside a column of words.

**Why.** Owner, 2027-01-01: the band of a plugin was visible in the console only, and which plugins a user runs cannot be known, so a wrong guess must never hide words.

**Form** (owner, 2027-01-01: the boxed panel's layout was not good enough; then: use icons instead of text, the text wastes room).

- A tray narrower than the message box, with no title, header or button of its own, at most a third of the panel.
- A table with states shows marks in place of the state column, and neither column names nor row numbers; the summary is the share, a segment per step and the measures. What is not drawn is a title or an accessible name, so every word of the plugin stays findable; a page test checks this for each shape.
- A closed list of button and key words is drawn as icons (`plugin-icons.js`); every other word stays text.
- One button at the corner of the message box shows and hides the tray for every chat; hidden with a share done it is a ring of it. A request card takes the tray away until it is answered.

**Source.** The screen the live reply reader already holds, one read when a turn ends, and one when a tab of a session at rest is opened or shown (the one-time read the mode menu uses, at most once a minute per session). Nothing is typed into the session and nothing is stored, also not in the saved copy of the chat. It is taken away when two reads of the reader, or one single read, show none, and with the session, its process, the login or the switch of the live reply.

**Limits.** Linux and macOS, tested CLI versions. A band that takes more than 20 ms to understand is shown as drawn, whole. A change in the terminal while no reader runs shows at the next read. Buttons of a plugin only open the terminal; inputs are text. Done, running and failed marks differ by colour alone outside forced colours (the glyph is their name). The band is found up to 60 rows above the box and not above a prompt the CLI highlights; a plugin whose first row starts like a prompt or a reply is not found. Of the CLI's own notices under the band only the two seen are left out (the claude.ai connectors warning and the tmux focus notice); others show in the panel.

## D-HTML. An HTML page is shown on request, with no script and no network (2027-01-01, owner)

**Owner order.** "Kalo bisa html jg bisa di render." It replaces the "HTML never renders" of the security review of 2026-12-23. The source stays the default, as for `svg`.

**Decision.** The page is the `srcdoc` of an `<iframe sandbox="">` inside the page that shows it (a reply's box, or the preview tab, so that the tool bar and the tab stay the same for every kind). Neither page's policy is widened.

| Wall | Stops | Reads the source as markup |
|---|---|---|
| `sandbox=""`, no token (`renderers/html/frame.js`) | every script and handler, forms, popups, `meta refresh`, navigation of the page around it, its origin (so its storage and the VS Code API) | no |
| The policy of the page around it, which a `srcdoc` document takes over (`default-src 'none'`) | every load and every navigation of the frame (`frame-src` falls back to `'none'`), so a link goes nowhere | no |
| The frame's own policy, written in front of the source (`default-src 'none'; style-src 'nonce-…'; img-src data:; base-uri 'none'; form-action 'none'`) | the style sheets of the extension's own origin, which the outer policy allows | no |
| Text renaming (`document.js` `framed`): the start tags `link`, `iframe`, `frame`, `fencedframe`, `portal`, `object`, `embed`, `set`, `animate`, `animateMotion`, `animateTransform` (an animation can set a link's address, so a drawing in a shown page does not move) and the attributes `ping`, `attributionsrc` and `href` (kept when it is `#…` or `data:`) | a TCP connection that Chrome opens although the policy then refuses the request (measured: preconnect, a nested frame's `src`, a pressed link's `href` and `ping`) | no |

The first two walls and the renaming are tested with the parser step taken out (`test/page/html-preview.test.js`). The sandbox and policies alone do **not** keep the network quiet: without the renaming, `<link rel=preconnect>`, `<iframe src>` `ping` and a pressed link's `href` each opened a connection.

**The parser step (`tidy`) is not a wall.** A `srcdoc` document may use a style only with the nonce of the outer page, so the page's `<style>` elements get the nonce and its `style` attributes become class rules of such an element; without that every page is unstyled. The browser's inert `DOMParser` does it, and removes scripts, handlers, addresses and loaders so that nothing is even tried. This is the one file exempt from the "no markup from content" gate tests; its result goes only into the frame.

| Threat | Answer |
|---|---|
| Script, event handler, `javascript:` link | sandbox; handlers and `href` removed |
| Remote picture, style sheet, `@import`, font, media, CSS `url()` | both policies; `src`, `poster`, `background`, `srcset` removed unless `data:image/` |
| `meta refresh`, `base`, forms, nested frames, objects | sandbox and policies; removed or renamed |
| Preconnect and DNS hints, `ping` | renamed; `x-dns-prefetch-control: off` |
| Reaching the page around it, the VS Code API, other files | opaque origin, no script; nothing relative can load |
| A huge document | no cap; O(nodes), equal `style` attributes share one rule |

**What a page loses.** Scripts, remote and relative resources, web fonts (also `data:` ones: the outer policy has no `font-src`), links (the address stays in the tooltip), in-page anchors.

**Layout.** In the preview tab the frame is laid out at 412 px (mobile) or 1280 px (desktop), so the page's media queries answer to it, and scaled into the tab: fitted to the width, never enlarged by Fit, zoomable. A tab of 640 px or more starts at desktop; the reader's choice holds while the tab is open. In a reply the frame is as wide as its box and 320 px high. A changed source replaces the frame, so the page starts at its top again (a frame without scripts cannot be asked where it was). A changed file, and a restored tab, are drawn again without a click: the click was for the block or file, and the walls are the same for its next content. The frame's isolation and its quiet network were measured in headless Chrome, not inside Visual Studio Code's own Chromium. In a reply the header of a shown page carries the HTML page mark, outside the frame, so a page cannot pass for a card of Familiar. No limit on size: the source is written into an inert document (`document.implementation.createHTMLDocument`, `document.write`) in pieces that shrink from 16 KB while a piece takes over 100 ms, and tidied in steps, so the panel keeps answering; after 5 s of working time the source is shown with the reason. A hand-written reader of HTML that refused shapes up front was dropped: it never agrees with the browser's parser. One count remains, read from the element: over 1,000 attributes on one element is refused, because removing them is quadratic in one step. `test/page/html-parse.test.js` holds this: pieces give the tree of one parse, the written document runs and loads nothing, and no step is longer than 1.5 s. Measured 2027-01-01 at load 34 on 16 cores: a real 1 MB page 0.6 s with no task over 50 ms; longest step for 100,000 nested `<b>` 257 ms, the same after `<!-->` 158 ms and after `--!>` 242 ms, 100,000 `<div/>` in a `foreignObject` 139 ms, 100,000 `<constructor>` 112 ms, 50,000 `<div><marquee></div>` 119 ms, 40,000 `<body>` attributes 104 ms (all stop at 5 s), 40,000 attributes on one element refused after 66 ms. A single `style` attribute is read by the browser in one step (1 MB: 7 s), so one over 256 KB is left out of the shown page. Wheel, drag and keys pressed over or inside the frame stay in the frame's document: zoom works there by the tool bar, and beside the page by wheel and keys; keeping the focus out would need a script or an overlay that stops the page from scrolling.

| Rejected | Why |
|---|---|
| An own webview tab with `enableScripts: false` and its own policy | a second surface with no tool bar: no stepping, zoom or mobile button on it |
| Widening the preview tab's policy with `style-src 'unsafe-inline'` or `frame-src` | loosens a webview policy |
| A `data:` or `blob:` frame | takes the same policy as `srcdoc`, and needs `frame-src` |
| The source as written, with only the policy in front of it | no style applies (no nonce), so the page is not what it looks like |
| Sanitised nodes put into the page itself | untrusted markup inside our own document; one miss is a script in the webview |

**Open.** Measured in headless Chrome; the connections Visual Studio Code's own Chromium opens were not measured inside the editor. For the security review: the renaming list is what was found by measuring, not a list a standard promises.

## D-viewer. One viewer tab that steps through the whole chat (2027-01-01, owner)

**Decision.** The separate image viewer tab is gone: pictures, drawn blocks and files open in the one viewer tab (`familiar.preview`), with one tool bar of icons (`src/webview/viewer-bar.js`). What the tab was opened from gives it a list (`src/vscode/preview-walk.js`): the whole chat, the folder of a file, or the pictures of the message being written.

| Rule | How |
|---|---|
| Order and identity of a chat's list | The order of the chat (`src/vscode/preview-entries.js`); one file once, at its newest place; the same picture twice in a row once |
| What is listed | Pictures sent; pictures in tool results (a picture a tool read from a path is that file, and the chat's copy once it is gone or outside the project); drawable fenced blocks of replies; files written by a tool or linked by a reply that are pictures or that a format draws. Paths only mentioned in prose, and Markdown tables, are not listed |
| When it is built | When the viewer first asks, not when a chat opens; then only what was appended, and the last entry again. A large chat that shows its end first is indexed to its start before it is listed. A rewind or a new file reads it anew |
| Read-ahead | One entry each way is held, nothing else; never a file that waits for **Show**, and no file or transcript record above 16 MB (the step itself has no limit) |
| Outside the project | As for a reply's picture: the session's folders and Familiar's attachments show at once, anything else waits for **Show**, also when stepping |
| A folder's list | A link that leads out of the folder, and a file whose name says it holds credentials (the list of `copy-privacy.js`), wait for **Show** |
| Gone | Passed over with a quiet line and left out of the count; a file comes back when its record is read again (the call that writes it is listed before it ends) |
| Keys | Left and Right step unless the content takes them (a picture wider than the tab is panned, a tree or a field keeps them); Page Up and Page Down step from a picture. Presses made while a step is read are added up |
| One row | Buttons that do not fit go behind **⋯** from the right end; the two layouts of a page move together |

**Why one tab.** Stepping from a picture to a diagram or a page keeps the tab, the bar and the place of its buttons; two tabs would need two bars and could not step into each other. The image viewer held nothing the preview tab could not draw.

**Cost.** Building the list reads the transcript once, in batches of at most 8 MB with a turn for other work between them: O(bytes of the chat). A step is O(entries) to find the place plus the read of one entry. Space is O(entries plus the text of the drawable blocks).

**Same as the mobile app.** Order older to newer, no wrap at the ends, one file once at its newest mention, the words **Show in chat** and "not found", one picture each way read ahead.
