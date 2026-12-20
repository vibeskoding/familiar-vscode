# Fixtures of Claude Code's undocumented data shapes

Recorded for `test/core/contract.test.js`. Claude Code does not document these shapes; Familiar reads them anyway, so the
tests feed them through the real parsers and then break them one field at a time.

| Item | Value |
|---|---|
| CLI version at recording | `claude --version` printed `2.1.348 (Claude Code)` |
| Date | 2026-12-21 |
| Recorded by | A throwaway script (not committed) that printed only key paths, JSON types, counts and the values of a fixed allow-list of enum-like keys (`kind`, `state`, `status`, `bgIsolation`, `cliVersion`, `type`, `isMeta`, ...). It never printed any other value and never read a `providerEnv` value. |
| Sample | `claude agents --json --all`: 18 rows (16 background, 2 interactive). 16 `jobs/<id>/state.json` files. The 40 newest transcripts, each read from its first 64 KiB and its last 2 MiB (the rest of the tail Familiar reads is the same record kinds). |
| Versions in the sample | Job files: `cliVersion` 2.1.310, 2.1.332, 2.1.347 and 2.1.348 (2 of 16 jobs have no `cliVersion`). Transcript records: `version` 2.1.348 and 2.1.353. |
| Values | Every value in these fixtures is invented: ids, names, prompts, titles, paths, timestamps, tokens. No real path, name, title, prompt, session id or `providerEnv` value was copied. Folders are the placeholder `@@CWD@@`, which the test replaces by an absolute folder of its own. |

## Files

| Path | Shape recorded |
|---|---|
| `agents.json` | Rows of `claude agents --json --all`: background rows (`cwd`, `id`, `kind`, `name`, `sessionId`, `startedAt`, `state`, and when a process runs `pid` and `status`) and interactive rows (`cwd`, `kind`, `name`, `pid`, `sessionId`, `startedAt`, `status`; no `id`, no `state`). |
| `jobs/aa00000N/state.json` | A job's state file with the observed key set (all keys of the sample except `fan`, which Familiar does not read). Familiar reads `state`, `detail`, `needs`, `output.result`, `lastTerminalAt`, `updatedAt` (the `pickJob` allow-list) and `bgIsolation`. `cliVersion` is in the files but no code reads it in 0.1.7. `providerEnv` is `{}`: it may hold secrets, so no value is ever recorded. |
| `transcripts/<session id>.jsonl` | Transcript records: `user` and `assistant` records, `ai-title`, `custom-title`, `last-prompt`, `queue-operation`, launch results (`toolUseResult` with `backgroundTaskId`, or `isAsync` + `agentId`), `<task-notification>` texts, `forkedFrom: { sessionId, messageUuid }` on copied records, interrupt text, a question tool call, an API error record, meta and sidechain records. |

Session ids are `00000000-0000-4000-8000-0000000000NN`; job ids `aa00000N`; process ids 4243 to 4248 (no real process).
Which session is which is named by the `S` table at the top of the test file.

## Observed and synthetic

| Shape | Status |
|---|---|
| Row keys and types of background and interactive rows; `kind` `background` / `interactive`; row `state` `done`, `stopped`, `blocked`; `status` `idle`, `busy`; `pid` only while a process runs; `startedAt` an epoch number in ms | Observed |
| `state.json` key set and types; `bgIsolation` `none` (14 of 16 jobs; the 2 others have no such key); `state` `done`, `stopped`, `working` (the one job whose row says `blocked` has file `state: working` plus a `needs` string and an `output` object); `output` null or `{ result }`; `lastTerminalAt` missing on some jobs | Observed |
| Launch records: `toolUseResult` keys for a shell command (`backgroundTaskId`, `stdout`, `stderr`, ...) and an async agent (`isAsync: true`, `status: async_launched`, `agentId`, ...) | Observed |
| `<task-notification>` layout (`<task-id>`, optional `<tool-use-id>` and `<output-file>`, `<status>`, `<summary>`, optional `<note>`, `<result>`, `<usage>`, `<event>`); the same text in `user` records (with an `origin` object) and `queue-operation` records; `<status>` values `completed`, `failed`, `killed`, `stopped` (775, 40, 10, 20 in the sample); notifications without `<status>` (monitor events) | Observed |
| `forkedFrom` with `sessionId` and `messageUuid`; `ai-title` and `custom-title` records; `isMeta: true` and `isApiErrorMessage: true` (found in 58 and 9 of the 60 newest transcripts); both interrupt texts | Observed |
| Row `state: working` (a listed background row; only the state file showed `working` once) | Synthetic |
| State file `state: blocked` next to `needs` (job `aa000006`; Familiar's `summaryOf` expects it, but the one observed blocked job has file state `working`) | Synthetic |
| Row key `waitingFor` and its value `dialog` (read by `moving.js` and `model.stateOf`) | Synthetic: not observable without a running job that waits |
| `bgIsolation` value `worktree` (only `none` was seen) | Synthetic |
| `isSidechain: true` (0 of the 60 newest transcripts) | Synthetic |
| A `tool_use` named `AskUserQuestion` and a `<task-notification>` with status `running` | Synthetic (the names and the non-terminal status come from `src/core/`, not from the sample) |
| Titles, prompts, texts, paths, ids, timestamps, token counts | Synthetic |

## Re-recording for a new CLI version

1. Run `claude agents --json --all` and print, per row kind, the key paths, types and the enum-like values above.
2. Do the same for the `jobs/<id>/state.json` files of the listed jobs and for the head and tail of the newest transcripts.
   Never print a string value outside the allow-list and never read `providerEnv`.
3. Copy the shapes into new synthetic files under `test/fixtures/claude-<version>/`, keep the placeholder `@@CWD@@`, and
   point `FIXTURES` in `test/core/contract.test.js` at the new folder. A shape that changed shows up as a failing case.
