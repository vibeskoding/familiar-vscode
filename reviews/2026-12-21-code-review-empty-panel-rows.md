# Review: 6b52ccb "List a chat-panel process only when it holds a conversation"

- Base: 42bb355 (released 0.1.4). Worktree: `.cache/20261220_worktrees/hide-empty-panel-rows` (read only, not edited).
- Reviewer: tech-lead (independent; did not write the change). Date: 2026-12-21.
- Size: 10 files, +64 / -10 lines.

## Verdict

**APPROVE WITH CHANGES** - the fix is correct, fork-safe, and its new Background test is real; no blocker or major.
Three minor changes are worth doing before merge (F1 test that checks nothing, F2 shadowing invariant, F3 CHANGELOG
wording); the rest are optional.

## What the change does (verified)

`model.isOpenChat(s)` = `(inPanel || inOtherWindow) && sessionId && !empty` (`src/core/model.js:117`). It is used in
exactly two places, both display only:

| Call site | Before | After |
|---|---|---|
| `src/vscode/extension.js:123` `panelRows()` (feeds Background via `withPanelRows`) | panel/other-window rows with a sessionId | `isOpenChat` |
| `src/vscode/views.js:240` `ProjectsProvider.openGroup()` (Chat Panel group) | panel/other-window rows (no sessionId check) | `isOpenChat` |

Every mutating or hand-off path still reads the raw `inPanel` / `inOtherWindow` flags on `data.sessions` or on a fresh
listing, so a hidden ghost is still treated as "in a panel" everywhere a fork could happen:

| Path | Check | Changed? | Ghost still blocks a second process? |
|---|---|---|---|
| `handoff.handToPanel` | `src/vscode/handoff.js:331` raw, fresh listing | no | yes |
| `handoff.openInTerminal` / `open` | `src/vscode/handoff.js:257`, `:421` raw | no | yes |
| `handoff.toBackground` (keep-on-close) | `runsElsewhere` + `panelChatWithLabel` on fresh listing, `hasConversation` (`handoff.js:393-395`) | no | yes |
| `tabs.onChatClosed` | `src/vscode/tabs.js:20` raw `inPanel` | no | n/a (ghost never exits on a tab close; `waitForExit` 6 s, then nothing) |
| `tabs.onChatOpened` / `panelChatWithLabel` | `src/core/model.js:293` raw | no | yes |
| Remove / Delete / Move | `removal.js:288`, `deletion.js:20`, `moving.js:29-30` raw, fresh listing | no | yes |
| Reload recovery | `extension.js:850` raw | no | yes |
| `noticeMovedToPanel` / `movedToPanel` | `model.js:308` raw | no | unchanged notice behaviour |
| Rename block, `pick()` filters | `extension.js:601`, `:670-750` raw | no | unchanged |
| Badge | `extension.js:165` uses `background()` only | no | unaffected (panel state is never `waiting`) |
| Projects folder tree | `views.js:227-229` lists on-disk transcripts only | no | ghost was never there |

Keeping those raw is the right call: hiding is presentation, the guards must stay conservative.

## Findings

