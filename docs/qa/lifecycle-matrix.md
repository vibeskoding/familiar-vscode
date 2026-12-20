# Lifecycle test matrix: Familiar 0.1.1

Owner: QA. Date: 2026-12-19. Build under test: branch `wip/qa-lifecycle` rebased onto `main` at `ce1408c` (Move with /cd, drag-and-drop, batch actions, `stopJob`, hardened helpers), plus the test commits that add `test/vscode/lifecycle-matrix.test.js`, `test/vscode/lifecycle-batch.test.js`, `test/core/lifecycle-matrix.test.js` and one harness option. The first run of the matrix was on `1404150`; section 3 says what changed on `main`. Environment: Linux, Node v24.23.0 (CI runs Node 22 on Linux, macOS and Windows), fake `vscode` module, stub `claude` CLI, scratch folders under `.cache/`. The real `~/.claude`, the real CLI and the official Claude Code extension were never touched or read.

## 0. Status after the fixes

All defects D1 to D9 are fixed on `main` and the 14 failing tests pass (full suite: 551 tests, 0 failures). The decided answers are implemented and tested in `test/vscode/lifecycle-decisions.test.js` and `test/core/model.test.js`: Q1 (a notice says why a session of another folder opens in a terminal and offers Move to This Window's Folder), Q3 (an unconfirmed panel keeps the row and says so), Q4 (Remove takes every job of a conversation after one confirmation with the count), Q5 (a mark older than the transcript is cleared). LC-B03, LC-J02 and LC-J05 now follow the no-kill guard: a working session is never stopped by a click, a drop or Stop All. The tables below keep the state of the first run.

## 1. How to read this

Purpose: catch session hand-off bugs before release. A session moves between six places; every row below is one way it can move, or fail to move.

```mermaid
flowchart LR
  Saved -->|click| Panel
  Panel -->|tab close| BgRun[Background running]
  BgRun -->|click or Claude Code takeover| Panel
  BgRun -->|process ends| BgStop[Background stopped]
  BgStop -->|click| Panel
  BgRun -->|archive| Archived
  BgStop -->|idle past N days| Archived
  Saved -->|other folder click| Terminal
  Saved -->|Move with /cd| Panel
```

Oracle policy. Expected behaviour comes from `docs/guide.md` (formerly the long README), `docs/concepts.md`, the setting descriptions in `package.json`, the doc comments of the code, and the five incidents of 2026-12-19. It never comes from copying what the code does. Where the documents are silent the row says so and the question goes to the product owner (section 6); no test encodes a guess as fact.

| Column | Meaning |
|---|---|
| Expected | Required behaviour and its source |
| Current | What this branch does, verified by the test named in the last column unless marked "code read" |
| Risk | H = loses work, kills a process or breaks the core promise "close the tab, it keeps working"; M = wrong or confusing state, recoverable; L = cosmetic or rare |
| Test | `LC-xx` = new test in the two `lifecycle-matrix.test.js` files; a file and line = an existing test that already covers the row |

Result marks: PASS, **FAIL** (a real failing test, section 3).

## 2. Matrix

### A. The chat tab closes (keepOnClose, continueOnClose)

| ID | Scenario | Expected | Current | Risk | Test |
|---|---|---|---|---|---|
| A1 | Close tab of an idle chat | One `claude --resume <id> --bg --name <title>` in the session's folder (guide "Background"); no continue prompt | PASS | H | LC-A01 |
| A2 | Close tab of a working chat | Continue prompt appended; none when `continueOnClose` is off (package.json) | PASS | H | LC-A02 |
| A3 | `keepOnClose` off, or Restricted Mode | Nothing starts (guide "Restricted Mode") | PASS | H | LC-A03 |
| A4 | Empty chat (no transcript, or only a slash command) vs a real message | Nothing starts for the first two; the session continues for the third ("no message was sent") | PASS | M | LC-A04 |
| A5 | Close with sub-agents still running (incident 3) | Familiar uses the plain `--resume <id> --bg`; the CLI restores the sub-agents from the transcript | PASS for Familiar's argv. Whether the real CLI restores them is outside the harness | H | LC-A05 |
| A6 | Two chats with the same title; one tab closes, the other stays | The closed one still goes to Background | **FAIL** D3a: nothing starts, no message | H | LC-A06 |
| A7 | Chat reopened during the 1.5 s grace | Not started twice (guide "Only one process starts") | PASS | H | LC-A07, `test/vscode/review-round2.test.js:30` |
| A8 | An older extension copy started the job a few ms earlier (incident 1) | Familiar sees the running job in its fresh listing and starts nothing; a finished job does not block | PASS. Cannot stop the other copy; residual race between the fresh listing and the spawn | H | LC-A08 |
| A9 | Job listed as busy or waiting but without a `state` field | Counts as running (`docs/concepts.md`: "shows as working or blocked counts as running") | **FAIL** D9: `status: busy`, `status: waiting`, `waitingFor` rows get a second job | L | LC-A09 |
| A10 | Send to Background | One start; the tab close event that follows is ignored | PASS | H | LC-A10 |
| A11 | Another chat stays open while one tab closes | Hand-off of the closed chat is not held back by the open one | **FAIL** D8: starts 6,024 ms after the close (measured) | L | LC-A11 |
| A12 | The same close event twice, 14 ms apart | One start | PASS | H | LC-A12 |
| A13 | Two windows (two hosts) react to one close | One start; a lock held by another process blocks, a stale one is replaced | PASS | H | `test/vscode/background-lock.test.js:45`, `:82` |

### B. Reopening a background session

| ID | Scenario | Expected | Current | Risk | Test |
|---|---|---|---|---|---|
| B1 | Click a stopped background session of this folder | Panel opens it by the documented URL under the same id; the row is removed; nothing stopped | PASS | M | LC-B01 |
| B2 | Click an idle running one | Order: stop, open, remove | PASS | H | LC-B02 |
| B3 | Click a working one | Asks first; declining stops nothing; accepting stops, opens, removes | PASS. The modal says "a step in progress is interrupted"; it does not mention sub-agents (incident 3, question Q2) | H | LC-B03 |
| B4 | The panel refuses the session | The row stays; the session is attached in a terminal | PASS | M | LC-B04 |
| B4b | The panel accepts the URL but never shows the chat | Row is kept until the panel shows it | code read: after 8 s the check reports success and the row is removed (`src/vscode/handoff.js:106`). Not automated: 8 s real wait and no written oracle (question Q3) | M | none |
| B5 | Claude Code's own sidebar opens a tab for a background session (`autoHandoff`) | Working: asks, declining leaves the tab alone. Idle: hands over without asking | PASS | H | LC-B05 |
| B6 | `autoHandoff` off | Nothing changes | PASS | M | LC-B06 |
| B7 | Claude Code took the session into its panel itself (incident 2); the listing shows the panel row | Familiar does not stop, close or reopen anything | PASS | H | LC-B07 |
| B8 | Same takeover, tab event arrives within 1 s of the last listing | Fresh state decides; nothing is stopped, the tab Claude Code opened is not closed | **FAIL** D4: `claude stop` runs on a stale row | H | LC-B08 |
| B9 | A tab opens for chat B; a running background session A has the same title | A is not taken | **FAIL** D3b: A is stopped and handed over | M | LC-B09 |
| B10 | Click background session A while chat B with the same title is open | B's tab is not closed | **FAIL** D3c: B's tab is closed by Familiar (its process ends, and as "closed by Familiar" it is not continued in Background) | H | LC-B10 |
| B11 | Two clicks on one background session | One stop, one reopen | PASS | M | LC-B11 |
| B12 | A session vanishes from Background (incident 2) | Notice once; the session is under Open in Chat, not in Background | PASS | M | LC-B12, `test/vscode/background-notice.test.js:76` |
| B13 | Tab-to-session matching | Exactly one running session of this folder with that exact title; otherwise none | PASS | M | LC-B13 |

### C. A session of another folder (`familiar.otherFolderOpen`, incident 4)

| ID | Scenario | Expected | Current | Risk | Test |
|---|---|---|---|---|---|
| C1 | `currentWindow` (default), or an unknown value | Saved session: `--resume --bg` in its own folder, then attach in a terminal of this window; the panel is not asked | PASS. The user sees no reason why a terminal opened (question Q1) | M | LC-C01 |
| C2 | Running background session of another folder | Attach only; never stop | PASS | H | LC-C02 |
| C3 | Two quick clicks on a saved session of another folder | One background process | **FAIL** D2: two `--resume --bg`, two jobs for one conversation | H | LC-C03 |
| C4 | `folderWindow` | A pending `open` request for that folder and `vscode.openFolder` with a new window; nothing starts here | PASS | M | LC-C04 |
| C5 | Chat open in another window | That window is asked to focus the tab, in every mode | PASS | M | LC-C05 |
| C6 | `move`, session of a subfolder of this window's folder | Moved into the folder with Claude Code's `/cd` (`claude --resume <id> --bg -- "/cd <folder>"` run in the session's folder); the job /cd creates is dropped; opened in the panel | PASS on `main`. On `1404150` the move rewrote the transcript itself; that code is gone | M | LC-C06, `test/vscode/move-here.test.js` |
| C7 | Claude Code extension missing | Terminal, not panel, even for this folder | PASS | M | LC-C07 |
| C8 | `/cd` refused by Claude Code (for example the target already has the session) | Error shown with the reason; no row removed, no panel, nothing stopped | PASS on `main` (the old "target exists" case is now Claude Code's) | H | LC-I01, `test/vscode/drag-drop.test.js:231` |
| C9 | Move while open in another window's panel, in this window's panel, or running in a terminal | Refused, nothing moved | PASS | H | LC-I02, `move-here.test.js` |
| C10 | Move a running background session | Asks ("Stop and Move"), stops through `stopJob`, moves, drops the stale row | PASS | H | `test/vscode/drag-drop.test.js:184` |

### W. Two windows, overlapping and unrelated folders

| ID | Scenario | Expected | Current | Risk | Test |
|---|---|---|---|---|---|
| W1 | Same session seen from windows whose folders are equal, a subfolder, a parent, unrelated | Equal: state colour, panel opens it. Subfolder: state colour, Move offered. Parent: purple, Move offered. Unrelated: orange, Move offered | PASS | M | LC-W01, LC-W02 |
| W2 | Delete while the chat runs in another window | Refused | PASS | H | `test/vscode/deletion.test.js:78` |
| W3 | A chat shows as open in another window | Via the registered window heartbeat | PASS | M | `test/vscode/review-fixes.test.js:229` |

### E. VS Code restart or reload (incident 5)

| ID | Scenario | Expected | Current | Risk | Test |
|---|---|---|---|---|---|
| E1 | Reload with chats open before | Only a chat that is now nowhere moves to Background; chats still open, already in Background, or empty are left alone | PASS | H | LC-E01 |
| E2 | Reload with `keepOnClose` off | Nothing moves ("continue in Background when you close a chat tab" is off) | **FAIL** D1: the chat is started in Background anyway; with `continueOnClose` on a working chat also gets the continue prompt | H | LC-E02 |
| E3 | First listing after a start | No "needs input" notice for sessions already waiting; one notice for a session that starts waiting later | PASS | L | LC-E03 |
| E4 | Daemon respawns jobs after a restart | See F1 to F4 | see F | M | LC-F01 to LC-F05 |

### F. Stopped and duplicate background jobs

| ID | Scenario | Expected | Current | Risk | Test |
|---|---|---|---|---|---|
| F1 | A running job and stopped duplicates of one conversation | One row: the running one | PASS | M | LC-F02, `test/core/model.test.js:179` |
| F2 | Two stopped jobs of one conversation | One row ("one row per conversation": `src/core/sources.js` list doc, `src/core/model.js:287`) | **FAIL** D5: two rows | M | LC-F03 |
| F3 | Two running jobs of one conversation | Both listed (a running process is never hidden) with unique tree ids (VS Code `TreeItem.id` "has to be unique across tree") | Rows kept (LC-F04 PASS). **FAIL** D6: both rows get the id `background:<session id>` | M | LC-F04, LC-F01 |
| F4 | Different conversations | Never merged | PASS | M | LC-F05 |
| F5 | Remove from Background on a row that has hidden duplicates | undefined in the documents (question Q4) | code read: removes one job; a hidden duplicate appears in its place | M | none |

### G. Empty chats

| ID | Scenario | Expected | Current | Risk | Test |
|---|---|---|---|---|---|
| G1 | Background list | Hides a row with no transcript and no process; shows one with a transcript or a process | PASS | L | LC-G01 |
| G2 | Open an empty chat | Explains there is nothing to open; removes the row only on "Remove" | PASS | L | LC-G02 |
| G3 | Tab close of an empty chat | No background job is created | PASS | M | LC-A04 |

### H. Archive

| ID | Scenario | Expected | Current | Risk | Test |
|---|---|---|---|---|---|
| H1 | `archiveAfterDays` 14 (default), 30, 0 against sessions idle 1, 20, 40 days and one running for 60 days | 14: 20 and 40 days archived. 30: only 40. 0: none. A running session is never archived by age | PASS | M | LC-H01 |
| H2 | Archive, Unarchive | Archive is immediate; Unarchive returns the session and it is not re-archived at once | PASS | M | LC-H02 |
| H3 | Boundaries | Exactly 14 days is not archived; 14 days plus 1 ms is; "no activity time" is not archived | PASS | M | LC-H03, LC-H04 |
| H4 | Out-of-range setting (below 0, not a number) | Never archives everything (package.json `minimum: 0`; the code clamps `pollSeconds` for the same reason) | **FAIL** D7: -1 archives every idle session; NaN, text, undefined, null are safe | M | LC-H05 |
| H5 | A session archived by hand, used again, returns to Background | undefined in the documents (question Q5) | code read: the archive mark persists, so the session returns straight to Archived | M | none |

### I and J. Move, drag-and-drop, batch actions on folder groups (new on `main`)

Acceptance used (the proposal for question Q6, now checked against `src/vscode/dragdrop.js` and `batch.js`): one confirmation per action, naming the count; a drop or batch acts only on the sessions shown; every session is processed independently and one failure does not stop the rest; at most 4 calls at a time; one refresh at the end; a running session is never stopped or moved without a confirmation; the same refusals as the single Move.

| ID | Scenario | Expected | Current | Risk | Test |
|---|---|---|---|---|---|
| J1 | Drop on a folder group, a session row (means the group the user sees in Background and Archived, the row's own folder in Projects), the folder the sessions are already in, a mixed drop | Moves to that folder after one modal with count, sources and target; same folder: nothing; mixed: only the others | PASS | M | `drag-drop.test.js:70`, `:99`, `:114`, `:410` |
| J2 | Custom-mode group assignment | Drop on a group assigns it, on Ungrouped removes it, on a row joins its group; saved sessions skipped; no move | PASS | M | `drag-drop.test.js:278`, `:302` |
| J3 | Panel-open, other-window and terminal sessions | Skipped and counted; only such sessions: one warning, no modal | PASS | H | `drag-drop.test.js:146`, `:168` |
| J4 | Running session in a drop; multi-select | One confirmation "Stop and Move" for the whole drop; each running process stopped once; the stopped one never; one summary | PASS | H | LC-J02, `drag-drop.test.js:184` |
| J5 | Concurrency and refresh | At most 4 moves or stops at a time; one refresh, not one per session | PASS | M | `drag-drop.test.js:204`, `group-actions.test.js:183` |
| J6 | A session that is being opened by a hand-off at the moment of the drop | Skipped as "being opened or moved already"; stopped once only | PASS | H | LC-J03 |
| J7 | Move an archived session | Stays archived, under its new folder | PASS | M | LC-J04 |
| J8 | Restricted Mode | Drop refused with a reason; Stop All runs from the home folder, never the workspace folder | PASS | H | LC-J05 |
| J9 | Batch actions: Stop, Kill, Archive, Unarchive, Remove, Delete, Move All | Eligible sessions only, skip counts in the message, one modal for destructive ones, none for Archive and Unarchive; Archive All never touches a running process | PASS | H | LC-J06, `group-actions.test.js:28` to `:206` |
| J10 | Contract: the sessions a group node hands to a command are exactly the ones it shows; no session in two groups | Required | PASS | M | LC-J01 |

### K. Windows paths

| ID | Scenario | Expected | Current | Risk | Test |
|---|---|---|---|---|---|
| K1 | Drive-letter case, slash style, trailing separator, UNC, prefix trap (`C:\W\Repo2` vs `C:\W\Repo`), other drive, parent, subfolder | The chat panel resumes a session only for the exact open folder; everything else is "elsewhere" | PASS in `path.win32` and `path.posix` forms | M | LC-K01, `test/core/model-paths.test.js:31`, `test/core/model.test.js:338` |
| K2 | Hand-off flows on a Windows host | Same decisions with the host `path` | Not exercisable on Linux: `Handoff` and `backgroundForTab` call the path functions with the host module. CI runs the suite on `windows-latest`. No manual Windows run recorded (`docs/troubleshooting.md`) | M | CI only |

## 3. Defects found (11 failing tests, all still failing on `main` `ce1408c`)

Severity combines impact and likelihood. Locations are where the fix belongs, from reading the code on `main`; none was changed. The first run on `1404150` had the same 11 failures. `main` fixed none of them: its change to `isArchived` (a live job is never archived by age) does not touch D7, and its `isRunningJob` does not touch D9. Two matrix tests, LC-C06 and LC-I01, tested the old transcript-rewrite move; they were rewritten for `/cd` and pass. No new failure on `main`.

| # | Sev | Defect | Failing tests | Suspected location | Proposed fix |
|---|---|---|---|---|---|
| D1 | High | A reload moves chats to Background even when `keepOnClose` is off. With `continueOnClose` on, a chat that was working also gets the continue prompt, so the CLI sends data in the background against the user's setting (guide privacy table) | LC-E02 | `src/vscode/extension.js:740-747` (recovery calls `handoff.toBackground` without `cfg().get('keepOnClose')`) | Gate the recovery loop on `keepOnClose`; keep `toBackground` ungated because Send to Background uses it |
| D2 | High | `openInTerminal` has no single-flight: two quick clicks (a double-click) on a saved session of another folder run `claude --resume --bg` twice, two jobs for one conversation (the symptom of incident 1, from Familiar itself). The lock covers only the tab-close path | LC-C03 | `src/vscode/handoff.js:135` | Take `handing` for the session around the start branch, or use `acquireLock` as `toBackground` does |
| D3 | High | The tab-to-session link is the tab label. Same-title chats: (a) closing one drops its continuation silently (`handoff.js:220` skips when any tab has the label); (b) a tab of chat B opens and `backgroundForTab` takes background session A (`src/vscode/tabs.js:36`, `src/core/model.js:281`); (c) clicking A closes B's tab (`handoff.js:185`), ending B | LC-A06, LC-B09, LC-B10 | as listed | Use the listing's `inPanel` rows: if an `inPanel` row of another session id has that label, the tab is not ours; check `sessionId`, not the label, for "reopened" |
| D4 | Medium | A tab event within 1 s of the last listing reuses that listing; if Claude Code has just taken the session over, Familiar still stops the job and closes the tab Claude Code opened (incident 2 mechanism) | LC-B08 | `src/vscode/tabs.js:34` (`recentSessions`), `src/vscode/handoff.js:173-192` (`handToPanel` stops without a fresh check) | `agents.list()` with no cache at the start of `handToPanel`; abort when the session is already `inPanel` or no longer running |
| D5 | Medium | Two stopped jobs of one conversation show as two rows | LC-F03 | `src/core/model.js:287` (`dedupeBySession` only collapses when a live row exists) | Keep the most recently updated stopped row |
| D6 | Medium | Two running jobs of one conversation produce two tree items with the same id `background:<session id>`; VS Code throws "Element with id ... is already registered" on duplicate ids in older builds and replaces the node in newer ones, so one of the two rows is lost or the view breaks | LC-F01 | `src/vscode/views.js:17` | Add the job id to the id of a background row |
| D7 | Medium | `archiveAfterDays` below 0 archives every idle session (schema `minimum: 0` is not enforced on read) | LC-H05 | `src/core/model.js:435-441` | Treat a value that is not a number above 0 as 0 (never), as `pollSeconds` is clamped |
| D8 | Low | Closing one tab waits up to 6 s for every chat still open in the window, so the hand-off of the closed chat starts 6,024 ms late | LC-A11 | `src/vscode/tabs.js:20-23` | Wait only for sessions whose label matches a closed tab |
| D9 | Low | `isLiveJob` reads only `state`; the list view also treats `status: busy|waiting` and `waitingFor` as running, so a job the list shows as working can be started a second time. No evidence yet that the real CLI emits such a row without `state` | LC-A09 | `src/core/model.js:250` (`isLiveJob`) | Use `stateOf(row)` in `working` or `waiting` as the test |

Incident coverage: incident 1 = A7, A8, A12, A13, C3 (D2), F; incident 2 = B7, B8 (D4), B9, B12; incident 3 = A5, B3 (Q2); incident 4 = C1 to C7 (Q1); incident 5 = E1, E2 (D1), F1 to F4 (D5, D6).

## 4. Regression set for a change in this area

Run `npm test` (all files, about 10 s). Minimum when only the hand-off code changes: `node --test test/vscode/lifecycle-matrix.test.js test/vscode/background-lock.test.js test/vscode/background-notice.test.js test/vscode/move-here.test.js test/vscode/drag-drop.test.js test/vscode/group-actions.test.js test/vscode/lifecycle-batch.test.js test/vscode/review-round2.test.js test/core/lifecycle-matrix.test.js test/core/model.test.js test/core/lock.test.js`.

## 5. What this matrix does not cover

| Gap | Why | How to close it |
|---|---|---|
| Real VS Code host, real `claude` CLI, real Claude Code panel | Out of scope for the fake harness; sub-agent restoration (A5) and the panel's own takeover (B7, B8) depend on them | A manual run on a disposable account, or the e2e harness branch `wip/e2e-harness` |
| Real timing of races | Three fixed waits are compressed in the tests: reopen grace 1,500 ms to 80 ms, panel check poll 500 ms to 20 ms, recovery after reload 12,000 ms to 100 ms. Assertions wait for the code's own completion | Soak run with real timers on a real host |
| Windows and macOS execution | Linux only here | CI matrix (`ci.yml`) |
| B4b, F5, H5 | No written oracle | Questions Q3, Q4, Q5 |
| Accessibility, load, remote (SSH, WSL) | Not part of the ask | Separate charters |

## 6. Questions for the product owner, with QA's recommended answer

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | Incident 4: a session of another folder opens in a terminal by default and the user is not told why | (a) keep the default, add a one-line status naming the reason and Move to This Window's Folder; (b) default to `move` (asks once); (c) default to `folderWindow` | (a): no behaviour change, removes the surprise |
| Q2 | Incident 3: a click on a working background session stops its sub-agents and the panel does not restore them | (a) the modal names the risk and offers "Attach in terminal" next to "Open in Chat Panel"; (b) leave as is; (c) hand over only when idle | (a), after a spike on whether the listing or `state.json` exposes running sub-agents; `stopJob` is now the single hook for a guard |
| Q3 | The panel accepted the URL but no chat appears after 8 s: the row is removed | (a) keep the row and tell the user; (b) remove | (a): the row is the user's only handle |
| Q4 | Remove from Background on a session with hidden duplicate jobs | (a) remove every row of the session after one confirmation that shows the count; (b) only the shown row | (a) |
| Q5 | A session archived by hand, used again, returns straight into Archived | (a) clear the mark when the transcript is newer than the mark; (b) keep | (a) |
| Q6 | Acceptance for drag-and-drop and batch actions | Resolved: the proposal in section 2 I and J is met by `main` (all J rows pass) | Accept as the acceptance record |

## 7. Evidence

| Command (in the worktree, `nice -n 10`) | Result |
|---|---|
| First run on `1404150`: `node --test` of the two matrix files | core 10 (8 pass, 2 fail), vscode 41 (32 pass, 9 fail), identical on three runs |
| After the rebase onto `ce1408c`: the same two files | core 10 (8 pass, 2 fail); vscode 43 (32 pass, 11 fail): the 9 known plus LC-C06 and LC-I01, which tested the replaced move and were then rewritten |
| `node --test test/vscode/lifecycle-batch.test.js`; the rewritten LC-C06, LC-I01 | 5 of 5 pass; 3 of 3 pass |
| `npm test` once at the end | tests 493, pass 481, fail 11, skipped 1, 9.6 s wall, 105% of one core, peak 137 MiB RSS (`/usr/bin/time -v`). The 11 failures are the defects in section 3; no other failure |
| `test/vscode/folder-groups.test.js` | The checkout-name dependence found on `1404150` (two failures in a checkout not named `familiar-vscode`) is gone on `main`: 50 of 50 pass across folder-groups, drag-drop and group-actions in a checkout named `qa-lifecycle`. No change was needed |
| Skipped | 1: `test/smoke/smoke.test.js` skips without `npm run build` (by design; CI builds first) |

The full suite leaves two `.cache/test-vscode-*` folders in the worktree (git-ignored); the matrix tests leave none.

Sources checked on 2026-12-19: VS Code `TreeItem.id` documentation in https://raw.githubusercontent.com/microsoft/vscode/main/src/vscode-dts/vscode.d.ts ("Optional id for the tree item that has to be unique across tree"); duplicate-id behaviour in https://github.com/microsoft/vscode/issues/71698 and https://forum.cursor.com/t/bug-element-with-id-x-is-already-registered-in-tree-views-missing-upstream-vs-code-race-condition-fix/160706 (older builds throw, 1.146 and later replace the node, per that report; unverified for the exact build users run).
