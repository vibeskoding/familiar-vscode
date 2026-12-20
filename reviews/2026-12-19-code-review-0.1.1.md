# Familiar 0.1.1 — independent code review

- Date: 2026-12-19
- Reviewer role: tech lead (read-only)
- Scope: `git log origin/main..main` = `c8c2fff..1e2206b` (8 commits, 39 files, +3,260 / -102). Committed code only; the
  uncommitted D2–E work in the main tree (`batch.js`, `dragdrop.js`, `moving.js`, `deletion.js`, `model.js`,
  `extension.js`, `package.json`) and the uncommitted work in `wip/no-kill-pending` (`tasks.js`, `handoff.js`,
  `sources.js`, `extension.js`, `index.js`) were read only to predict conflicts and cross-branch risk.
- `wip/no-kill-pending` has **0 commits** beyond its base `1404150` at review time (re-checked at the end).

## Verdict

**Request changes.** 1 blocker (Move always fails on Windows), 4 majors. The core design is sound: streaming
O(bytes) rewrite with byte-for-byte preservation, exclusive creates, copy-then-trash with rollback, memoised root
lookup, one refresh per move, CLI concurrency capped at 4.

Blocking items: B1, M1, M2, M3, M4.

## Findings

| # | Severity | Location | Finding | Consequence | Suggested fix |
|---|---|---|---|---|---|
| B1 | Blocker | `src/core/move.js:116-118` | `fsp.open(tmp, 'r')` then `handle.sync()`. On Windows libuv's fsync is `FlushFileBuffers`, which needs a handle with write access; a read-only handle fails with `EPERM`. | Every Move to This Folder on Windows fails after the full copy (the rollback deletes the tmp, so nothing is lost). The feature does not work on 1 of 3 supported OSes. The real-fs tests in `test/core/move.test.js` are not skipped on win32, so Windows CI goes red on the first push. | Open with `'r+'` (it does not truncate; POSIX behaviour is unchanged), or fsync the write stream's own fd before it closes. Add no win32 skip. |
| M1 | Major | committed `src/vscode/moving.js:83` (`isRunning`), `:126` (`running` filter); WIP `moving.js:104,120` | Move treats a session as running only when `r.pid && host.alive(r.pid)`. The same release adds `model.isLiveJob` ("working or blocked without a pid counts as running", CHANGELOG Fixed #2), but Move does not use it. | A background job that is working with no pid in the listing is neither stopped nor refused. Its process keeps appending to the original transcript while it is copied. Lines written after the copy end up only in the trashed original. On Windows the rename into trash can fail with `EBUSY` mid-move. This contradicts the CHANGELOG claim. | In `isRunning` and in `classify`/`run`, count `model.isLiveJob(r)` as running. For a live job without a pid: stop it through its job id and wait on its state, or refuse with "still working; stop it first". Add true/false cases to `move-here.test.js`. |
| M2 | Major | `src/core/move.js:182-188` (`trashOriginals`), `src/core/trash.js:454-468` (`restore`) | After a move, the original sits in Familiar's trash, and the CHANGELOG says it is "restorable with Restore Deleted Session". `restore` only checks that the original paths are free. It does not know that a copy with the same session id now lives in another project folder. | Move then Restore leaves the same session UUID in two project folders. `dedupeBySession` shows only one of them, and which one `claude --resume <id>` picks is undefined [UNVERIFIED: CLI behaviour with duplicate ids]. Edits then diverge silently. | Record `movedTo: <target project rel>` in the move's manifest. `restore` of such an entry refuses while the copy exists, or offers "Move back", which runs `moveSession` in reverse and trashes the copy. Label move entries as "moved" in the Restore picker. |
| M3 | Major | `package.json` (`familiar.background.groupBy`, default `folder`); `CHANGELOG.md:13-26`; `README.md:90,122` | The default grouping changed from the user's custom groups to folders. The CHANGELOG does not mention folder grouping, aliases, Markdown tooltips, the new setting or the four new commands. It still says "35 commands and 11 settings", but HEAD has **39 commands and 12 settings** (counted from `git show 1e2206b:package.json`). The README also says 35 and its settings table lacks `background.groupBy`. | Users who built custom groups in 0.1.0 upgrade and find them gone from Background with no note in the release notes. The Marketplace page and the release notes are wrong. | (a) One-time migration on activation: if `store.groups` is non-empty and `groupBy` was never set, write `custom`. (b) Add CHANGELOG Added/Changed entries for folder grouping, aliases, tooltips, the setting and the commands. (c) Recompute the counts after D2–E. (d) Make `manifest.test.js` assert that the CHANGELOG/README counts equal the manifest counts. |
| M4 | Major (cross-branch) | WIP `wip/no-kill-pending: src/vscode/handoff.js` (`confirmStopBusy`, `handToPanel`) vs `src/vscode/moving.js:87-96` (`stopRunning`) and main WIP `batch.js` | The no-kill-pending guard is added only to `handToPanel`. Move (single, batch, drop) stops sessions in its own copy of the stop + `waitForExit` loop, and its dialog says only "a step in progress is interrupted". | After both branches merge, Move and the batch Stop-and-Move still kill sessions' pending background agents and commands without warning, which is the incident the branch exists to fix. | Extract one `stopForHandoff(row, { ask })` in `handoff.js` that does the pending-work check, the confirmation, the stop and the wait. Make Moving and GroupActions call it, and delete `Moving.stopRunning`. Include `tasks.keptReason(pending)` in the Move confirm detail. |
| m1 | Minor | `src/core/lock.js:249-251,298` | The lock folder is `<os.tmpdir()>/familiar-locks`. On Linux that is the shared `/tmp`; the first user owns the folder, and for every other user `isOwnFolder` is false, so the lock is silently a no-op. | A second Linux user on the same host gets no cross-process protection, which brings back the double start. macOS and Windows temp folders are per user, so they are not affected. | Use `familiar-locks-<uid>` when `process.getuid` exists, or the extension's `globalStorageUri`. |
| m2 | Minor | `src/core/move.js:141,161-163`; `moving.js:28` | The tmp name is fixed (`<id>.jsonl.tmp`). A leftover tmp from a crash or window reload mid-copy makes `checkMove` throw `EEXIST`, which the UI shows as "the target folder already has this session. Nothing was changed." | That session can never be moved again, and the message names the wrong cause. Fixing it means deleting a file in `~/.claude/projects` by hand. | Use a unique tmp name (`<id>.<random>.jsonl.tmp`, still created with `wx`) and remove stale `*.jsonl.tmp` files of this id older than 10 min. Give a leftover tmp its own error code and text. |
| m3 | Minor | `src/core/grouping.js:94,63,102` | `existsSync` runs on the extension-host thread for each uncached ancestor (up to 64) every 60 s TTL, and the `known` map is never pruned. | A session whose cwd is on a disconnected SMB or UNC path or a dead NFS mount can block the extension host (all extensions) for the OS timeout on a render. The map grows with every distinct directory ever seen. | Skip the `.git` walk for UNC and network roots, or precompute roots asynchronously after a listing and render from the cache. Prune expired entries on each `repositoryOf` pass, or cap the map at about 4× the session count. |
| m4 | Minor | `src/core/model.js:26` (`TOOLTIP_VALUE_CHARS = 120`), `src/core/text.js:11-14` | `cleanDisplay` cuts values at 120 characters with no ellipsis and collapses repeated spaces. | Tooltip Folder and Prompt values are truncated silently: a long Windows path loses its most specific tail and looks complete. A path that contains double spaces is shown wrong. | Add an ellipsis when cut. For paths, use a middle ellipsis (like `parentLabel`) or no limit for Folder. Do not collapse spaces inside a path. |
| m5 | Minor | `src/core/model.js:398` | `isArchived` exempts only `s.pid`, not `isLiveJob(s)`. | A job blocked on input, with no pid in the listing and last activity older than 14 days (the new default), is auto-archived and hidden from Background. | `if (!days \|\| s.pid \|\| isLiveJob(s)) return false;` plus a test. |
| m6 | Minor | `src/vscode/extension.js` (`noticeMovedToPanel`), `src/vscode/handoff.js` (`handed`) | `handed` is per extension host. A hand-off that Familiar does in window A is announced in window B as "moved … to the chat panel of another window". | The CHANGELOG says "Familiar's own hand-offs are not announced", which holds only per window. A user with two windows gets a notice for their own click. | Either reword the CHANGELOG ("hand-offs made in this window"), or skip `inOtherWindow` rows whose session was handed off through the shared `pending/` channel. Recommendation: reword now, because it needs no new IPC. |
| m7 | Minor | `test/vscode/background-notice.test.js:18-19,62,146`; `test/core/lock.test.js:16-18,141-158` | Fixed sleeps: `SETTLE_MS = 100` after a poll, then a real 1.2 s delay. The 4-process lock race assumes every child acquires within `HOLD_MS = 1500` of the first. | Flaky under load, for example on a busy Windows runner. In the notice test a slow poll asserts too early. In the lock test, a child that starts after the holder released gets `held` twice. | Await the poll's completion (expose the `pollAgents` promise, or `waitFor` on the notice count). Inject a clock for the `settle` cutoff. Children wait on a barrier file and hold until the parent writes a release file. |
| m8 | Minor | `test/vscode/folder-groups.test.js:13` (`REPO`), with the real `RootFinder` | The expected group labels depend on the checkout's own `.git` being found above the fixture. | Verified: run from a `git archive` copy (no `.git`), **3 tests fail** (`actual 'solo'`, `expected 'head_1e2206b'`). Any tarball or source-package test run fails. | Create a `.git` marker inside the scratch fixture, or inject `fsImpl` into the finder through the harness. |
| m9 | Minor | `src/core/move.js:130-143` (`namesOf`) | The transcript path is rebuilt here instead of reusing `sources.transcriptOf`, which `wip/no-kill-pending` is changing to take a path flavour. Severity is Minor rather than Major because it is a single `path.join`; the encoding itself is reused through `model.encodeProjectDir`. | The two copies can drift, for example when the win32 flavour is used in only one of them. | Use `sources.transcriptOf(sessionId, from, configDir)` and `...(to)`, and derive `srcDir` and `dstDir` with `path.dirname`. |
| n1 | Nit | `src/core/grouping.js:175-176` | `Math.max(...array)` and `Math.min(...array)` spread every session of a group as call arguments. | `RangeError` above roughly 100k sessions in one group (theoretical). | A single `reduce`. |
| n2 | Nit | main WIP `src/core/model.js` (`sameFolder`) | `sameFolder` repeats the predicate inside `canOpenInPanel`. | Duplicated logic. | `canOpenInPanel = folders.some((f) => sameFolder(s.cwd, f, p))`. |
| n3 | Nit | main WIP `extension.js` (`knownFolders`) | `knownFolders` builds full folder groups (sort plus descriptors) to get root paths. | Wasted work on each Move to Folder (on demand only). | Add `grouping.rootsOf(sessions, opts)`, which returns the unique roots in O(n). |

## Cross-OS checks (verified by reading code and tests)

| Case | Result |
|---|---|
| Sibling prefix `/w/repo2` vs `/w/repo` | Correct: `ids.isInside` uses `path.relative`. Tested in `move.test.js:74`, `grouping.test.js:41,105,119,199,299,334`. |
| Windows case-insensitive matching | Correct for containment (`path.win32.relative` folds case) and for keys (`rootKey` lowercases win32). On macOS (case-insensitive APFS), roots and alias keys are case-sensitive (nit). |
| Moves that differ only in case or encode to one project folder | Safe: `ESAME` for an identical encoding, `EEXIST` for a case-only difference (same physical folder). No data loss. |
| CRLF, last line without LF, invalid JSON, nested `cwd`, escaped keys | Byte-preserving: `rewriteLine` and `cwdSpan` follow JSON.parse's last-key-wins rule. |
| fsync on Windows | Fails, see B1. |

## Complexity

| Path | Bound | Verdict |
|---|---|---|
| `moveSession` | O(B) time over B transcript bytes, O(L + 64 KiB) space for L the longest line | OK |
| `folderGroups` per render | O(n·depth) on the first lookup, O(n) cached, plus O(n log n) for sorts | OK; sync fs is m3 |
| `noticeMovedToPanel` per poll | O(n) | OK |
| Move CLI concurrency | `mapLimit(…, 4)`; stop and rm run in sequence per item | OK (≤ 4) |
| Refresh per batch | One `refresh()` in `finally` | OK |

## Merge conflicts: main ↔ `wip/no-kill-pending`

The branch is based on `1404150` and lacks `1e2206b` (tooltips). Its edits are uncommitted:
`src/core/{index,sources,tasks}.js`, `src/vscode/{extension,handoff}.js`.

| File | Textual conflict | Semantic risk | Resolution |
|---|---|---|---|
| `CHANGELOG.md` | Certain: both add 0.1.1 entries and the command/setting count line | Wrong counts | Union of the entries; recompute counts from `package.json` (M3d makes this a test) |
| `package.json` | Likely if the branch adds a setting or command | Count drift | Union of the entries; one version line |
| `README.md`, `docs/*` | Likely (counts, settings table) | — | Union; recompute |
| `src/vscode/extension.js` | Possible: the branch edits the core destructure line, `noticeMovedToPanel` and `pollAgents`; main WIP edits imports, tree options, Moving deps and commands | `pendingTracker.observe` adds transcript-tail reads per poll | Keep both. Check that `observe` is throttled (`MIN_REREAD_MS` 15 s) and bounded (4 MiB tail per running session) |
| `src/vscode/handoff.js` | Unlikely (main WIP does not touch it) | **High: M4** | Move the guard into a shared stop helper used by Moving and GroupActions |
| `src/core/sources.js` | Unlikely | m9 | `move.js` should call the new `transcriptOf` |
| `src/core/index.js` | Clean (one added line) | — | — |
| `test/vscode/fake-vscode.js`, `harness.js` | Possible if the branch adds fakes | — | Union |

**Recommendation:** finish and commit D2–E on main. Then rebase `wip/no-kill-pending` onto main (rebase, not merge, to
keep history linear before the release PR) and apply M4 during the rebase. Run the end-of-unit tests once after the
rebase.

## Checks run

| Command | Result |
|---|---|
| `git archive 1e2206b` → `.cache/familiar-0.1.1-reviews/head_1e2206b/`, `nice -n 10 node --test --test-concurrency=4 "test/**/*.test.js"` | Without `.git`: 3 fail (m8). With a `.git` marker: **402 tests, 401 pass, 0 fail, 1 skipped**, 6.0 s |
| `node esbuild.js` (same copy) | exit 0 |
| Linter | None configured (`package.json` scripts: build, test, package) |
| Running the tests in the main working tree | Not used as evidence: it holds uncommitted D2–E edits (`ReferenceError: Cannot access 'deletion' before initialization` at `extension.js:405`, an in-progress state) |

## Open questions

1. The side folder `<id>/` (subagent transcripts) is copied verbatim, so its records keep the old `cwd`
   (`move.js:173-179`). Does the chat panel or `--resume` read subagent `cwd`? If yes, apply `rewriter` to `*.jsonl` in
   the side folder too.
2. `encodeProjectDir` and Claude Code's encoding for paths longer than 255 bytes and for non-ASCII paths: was this
   checked only against public behaviour? [UNVERIFIED]

## Positives

The rewrite is streaming and byte-exact, creates are exclusive with rollback that removes only its own files, the
lock fails open on purpose with a documented race, tooltips are untrusted Markdown with backtick-safe code, and the
tests cover true and false cases for sibling prefixes, win32 paths and live-job states.

## Sources

- Windows fsync on a read-only handle returns EPERM: https://github.com/moyai-ai/pi-session-hoarder/issues/6 ,
  https://github.com/Yeachan-Heo/oh-my-codex/issues/3744 , https://github.com/apache/maka/pull/4520 (accessed 2026-12-19).

---

## Delta review e5b8343

- Date: 2026-12-19
- Range: `1e2206b..e5b8343` (9 commits: `6e48a46` … `e5b8343`; 27 source and doc files, +1,597 / −448). `wip/no-kill-pending`
  is merged into main (`113d57b` is on main) and the branch no longer exists.
- Read: `src/core/{tasks,target,lock,model,text,sources}.js`, `src/vscode/{moving,batch,stopjob,handoff,tabs,views,deletion,extension}.js`,
  CHANGELOG, README, `test/vscode/{docs-counts,manifest,move-here,folder-groups}.test.js`.

### Verdict

**Approve with changes.** B1, M2, M3, M4 and most minors are resolved or moot. Two majors remain, D1 (a leftover of M1)
and D2 (new). Each is a small, local fix with a test. No full re-review is needed: a diff check of D1, D2 and D3 is enough.

### Status of the first-round findings

| # | Status | Evidence |
|---|---|---|
| B1 | Moot | `src/core/move.js` is removed. Move runs `claude --resume <id> --bg -- "/cd <realpath>"` (`moving.js:204`) |
| M1 | **Partly resolved** | Move: `classify` uses `isRunningJob` (`moving.js:128`), `isRunning` uses `isLiveJob` (`:109`). Batch: `hasProcess = isRunningJob` (`batch.js:15`). Archive: `isLiveJob` (`model.js:464`). Stop: `stopJob` waits on the listing when there is no pid (`stopjob.js:17-24`). **Not resolved** in `handToPanel` and in rename: see D1 |
| M2 | Moot | No trash copy any more; `/cd` keeps a single transcript |
| M3 | Resolved | One-time migration `keepCustomGroups` (`extension.js:282-289`; groups or assignments present and no explicit setting → `custom`). CHANGELOG and README say 48 commands and 12 settings, which matches the manifest. `test/vscode/docs-counts.test.js` asserts the README and CHANGELOG counts against the manifest |
| M4 | Resolved | One `createStopJob` (`stopjob.js`) used by handoff, Moving, GroupActions, Deletion and rename. The guard `tasks.checkStop/canStopSafely` runs on hand-off (`handoff.js:219`), Move (`moving.js:138`, skip), Stop All (`batch.js:40`, skip), Kill and Kill All (`batch.js`, confirm), Stop, Restart and Kill (`extension.js:560,654,663`, confirm with `lossNote`), Delete (`deletion.js:113`), rename (`extension.js:548`). The explicit Stop command uses `actOnJob('stop')` with a confirmation, which is fine because it is not a hand-off |
| m1 | Resolved | `familiar-locks-<uid or sanitised user>` (`lock.js:23-28`) |
| m2, m9 | Moot | `move.js` removed |
| m3 | Deferred to 0.1.2 (accepted) | Async git-root lookup |
| m4 | Resolved | `clip` with an ellipsis for tooltip values (`model.js:28-29,186`) |
| m5 | Resolved | `model.js:464` |
| m6 | Deferred to 0.1.2 (accepted), but the CHANGELOG still claims it | See D6 |
| m7 | Deferred to 0.1.2 (accepted) | Fixed-wait tests |
| m8 | Resolved | Fake `.git` per fixture folder (`folder-groups.test.js:33-36`). Verified: the suite passes from a `git archive` copy with no `.git` |
| n1 | Open (nit) | `grouping.js:175-176` still spreads into `Math.max` and `Math.min` |
| n2, n3 | Open (nit) | `canOpenInPanel` does not reuse `sameFolder`; `knownFolders` builds full groups (`extension.js:487`) |

### New findings

| # | Severity | Location | Finding | Consequence | Suggested fix |
|---|---|---|---|---|---|
| D1 | Major | `src/vscode/handoff.js:216-217` (`if (s.pid)`); `src/vscode/extension.js:498,548` (rename: `if (s.pid)`, `s.pid ? checkStop`) | `handToPanel` refreshes the row, then guards and stops only when `s.pid` is set. A background row that the list shows as working or waiting with no pid (the case `isLiveJob` exists for) skips the guard, `confirmStopBusy` and `stopJob`, and goes straight to `panelOpen`. Rename blocks `working` but not `waiting` without a pid. | A click (`open` → `handToPanel`, `handoff.js:317-318`) on such a session opens a live session in the panel. The code's own comment (`moving.js:5-6`) says that forks a new id or is refused. The no-kill guard is bypassed for exactly the rows the CHANGELOG says now "count as running". | Gate on `model.isRunningJob(s)` in `handToPanel` and in `renameViaCli` and `rename`. `stopJob` already handles a missing pid. Add a lifecycle test: a `bgRow({ pid: undefined, state: 'working' })` click asks first, and is stopped or kept, never opened while live. |
| D2 | Major | `src/vscode/moving.js:210-211,255,316-322` | After `/cd`, a session that was a background job keeps the job `/cd` created (`stale` excludes `row`). With `open: true` (Move to This Window's Folder, or a click with `otherFolderOpen = move`), `openHere` then calls `handoff.panelOpen` directly, without the stop that `handToPanel` does. For a saved session, the `/cd` job is removed with `rm`, but nothing waits for its process to exit before `panelOpen`. | If the `/cd` job's process is still alive (a `--bg` session normally stays up waiting for input) [UNVERIFIED against the real CLI; the fakes in `move-here.test.js:48-60` do not model a live pid], the panel resumes a live session, which forks a new id or is refused. The user ends up with a duplicate or a failed open right after a "successful" move. | In `openHere`, route through `handoff.handToPanel(row)` with the listing row from `waitForTarget`, so the stop and guard apply. For the saved case, use `stopJob(row)` before `rm`. Add a test where the `/cd` row has a live pid and assert a stop before `openExternal`. |
| D3 | Minor | `src/vscode/handoff.js:214` | `listing.find(...)` takes the first row of the session. With a background row and a panel row both listed (dedupe keeps every row with a pid), the order decides whether the early return fires. | If the background row comes first, an open in a panel can be missed and the background job is stopped under it. | `const rows = listing.filter(...)`. Return when `rows.some((x) => x.inPanel \|\| x.inOtherWindow)`; otherwise use the background row. |
| D4 | Minor | `src/vscode/moving.js:204`, `src/vscode/cli.js:34-38` | `/cd` runs with `cwd` = the session's own folder. If that folder was deleted or renamed (a common reason to move), `execFile` fails with `ENOENT`, which `cliMessage` reports as "claude CLI missing". | A misleading error, and sessions of a deleted folder cannot be moved. | Check that `s.cwd` exists before `runClaude`, and say "the session's folder no longer exists; recreate it to move the session". Optionally fall back to a terminal. |
| D5 | Minor | `src/core/model.js:296-304` (`dedupeBySession`), `src/vscode/batch.js:15,94` | `dedupe`'s `live` set uses `pid` only, so a working row without a pid competes on recency with stopped rows and can be hidden (then removed by Remove's `hiddenJobs`). Batch Kill counts no-pid live jobs as eligible but calls `host.killProcess(undefined, …)`. | A rare hidden live row. Kill All reports spurious failures for no-pid jobs. | Build `live` from `isRunningJob`. Make Kill's `eligible` require `s.pid`, and count the others as "no process id". |
| D6 | Minor | `CHANGELOG.md:18` | "Familiar's own hand-offs are not announced" holds only per window. m6 is deferred. | The release notes overclaim. | Reword to "hand-offs made in this window are not announced" until 0.1.2. |
| D7 | Minor (question) | `src/vscode/moving.js:204` | `/cd <path>` is passed unquoted. Does Claude Code's `/cd` take the rest of the line as the path, including spaces (`C:\Users\John Doe\proj`)? [UNVERIFIED] | If not, the move fails: `waitForTarget` times out after 20 s with "did not move". Safe, but the feature breaks for paths with spaces. | Run one manual check on each OS with a folder whose path has spaces and non-ASCII characters, then add the confirmed behaviour to `docs/qa/lifecycle-matrix.md`. |
| D8 | Nit | `src/core/model.js:462` | The archive mark is ignored, not removed, once the transcript is newer. A running session archived by hand returns on its next write. `familiar.archived.<key>` entries stay in the memento for good. | Store growth of one key per session ever archived. Possibly surprising UX for a working session archived by hand. | Delete the stale mark when it is detected (one store write), or document it. |

### Lifecycle fixes in e5b8343: correctness and cross-OS

| Fix | Verdict | Notes |
|---|---|---|
| Tab ↔ session matching (`panelChatWithLabel`, `tabs.js:20-25,40-41`) | Correct | Pure string match on the tab label, the same on every OS. The fallback to all open chats when no name matches keeps the old behaviour |
| Fresh listing before a stop (`handoff.js:213-216`) | Correct, with gaps | D1 (no-pid live) and D3 (first row only). A failed listing falls back to the stale data, which is acceptable |
| Dedupe of stopped duplicates plus `withHiddenJobs` (`model.js:296-313`), Remove takes every job (`extension.js:666-674`) | Correct | O(n). D5 covers the edge case |
| Tree ids carry the job id (`views.js:17-18`) | Correct | Unique when two running jobs share a session. Side effect: the row id changes when the job id changes (selection and focus are lost) |
| Archive clamp (`model.js:463-464`) | Correct | NaN, negative, 0 and Infinity all mean never |
| Archive-mark clearing with 2 s slack (`model.js:462`) | Correct | The 2 s covers FAT/exFAT 2 s mtime granularity and local clock jitter; it does not cover a network file system or WSL clock skew (acceptable). D8 |
| Recovery follows `keepOnClose` and trust (`extension.js:765-766`) | Correct | — |
| Double start guarded in `openInTerminal` (`handoff.js:150-175`) | Correct | Per window (`handing`) and across windows (lock). The lock is released in `finally` |
| Lock per user (`lock.js`) | Correct on Linux, macOS and Windows | — |
| Target validation (`target.js`) | Correct | No shell anywhere: `spawnPlan` never uses cmd.exe (`host.js:104-117`, `shell: false`), and the realpath is re-checked after resolving |

### Checks run

| Command | Result |
|---|---|
| `git archive e5b8343` → `.cache/familiar-0.1.1-reviews/head_e5b8343/` (no `.git`), `nice -n 10 node --test --test-concurrency=4 "test/**/*.test.js"` | **551 tests, 550 pass, 0 fail, 1 skipped**, 13.4 s (log: `test_run_e5b8343_nogit.log`). The orchestrator's 551/551 presumably counts the skipped test as passing |
| `node esbuild.js` | exit 0 |

### Conditions to close

1. Fix D1 and D2, each with the test named above.
2. Reword the CHANGELOG line (D6).
3. D3, D4, D5 and D7 may go to 0.1.2 if recorded. D7 needs one manual check before release if paths with spaces are in scope.

---

## Closing review 2372ba0

- Date: 2026-12-19
- Range: `e5b8343..2372ba0` (1 commit, 19 files, +515 / −115). Only this diff was reviewed.

### Verdict

**Approve.** D1, D2, D3, D5, D6 and D8 are resolved, each with a test. D4 is deferred to 0.1.2 (accepted). The security items
L-4 (notification sink) and L-7 (regular-file opens) are correct on all three OSes. The nits below do not block the release.

### Finding status

| # | Status | Evidence |
|---|---|---|
| D1 | Resolved | `handToPanel` gates on `model.isRunningJob(s)` and copies `waitingFor` from the fresh row (`handoff.js:216-222`). Rename uses `isRunningJob` for both the stop and the guard (`extension.js`, `renameViaCli` and `rename`). Tests: `delta-fixes.test.js:26,43,73` |
| D2 | Resolved | `moveOne(…, { keepJob: single && open })` keeps the `/cd` row and returns it. `openHere(row)` goes through `handoff.handToPanel(row)` (guard, `stopJob`, panel, then `rm`), or attaches in a terminal without the extension. For a saved session with no panel, the `/cd` job is stopped with `stopJob` before `rm`, and `rm` is skipped if the stop fails (`moving.js:211-217,254-255,321-328`). Test: `move-here.test.js:347` |
| D3 | Resolved | Every row of the session is considered: a panel row anywhere returns; rows with no background row return (`handoff.js:216-219`). Test: `delta-fixes.test.js:57` |
| D4 | Deferred to 0.1.2 (accepted) | — |
| D5 | Resolved | `dedupeBySession` treats `pid \|\| isLiveJob` as running (`model.js:297-306`). Kill All requires a pid, and the others count as skipped (`batch.js:92-93`). Test: `delta-fixes.test.js:89` |
| D6 | Resolved | CHANGELOG reworded: "Hand-offs made by Familiar in this window are not announced (another window's are, until 0.1.2)" |
| D7 | Open question (unchanged) | `/cd` with an unquoted path that contains spaces: needs one manual check per OS before release if such paths are in scope |
| D8 | Resolved | `model.clearedArchiveMarks` plus `dropClearedArchiveMarks()` on each poll deletes cleared marks (one store write, only when any exist; O(K + n)). Test: `delta-fixes.test.js:110` |
| L-4 | Correct | `src/vscode/notify.js`: the message goes through `forNotice` (1,000 characters); the modal `detail` is cleaned line by line (500 characters per line); button labels and options are kept. `notify.test.js:15` fails if any source file calls `vscode.window.show*Message` directly |
| L-7 | Correct, cross-OS | `util.openRegular`: `O_RDONLY \| O_NONBLOCK \| O_NOFOLLOW` where defined (both default to 0 on Windows), then `fstat().isFile()`, otherwise close and `ENOTREG`. Used by `host.readRange`, `host.readTail` and `tasks.pendingBackgroundWork`. `readTail` now stats the open handle (no stat-then-open race). Test: `regular-files.test.js` |

### Nits (non-blocking, for 0.1.2)

| # | Location | Note |
|---|---|---|
| C1 | `src/vscode/moving.js:255` → `handoff.handToPanel` | Right after `/cd`, the job may still be listed as `working` while it processes the command. The no-kill guard would then show the "still busy" dialog after a successful move. [UNVERIFIED timing with the real CLI.] If it is seen in manual QA, make `waitForTarget` also wait for a non-working state (bounded by `MOVE_TIMEOUT_MS`). |
| C2 | `src/core/util.js` (`openRegular`, `O_NOFOLLOW`) | A transcript file that is itself a symlink now fails with `ELOOP` on Linux and macOS: the title and state scans and the background-work check treat it as unreadable. This is intended for safety; worth one line in `docs/troubleshooting.md`. Symlinked parent folders (for example `~/.claude`) are not affected. |
| C3 | `src/vscode/handoff.js:219` | A session listed only as a terminal (interactive) row returns silently from `handToPanel`. A short notice ("running in a terminal") would explain why nothing happened. |

### Checks run

| Command | Result |
|---|---|
| `git archive 2372ba0` → `.cache/familiar-0.1.1-reviews/head_2372ba0/` (no `.git`), `nice -n 10 node --test --test-concurrency=4 "test/**/*.test.js"` | **570 tests, 569 pass, 0 fail, 1 skipped**, 17.1 s (log: `test_run_2372ba0_nogit.log`) |
| `node esbuild.js` | exit 0 |

The request-changes verdict of the first round is closed.

---

## Closing check 8659b9f (C1)

- Date: 2026-12-19
- Range: `2372ba0..8659b9f` (1 commit, 8 files, +94 / −9). Only this diff was reviewed.

### Verdict

**Approve.** C1 is fixed with a narrow exception. C2 is now documented (`docs/troubleshooting.md`, "A transcript is not
read").

### What was checked

| Point | Result |
|---|---|
| Scope of the exception | `ownCdJob` is set in exactly one place: `Moving.openHere`, `handToPanel(row, undefined, { ownCdJob: row.id })` (`moving.js:327`), with the id of the job that `waitForTarget` listed in the target folder after Familiar's own `/cd`. Every other caller passes no option, so the guard is unchanged for them |
| Exception condition | `session.id === ownCdJob` and status `idle` or missing, and only the `working` state is excused. A positive pending count still blocks (`tasks.js:150-154`). `/loop`-style working+idle jobs stay protected because they never carry the option |
| Tests | `test/core/tasks.test.js`: 3 true cases (idle, unknown pending, no status) and 6 false cases (no option, another job, `busy`, pending 2, `ownCdJob` undefined, plus the `pendingCount` value). `move-here.test.js`: Move → panel with the `/cd` job listed working+idle |
| Side effects | `checkStop(session, options)` now forwards `options` to `pendingFor`, which reads only `configDir` and `fsApi`; the extra key is ignored. No behaviour change for other callers |
| Run | `git archive 8659b9f` (no `.git`), `nice -n 10 node --test --test-concurrency=4`: **575 tests, 574 pass, 0 fail, 1 skipped**, 17.3 s (`test_run_8659b9f_nogit.log`). `node esbuild.js`: exit 0 |

### Nit (non-blocking, 0.1.2)

| # | Location | Note | Fix |
|---|---|---|---|
| C4 | `src/vscode/handoff.js:220-222` | `current = rows.find((x) => x.kind === 'background')` takes the first background row of the session. The refreshed `pid`, `state` and `status` can then come from another job than `s.id`, for example an old job whose `rm` failed after a move, while the guard and `stopJob` use `s.id`. Low risk: the old job was stopped before `/cd`. | Prefer the row with the same id: `rows.find((x) => x.kind === 'background' && x.id === s.id) \|\| rows.find((x) => x.kind === 'background')` |

The review of 0.1.1 is closed: no open blocker or major finding.