| # | Severity | Location | Finding | Consequence | Suggested fix |
|---|---|---|---|---|---|
| F1 | Minor | `test/vscode/lifecycle-matrix.test.js:251-254` | The new LC-A04 assertion `inChatSessions() == []` runs after `w.idle()`, which returns before the first `claude agents` listing has rendered. It passes on the base 42bb355 sources too (verified: 4 changed test files against base `src/` -> only the background-panel test fails). With an explicit wait for the listing it fails on base (`actual: [{ ... noTranscript: true, empty: true }]`) and passes on the fix. | The assertion gives false confidence; it would not catch a regression of `openGroup()`. | Before the assertion: `await waitFor(() => w.agentCalls() > 0, 'a listing'); await w.idle();` (or `await w.refresh()`), then assert. Verified this variant: fails on base, passes on 6b52ccb. |
| F2 | Minor | `src/vscode/views.js:88-91` with `src/vscode/extension.js:123` | `withPanelRows` used to shadow a background job row by every panel process of the same sessionId; it now shadows only by `isOpenChat` rows. If a panel process and a job ever share a sessionId while the panel row is `empty` (transcript stat fails, or cwd differs from the job's), the job row is shown with the full job menu (Stop, Kill, Remove, Move, Archive) instead of the panel row. The README promise "the panel row is shown, always" (`views.js:83-86`) is then conditional on a stat. No realistic path found (a ghost's sessionId is newly generated; a resumed chat has the transcript), and every destructive action re-checks raw flags (table above), so no fork. | Defence-in-depth regression of a documented invariant, on the exact case it exists for. | Shadow by all panel processes, render only real chats: pass both lists, e.g. `withPanelRows(live, panels, occupied)` where `occupied` = sessionIds of `data.sessions.filter(s => (s.inPanel \|\| s.inOtherWindow) && s.sessionId)`; drop a `live` row whose sessionId is in `occupied`, append only `panels`. Add a test: ghost panel row + running job with the same sessionId -> neither the job row nor the ghost is listed (or the job row shows, by explicit decision). O(n) either way. |
| F3 | Minor | `CHANGELOG.md:11` | The entry describes only the ghost. It does not say the user-visible side effect: a new chat tab is no longer listed under Chat Panel / Background until its first message is sent. | A user who opens a new chat and does not see it in Familiar files a bug. | Append: "A new chat now appears there once its first message is sent." |
| F4 | Minor | `src/core/sources.js:138-141` (unchanged, now load-bearing) | `withLastActivity` sets `empty: true` on any `stat` error (EACCES, EPERM, EMFILE, EBUSY), not only ENOENT. Before this change that hid only stopped job rows; now it also hides live, real panel chats, for one poll on a transient error (flicker) or permanently on a permission error. | A real open chat can vanish from Background and Chat Panel. | Set `empty` only for `ENOENT` / `ENOTDIR`; on other errors return `s` unchanged. Add a unit test with a stubbed stat error. Can be a follow-up bug story, since it predates 6b52ccb. |
| F5 | Minor | `test/core/model.test.js` (missing) | No unit test for `model.isOpenChat`, a filter predicate. | Truth table not pinned; a later edit (e.g. dropping the sessionId term) is caught only by slower view tests. | Table test: `undefined`, `null`, `{}`; inPanel / inOtherWindow / neither; sessionId present / missing / ''; `empty` true / false / undefined. Positive and negative per term. |
| F6 | Nit | `README.md:51`, `src/core/model.js:112-116`, commit body | "as Background already required of a job row": a job row needs a transcript only when it has no process (`extension.js:120`: `!(s.empty && !s.pid)`); a panel row now needs one even while it runs. Also "holds no conversation" vs. the actual test "has no transcript file": a slash-command-only chat has a transcript, is listed, but `hasConversation` says it is no conversation on close (LC-A04 case 2). | Slight doc imprecision only. | Say "has no transcript yet" consistently; drop or qualify the "as Background already required" clause. |
| F7 | Nit | `README.md:51` | "it appears once a message is sent" reads as if it applied to the ghost, which has no tab to send from. | Confusing. | "A chat-panel process with no transcript (for example one the Claude Code extension starts when a window opens, with no tab) is listed neither here nor under Chat Panel; a new chat appears once its first message is sent." |

## Edge cases asked for

