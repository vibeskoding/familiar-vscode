# Code review: efcd900..8666215 (core states, open flow, background UX)

- Reviewer: tech-lead (independent; did not write the change)
- Date: 2026-12-19 19:58 +07:00
- Scope: `git diff efcd900 8666215`, 34 files, +2085/-234 (about 640 changed lines of logic in `src/`, the rest tests and docs)
- Worktree: `.cache/20261219_worktrees/review` (read only). Tests ran in an exported copy: `.cache/20261219_reviews/copy-8666215`.

## Verdict: REQUEST CHANGES

One blocker: while a Remove from Background is pending, the session's Projects row loses its background-job fields, and Open,
Attach or Move on that row start a second process on a conversation whose job is still running. I reproduced this. It is the
fork risk the brief asked about. One major: the deferred `claude rm` runs blind at the deadline. A Familiar path that is not
wrapped by `pickToUse`, or any use of the session outside Familiar, does not cancel it, so it can kill work the user resumed.
Acceptance items 1, 2, 3, 5, 6, 7 and 8 are met. Item 4 is met as specified but carries B1 and M1.

## Findings

| # | Severity | Location | Problem | Consequence | Concrete fix |
|---|---|---|---|---|---|
| B1 | **Blocker** | `src/vscode/views.js:219`, `src/vscode/extension.js:124`, `src/vscode/extension.js:432-436` | The Projects merge uses `data.visible()`, which drops a background row whose removal is pending. A running job then appears in Projects as a plain saved conversation (`contextValue` `projects.saved`, no `kind`, no `pid`). `pickToUse` cancels the removal but returns that stale saved-shaped row. `handoff.open`, `openInTerminal` and `moving.*` therefore skip the running-job guard (`handToPanel`, `checkStop`). | **Reproduced** with a scratch test in the copy (`test/scratch/fork.test.js`). Running job plus pending removal, then `familiar.open` on the Projects row: the chat panel opens the conversation (1 `openExternal`) with no stop and no guard. `familiar.attach`: `claude --resume <sid> --bg --name hello` runs while the original job still runs. Both are a second process on one conversation, with concurrent writes to one transcript. Without the pending removal, the same click attaches and opens no panel. Trigger: the user removes a running session, changes their mind and clicks it in Projects instead of pressing Restore. | (1) Keep the Projects merge on `data.sessions`. Only Background, the badge and the batch actions should hide pending rows. A running job in Projects should look running. (2) After `removals.cancel(s)`, `pickToUse` returns the current row: `data.sessions.find((x) => model.keyOf(x) === model.keyOf(s)) \|\| s`. (3) Fix the test at `test/vscode/removal.test.js:228-236`. It passes a saved-shaped arg while `running(1)` exists and asserts only "no rm". Assert instead that the job went through the hand-off guard: no `openExternal` while the job is `working`, and no `--resume ... --bg`. Add Attach and Move to Folder to the loop. |
| M1 | **Major** | `src/vscode/removal.js:160-182` (`fire`), `src/vscode/removal.js:96-100` (`start`) | Only the 9 command wrappers that use `pickToUse`, plus the cross-window `requestDeps.open`, cancel a pending removal. Several paths do not: the needs-input notice's **Open** (`extension.js:171`, `openWithoutStopping` to `claude attach <id>`), the buttons of the Open question and of `offerMove` (`handoff.js:181`, `handoff.js:203-209`), tab-event hand-offs, drag and drop and batch moves of the Projects row, and anything outside Familiar (Claude Code's own Sessions list, `claude attach` or `--resume` in a terminal). `fire` then runs `claude rm` on the stored job ids with no fresh check. After VS Code was fully closed, `start()` fires an overdue entry at once with no notice, possibly days later. The test at `test/vscode/background-panel.test.js:226` shows the panel-plus-pending case but asserts nothing about the rm. | A session the user resumed inside the 60 s window, or before the next start of VS Code, has its job killed by `claude rm`. Example: Remove, then Open on an older needs-input notice, which attaches a terminal. At the deadline `rm` ends the attached job, and the job's own worktree goes too (README: "`claude rm` ... deletes a job's own worktree"). This is the data-loss class the brief names. | In `fire`, before any `rm`, take a fresh `agents.list()` and drop the removal (with a one-line info notice "X is in use again, so it stayed") when any row of the session id is `inPanel` or `inOtherWindow`, or when the job's `pid` or `startKey` differs from the one recorded at removal. Store `startKey` in the entry. Also call `removals.cancel` in the three in-Familiar bypasses (`extension.js:171`, `handoff.js:181`, `handoff.js:203`), or move the cancel into one choke point (a `deps.claim(s)` that `Handoff` and `Moving` call), so new entry points cannot miss it. Tests: needs-input Open during the window gives no rm; a listing showing a panel row at the deadline gives no rm; an overdue entry whose job has a new `startKey` gives no rm. |
| m1 | Minor | `src/vscode/removal.js:121-157`, `src/vscode/removal.js:73-87` | Every window's `load()` (run on each poll) arms a timer for every entry, so N open windows fire the same removal at the same deadline. `read()` sees the entry until the `globalState` write of the first window propagates. | Up to N runs of `claude rm` per job. Later runs fail with "not found", and `settle` hides the failure because the job is gone. Harmless today, but every new side effect in `fire` multiplies by N. | Wrap `fire` in the existing cross-process lock (`acquireLock(key)`, as `openInTerminal` and `toBackground` use it), and re-`read` after acquiring it. |
| m2 | Minor | `src/vscode/removal.js:113-117` | When the `globalState` write fails, it is swallowed (`write` maps the rejection to undefined). `remove` still shows "Removed ... from Background." with Restore. | The row stays visible, nothing is removed, and a Restore click says "the time to restore has passed". The messages are misleading. | Have `write` return a boolean. On a failed write in `remove`, show `notify.error('Could not remove ...')` and skip `offer`. |
| m3 | Minor | `src/vscode/removal.js:96-100` | `start()` offers Restore in every window that activates while an entry is pending, not only the one that removed it. | N windows reloading inside the window show N identical Restore notifications. | Offer on activation only when this window wrote the entry: store `windowPid` (or the `startKey` of the extension host) in the entry and compare it on activation. |
| m4 | Minor | `src/vscode/removal.js:186-193` | `settle` builds `present` from listed background rows only. A failed `rm` of a `hiddenJobs` id is never reported, because `dedupeBySession` folds such a job into the visible row's `hiddenJobs`. | A silent partial failure. | Also add `s.hiddenJobs` ids to `present`. This is O(n + hidden). |
| m5 | Minor | `src/vscode/notify.js:46-56` | The 60 s timer of `choose` (now also used by the non-modal Open question) is a raw `setTimeout`, not `life.setTimeout`. The pattern is pre-existing in `confirm`. | After deactivate, a timer lives up to 60 s. That breaks the CLAUDE.md rule "every timer ... disposed". | Accept a `life` (or an `AbortSignal`) option and clear the timer on dispose. |
| m6 | Minor | `src/vscode/views.js:19`, `views.js:130`, `src/vscode/views.js:319-322` | `DEFAULT_EXPANDED = false` applies to every node created at any time, not only after Reload Window. Background folder groups (which were expanded by default) and fresh search results (which were expanded) now always start collapsed. A new search shows only titles until the user runs Expand All. | This goes beyond acceptance 8 ("after Reload Window") and changes the search UX. The CHANGELOG states it, so it may be intended. | Ask the owner (see Open questions). If the owner wants only the reload behaviour: keep the per-activation epoch for the ids and restore the old per-view defaults (`background: true`, `search: true`). |
| m7 | Minor | `src/vscode/handoff.js:203` | `deps.askTimeoutMs` is never set in `extension.js` (grep: no match). It exists only for tests, and `choose` falls back to its own default. | A dead production path. Readers may think it can be configured. | Pass `notify.CONFIRM_TIMEOUT_MS` explicitly from `extension.js`, or drop the dep and let tests stub `notify.choose`. |
| m8 | Minor | `README.md:57`, `docs/concepts.md:34` | Both say "using the session in the meantime (Open, Attach, Move, Rename, Restart, Delete) cancels the removal". That is true only through those Familiar commands (see M1). README and concepts also say `claude rm` deletes the worktree "when that is safe", while the CHANGELOG `Fixed` entry says `claude rm` deletes it, which is why Familiar avoids it. | Users rely on a promise the code does not keep in every path, and the docs contradict each other on worktree deletion. | After M1, say "using the session anywhere". Pick one verified statement about `claude rm` and worktrees and use it in README, concepts and CHANGELOG. |
| n1 | Nit | `package.json:988` | The `currentWindow` enum description says "offer the same two moves". The `ask` description above it now lists three buttons. | Stale wording. | "and offer Move to This Project and Move to Folder…". |
| n2 | Nit | `src/vscode/notify.js` (`confirm`) | `detailText === undefined \|\| detailText === null ? '' : detailText` is computed twice. | Duplication. | Normalise once into a local. |
| n3 | Nit | `src/vscode/views.js:29` | The tooltip `extra` expression is one 200-character line with a nested ternary. | Readability. | Extract `windowRow(session, section)`. |
| n4 | Nit | `src/vscode/handoff.js:327` | `handToPanel` refreshes `pid`, `state` and the other job fields from the fresh listing but not `startedAt`, so `checkStop` uses the clicked row's `startedAt`. | A stale value only moves `since` earlier, which counts more tasks. That is the safe side, so there is no defect. | Add `startedAt: current.startedAt` to the merge for consistency with `PendingTracker`. |

## Acceptance check

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | Launches before the current process's `startedAt` do not count | Met | `src/core/tasks.js:82-85`, `:126-127`, `:147`. The 2 s slack and an unknown `since` or timestamp both fall on the safe side (over-count). Tests: `test/core/tasks.test.js` cases B1 cover before, at and after the start, unknowns, and the tracker re-reading when `startedAt` changes. |
| 2 | The original of a rewound chat shows grey "rewound" | Met | `src/core/projects.js:69-83`, `:297-306`, `src/core/model.js:44`. Complexity is O(rows x 8). Tests cover self, cycle, tie, absent and older originals. |
| 3 | An interrupt shows "interrupted" | Met | `src/core/model.js:89-93`, `:104`. True and false positives are tested (quoted marker, two blocks, tool_result, assistant record). |
| 4 | Remove: no question, Restore, rm deferred 60 s, survives reload | Met as specified, but see **B1** and **M1** | `src/vscode/removal.js`. 13 tests in `test/vscode/removal.test.js`. |
| 5 | Panel sessions listed in Background, view only, never archived | Met | `src/vscode/views.js:80-86`, `:188`, `package.json` menus. Tests in `test/vscode/background-panel.test.js`. |
| 6 | One notification with 3 buttons, primary first, no decision does nothing | Met | `src/vscode/handoff.js:200-210`, `notify.choose`. Tests in `test/vscode/open-flow.test.js:102-215`. |
| 7 | Moves only move, and the lists refresh | Met | `src/vscode/moving.js:408`, `:412-417`. Tests in `open-flow.test.js:288-418`. |
| 8 | Collapsed after Reload Window | Met, and goes further (see m6) | `src/vscode/views.js:19-21`, `:144-146`. Tests in `test/vscode/collapse.test.js`. |