| Case | Result after 6b52ccb | Assessment |
|---|---|---|
| Brand-new chat tab before its first message | Hidden from Chat Panel and Background until the next poll after the transcript file appears. Tab close starts nothing (same as before: `hasConversation` false). Lost: focus/rename-from-Familiar before the first message. | Acceptable; nothing useful can be done with an empty chat, the tab is in front of the user. Document it (F3). There is no reliable discriminator: the ghost and a new chat both have a generated name and no transcript. |
| Chat in another window | Same rule; stat uses this window's `configDir` and the row's cwd. Covered by the new test (`elsewhere(2, { noTranscript })`). | Correct. |
| Transcript in a different config dir | `transcriptOf` uses Familiar's `host.configDir()` (`host.js:28-31`, `CLAUDE_CONFIG_DIR` of this extension host). If the Claude Code extension ran its CLI with another `CLAUDE_CONFIG_DIR`, every panel chat would now be hidden. **[UNVERIFIED]** whether `claude agents --all` from Familiar would list such processes at all; if it does not, the case cannot arise. | Open question Q1. Same exposure already exists for Projects and job rows. |
| `empty` on any stat error | Yes (any error). | F4. |
| Transcript holding only slash commands | File exists -> listed as an open chat; on close not continued (`hasConversation` false, LC-A04 case 2 still passes). | Consistent with 0.1.4 behaviour; wording nit F6. |
| Ghost next to a job of the same session in `withPanelRows` | Job row would show with the full menu. | F2. |

## Test quality

- `test/vscode/background-panel.test.js:247-262`: real. Verified: with base `src/` and the new tests, this test fails
  (`✖ a chat-panel process with no transcript ...`), and passes on 6b52ccb. It covers this window and another window,
  Background and the Chat Panel group count. It could also assert the hidden ghost is not in Projects' folder tree
  (cheap).
- `test/vscode/harness.js:149-158` (`ensurePanelTranscript`): honest. Real panel chats have a transcript; the harness
  writes one only when the test did not opt out (`noTranscript`), never over an existing file, once per path
  (`seen` keyed by the full path under a per-activation `mkdtemp` config dir, so no cross-test leakage). Its only side
  effect is that `hasConversation` is now true for fixture panel chats, which can make close-tab tests start a job;
  a test that relied on "no transcript, so no start" would fail loudly, not pass silently. Full suite is green, so none
  did. It cannot mask a regression of the filter itself, because the new test opts out explicitly.
- `batch2.test.js:80`, `:182` and `review-fixes.test.js:235-236`: honest; they give the chats the transcript a real
  chat has and do not loosen any assertion.
- `lifecycle-matrix.test.js` LC-A04: the start-count assertions are unchanged and still meaningful; the added
  "no Chat Panel row" assertion is vacuous (F1).

## Checks run

| Command (in a copy: `.cache/20261221_empty-panel-review/fix`, `git archive 6b52ccb`) | Result |
|---|---|
| `npm ci` | ok |
| `nice -n 10 node --test --test-concurrency=8 "test/**/*.test.js"` | **804 tests: 803 pass, 0 fail, 1 skipped**; 61.2 s wall; peak RSS 141,832 kB; 32 % CPU (load before: 4.58 on 16 cores, 52 GB available) |
| Same 4 changed test files, `src/core/model.js`, `src/vscode/extension.js`, `src/vscode/views.js` restored to 42bb355 (copy `nofix`) | 123 tests, **1 fail** (the new background-panel test); LC-A04 passes on base (F1) |
| LC-A04 with an explicit wait for the first listing (both copies) | base: **fail** (ghost listed); 6b52ccb: **pass** |

No real `claude` command was run. The worktree was not modified.

## Engineering quality

- Complexity: `isOpenChat` O(1); both filters O(n) over listed sessions; `withPanelRows` stays O(n). Stated in the
  docstring. OK.
- `src/core/` stays free of `vscode` imports. No new dependency. No duplication: the predicate replaces two inline
  filters.

## Open questions

- Q1: Can the Claude Code extension run its panel CLI under a different `CLAUDE_CONFIG_DIR` than the VS Code extension
  host's environment, and does `claude agents --all` from Familiar list such processes? Cheapest check: on the owner's
  machine, set the variable only for the Claude Code extension and compare `claude agents --json --all` output.
  Options: (a) accept, document "transcripts are looked up in Familiar's config dir" (no cost); (b) treat a stat miss
  as "unknown" for panel rows when the process's cmdline has `--resume` (more code, platform-specific).
  **Recommendation:** (a) - the same assumption already underlies Projects and job rows.

## Notable positives

Display-only change with every fork guard left on raw flags; a test that fails without the fix; fixture change that
opts in to realism instead of loosening assertions.