## Checks run

| Command | Result |
|---|---|
| `git archive 8666215 \| tar -x -C .cache/20261219_reviews/copy-8666215` | Clean copy. No `npm ci` needed: no runtime dependencies, and the tests use only `node:test`. |
| `nice -n 10 node --test --test-concurrency=4 "test/**/*.test.js"` (Node v24.23.0) | **787 tests: 786 pass, 0 fail, 1 skipped**, 17.9 s. Load before the run was 0.79, with 48.7 GB available. |
| Scratch repro `test/scratch/fork.test.js` (in the copy only) | `familiar.open` with a pending removal: Projects row `projects.saved`, **1 panel open, no stop**. Without the removal: `projects.bg.running`, 0 panel opens. `familiar.attach` with a pending removal: **`--resume <sid> --bg --name hello` spawned** while the job ran. |

## Complexity and smells

- New loops are bounded: `forkParentsIn` reads O(chunk) with at most 8 parents; `markRewound` is O(rows x 8); `withPanelRows` is O(n); `Removals.load` is O(K keys) per poll; `fire` is O(jobs <= 64). Nothing is quadratic on unbounded input, and the complexity is stated on each.
- `activate()` in `extension.js` keeps growing (pre-existing god function). `Removals` is a well-separated module.

## Open questions (unverified)

1. **[UNVERIFIED]** Is `startedAt` in `claude agents --json` the start of the current process, or the creation time of the job? It may also stay the same across `respawn` and supervisor revives. If it is the job's creation time, tasks of a pre-respawn process still count. That is the safe side, but bug 1 would persist after Restart on Current Version. Cheapest check: run `claude agents --json` before and after a respawn on a throwaway job (owner machine, not tests).
2. **[UNVERIFIED]** Does Claude Code append to the original transcript after a Rewind, for example on panel close? If it does, `original.lastActivity > fork.lastActivity` and the original is not marked until the fork gets new activity. Check by rewinding a throwaway chat and comparing the mtimes.
3. **[UNVERIFIED]** VS Code custom tree views may persist expansion state per node id. With a random epoch per activation, stale ids could pile up in workspace storage. Check `state.vscdb` for `familiar.*` view-state keys after about 10 reloads.
4. Owner decision for m6. Options: (a) keep collapsed-always (as shipped); (b) collapsed only right after a reload, with the old defaults for nodes created later (one `expandedOr` default per view plus the epoch). **Recommendation: (b)**: it matches acceptance 8 literally and keeps search hits visible.

## Positives

`stillInFolder` removes duplicated logic. `choose` and `confirm` share one timeout path. Persisted removal entries are validated again before their ids reach argv. The core changes keep `src/core` free of `vscode`, and their edge cases are tested in depth.

---

# Re-review 66ecef2

- Date: 2026-12-19 20:20 +07:00. Delta reviewed: `git diff 8666215 66ecef2` (24 files, +686/-141). The appsec items (M-1..M-3, L-1..L-3) were read only where they touch the code under review (`restoreWindowMs`, `rm` from the home folder). They are not re-reviewed here.
- Owner decision m6, recorded by the coordinator on 2026-12-19: Projects, Background and Archived nodes are always collapsed; Search results are expanded.

## Verdict: APPROVE

B1 and M1 are fixed and verified. Every earlier minor and nit is fixed or resolved. The fixes add 4 new findings: 3 minor and 1 nit. None blocks the merge, and they can follow in a small patch.

## Status of the earlier findings

| # | Status | Evidence |
|---|---|---|
| B1 | **Fixed** | `src/vscode/views.js:228` merges Projects with `data.sessions`, so a job whose removal is pending stays `projects.bg.running`. My scratch repro, re-run on an export of 66ecef2 (`.cache/20261219_reviews/copy-66ecef2/test/scratch/fork.test.js`), gives 0 panel opens and 0 `--resume ... --bg` calls for Open, Attach and Move to Folder, with and without a pending removal (before the fix: 1 panel open, and 1 `--resume --bg` for Attach). New regression test: `test/vscode/removal.test.js:284`. |
| M1 | **Fixed** | One `claim` hook (`extension.js:284`) is called where the work happens: `handoff.js:224` (`openInChatPanel`), `:252` (`openInTerminal`), `:323` (`handToPanel`), `:415` (`open`), `moving.js:297`, `deletion.js:108`, `:212`, `extension.js:610` (Rename) and `:734` (Restart). It therefore covers the needs-input Open, the Open-question and move-offer buttons, drops, batch moves and requests from other windows. `cancel` also reads the shared state (`removal.js:205-210`). `fire` takes the session lock and reads the entry again (`removal.js:217-234`). `run` claims the entry, then `check` takes a fresh listing and skips the rm when the session is in a panel, or when the job id, `pid` or `startKey` differs from the ones recorded (`removal.js:274-290`). Overdue entries more than one window late are not run, and the user is told (`removal.js:127-145`, `:87`). Tests: `removal.test.js:235`, `:261`, `:323`, `:347`, `:364`, `:389`, `:504`, `:546`. |
| m1 | Fixed | Cross-process lock plus re-read under it (`removal.js:224-234`, `:238-244`). Test `removal.test.js:546`. |
| m2 | Fixed | `write` resolves a boolean. A failed save shows an error and hides nothing (`removal.js:158-161`). Test `:432`. |
| m3 | Fixed | Only the window that wrote a removal offers Restore after a reload (`LOCAL_KEY` in `workspaceState`, `removal.js:127-140`). Test `:416`. |
| m4 | Fixed | `settle` also counts `hiddenJobs` (`removal.js:298`). Test `:529`. |
| m5 | Fixed | `deadline()` runs on `Lifecycle` and is woken on dispose (`notify.js:39-61`, `lifecycle.js` `clearTimeout` calls `wake`). `life` is passed at `extension.js:454`, `handoff.js:209`, `:297`, `:304`, `moving.js:189` and `deletion.js:124`. No `confirm` or `choose` call without `life` remains (grep). |
| m6 | Resolved (owner decision) | `views.js:10-11`, `:323` (`defaultExpanded = true` for Search). README, CHANGELOG and `collapse.test.js` are updated. |
| m7 | Fixed | `askTimeoutMs: notify.CONFIRM_TIMEOUT_MS` (`extension.js:386`). |
| m8 | Mostly fixed | README, concepts and CHANGELOG now agree on what `claude rm` does to a worktree, citing the Claude Code docs read 2026-12-19, and describe the check before the rm. One example is doubtful: see R1. |
| n1 | Fixed | `package.json:988`. |
| n2 | Fixed | `notify.js` `confirm` normalises `detailString` once. |
| n3 | Fixed | `windowRow()` (`views.js:16-19`). |
| n4 | Fixed | `startedAt: current.startedAt` (`handoff.js:334`). |

Coordinator's specific areas:
- The merge resolution at `extension.js:552-562` (`Deletion` gets both `life` and `claim`) and at `deletion.js:46-48` (doc comment) is correct.
- The cancel hook placement is right: the hook sits at the work sites rather than in the command wrappers, and `pickToUse` is gone.

## New findings in the delta

| # | Severity | Location | Problem | Consequence | Concrete fix |
|---|---|---|---|---|---|
| R1 | Minor | `src/vscode/removal.js:281-287`; `README.md:57` | `check` treats the session as in use only through a panel row or a changed `pid`, `startKey` or job id. It ignores other rows of the session that have their own process, such as `claude --resume <sid>` in an external terminal (an interactive row that is neither `inPanel` nor `inOtherWindow`). **[UNVERIFIED]** An external `claude attach <id>` to a live job probably leaves the job's `pid` unchanged, but README:57 gives "you attached to it in a terminal" as an example of what the check catches. | Use outside Familiar through a terminal can still be ended by the rm. The docs promise more than the check does. Inside Familiar, attach goes through `claim` and is covered. | Also skip when any row of the session other than the recorded job has a `pid`. Verify on a throwaway job what `claude agents --json` shows while a `claude attach` client is connected, then keep or reword the README example (for instance "its job was restarted or resumed as another process"). |
| R2 | Minor | `src/vscode/removal.js:224-233` | `fire` holds the session lock (`lock.acquire(sessionId)`) for `check` plus up to 64 sequential `claude rm` spawns. `handoff.toBackground` and the start path of `openInTerminal` use the same lock, and treat a held lock as "already being handled by another window" and return. | During the rm phase, a chat tab of that session closing in any window is not continued in Background (the step in progress ends), and an Attach of a saved session silently does nothing. The window is narrow: the panel must open after the check and close during the rm. | Hold the lock only for the re-read, the entry claim and `check`, and release it before the rm loop: the entry is already deleted, so a second window finds it gone. Alternatively, use a distinct lock name for removals. |
| R3 | Minor | `src/vscode/removal.js:255`, `:285` | A skip is reported only in the status bar. `row.pid !== entry.pid` also skips when a running job's process simply ended (it was retired or finished, so `pid` became undefined) within the 60 s. | The user asked to remove the session, and the row comes back with a transient status-bar text only. A job that went idle and was retired is never removed ("in use again" is false). It errs on the safe side but looks like a broken Remove. | Skip only when the listed row has a live `pid` that differs from the recorded one (`row.pid && (row.pid !== entry.pid \|\| row.startKey !== entry.startKey)`). An ended process is safe to remove. Show skips with `notify.info`, since the user's explicit request was not carried out. |
| R4 | Nit | `src/vscode/removal.js:162` | `await this.deps.local.update(...)` has no catch, and it runs after the global entry has been written. | If the workspace-state write rejects, the row is hidden with no Restore offer, and the command rejects. The rm still runs on time, so no data is at risk. | `.catch(() => undefined)` on that update. The worst case is then only a missing Restore re-offer after a reload. |

## Checks run on 66ecef2

| Command | Result |
|---|---|
| `git archive 66ecef2 \| tar -x -C .cache/20261219_reviews/copy-66ecef2` | Clean copy |
| `nice -n 10 node --test --test-concurrency=4 "test/vscode/*.test.js" "test/core/*.test.js"` | **795/795 pass**, 40.1 s (load before the run 2.81 on 16 cores). The coordinator's 803 presumably includes `test/smoke/`, which I did not run. |
| Scratch repro `test/scratch/fork.test.js` with `CMD=familiar.open`, `familiar.attach`, `familiar.moveToFolder` | No second process in any case (see B1) |

## Open questions carried over

Questions 1 (`startedAt` semantics), 2 (does the original transcript get appended after a Rewind) and 3 (does tree state pile up per node id) from the first review are still unverified. Question 4 is resolved by the owner's m6 decision.
