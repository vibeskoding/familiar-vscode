## SPK-P4 (stop): can one agent or one background task be stopped through a supported route, and what does stopping the job do?

Date 2026-12-22 (device time +07:00). Author `ui-agents`. Contract rows: FC-AGT-03, Q-3. CLI 2.1.348, model `haiku`, Linux.

## 1. Verdict

| Question | Answer |
|---|---|
| Is there a supported per-task stop? | **Yes, in the terminal screen only**: in the session's Background dialog (open with Down, then Enter, from an idle composer) the footer reads "↑/↓ to navigate · x to stop · enter to view"; `x` stopped exactly the selected shell or monitor and nothing else (section 3, run 1 and 3). No command, flag, JSON row or message outside the TUI does this. |
| Is there a per-agent stop? | **Not proven.** `Ctrl+X Ctrl+K` (twice within 3 s) stops **all** background sub-agents of the session, with the shells they started; the main thread's own shell kept running and the main thread resumed a turn (run 3). With one sub-agent that is "stop that agent", with two it is not. Stopping a row of the dialog that belongs to a sub-agent (a monitor) did not stop the sub-agent. |
| What does `claude stop <id>` do? | It stops the session (job). The conversation is kept (the row stays listed with `--all`, the transcript stays). **It did not kill the session's background shells**: both `sleep` processes were still running 30 s after the stop, orphaned (parent shell alive) (run 4). This contradicts the sentence in `src/vscode/handoff.js` ("Stopping it kills its background agents and commands") for shells. |
| Does `claude agents --json` expose agents or tasks? | **No.** One row per session only (`id`, `sessionId`, `name`, `status`, `state`, `pid`, `cwd`); the two shells and the sub-agent never appear (run 1, run 3). |
| Can the panel read the dialog to be sure what it presses? | Only through `claude logs <id>`, which prints the **raw terminal byte stream** (cursor moves and colour codes), not a screen. A parse is possible and fragile. |
| Safe route to build now? | **No.** The only route is a key sequence into the TUI; see section 5 for why and for the brief that would make it safe enough. The "Stop agent" button stays **disabled** with its reason. |

## 2. Safety of the spike (the orchestrator's condition set)

| Rule | How it held |
|---|---|
| Own sessions only | Two sessions, both started by `spike.js` with `--name famspike-stop-<n>`; ids `7859ef66` (famspike-stop-1) and `fd774c08` (famspike-stop-2) recorded in `logs/state.json`. |
| Temporary HOME, never the real `~/.claude` | Every child ran with `HOME=<repo>/.cache/20261222_stop-spike/home`; auth came from the token variable already in the environment (nothing copied, nothing printed). The folder was trusted by writing its own `.claude.json`. |
| No join with the session that runs the spike | The environment passed on has every `CLAUDE*` variable removed. |
| A wrong stop kills a job | `stopOwn(id)` in `spike.js` is the only stop: it refuses unless the id is in `state.json` **and** `claude agents --json --all` lists it with a `famspike-stop-` name, and it prints id and name first (`logs/step-stop-job.log`: `STOP check: id=7859ef66 name=famspike-stop-1 known=true`). |
| Keys into a tmux of the spike only | `tmux -L famspike-stop` (its own server and socket); the user's tmux was never touched. `tui-open` also runs the own-session check. |

## 3. Evidence (commands and output; raw logs in `logs/`)

Setup: `node spike.js start 1` ran `claude --bg --model haiku --name famspike-stop-1 --allowed-tools Bash -- "Use the Bash tool twice, each call with run_in_background true: first command 'sleep 280', second command 'sleep 281'. ..."` and printed `backgrounded · 7859ef66 · famspike-stop-1` (`logs/step-start.log`).

**Run 1, the session row and the tasks.** `node spike.js rows` (`logs/step-rows1.log`):

```
[ { "pid": 2839677, "id": "7859ef66", "kind": "background", "sessionId": "7859ef66-6aec-4ff9-a4ef-51c4cc0c08cf",
    "name": "famspike-stop-1", "status": "busy", "state": "done" } ]
```
`ps` showed `sleep 280` and `sleep 281`. No row for them.

**Run 2, the dialog** (`tmux send-keys Down`, then `Enter`; `logs/step-tui-down.log`, `step-tui-enter.log`). Footer before: `⏵⏵ auto mode on · ← for agents · 2 shells · ↓ to manage`; after Down: `2 shells · enter to view tasks`; after Enter:

```
  Background
  2 shells
  ❯ ● sleep 281   running
    ● sleep 280   running
      Earlier in this session (0)
  ↑/↓ to navigate · x to stop · enter to view · esc to close
```

**Run 2b, per-task stop.** `tmux send-keys x` with `sleep 281` selected. Before: `sleep 280` (pid 2840790) and `sleep 281` (pid 2840796). After 3 s: only pid 2840790 left; the dialog read `1 shell` and `❯ ● sleep 280 running`; the session row still `status busy`. The transcript gained a queue record:

```
<task-notification> ... <status>killed</status>
<summary>Task "Sleep 281 seconds in background" was stopped by the user</summary>
<note>When told to continue, leave this one off, even if no other work is left. ...</note>
```
Our ledger already reads `killed` as stopped.

**Run 3, a sub-agent session** (`node spike.js start 2 mixed`: one background `Agent` that runs `sleep 250`, one background shell `sleep 282`). The dialog (`logs/step-tui-mixed.log`):

```
  Background
  2 shells, 1 monitor
  ❯ ● Wait for the background 250 s sleep to finish   running · general-purpose subagent
    ● sleep 250                                       running · general-purpose subagent
    ● sleep 282                                       running
```
`x` on the first row stopped that monitor only; both `sleep` processes kept running and the agent line read `Agent "sleepy agent" is waiting on its own background work`. Then `Escape`, `Ctrl+X Ctrl+K` twice: the sub-agent line became `general-purpose  sleepy agent  stopped · 1m 32s · ↓ 32.6k tokens`, `sleep 250` (the agent's shell) was gone, `sleep 282` (the main thread's) kept running, and the main thread started a new turn.

**Run 4, whole-job stop.** `node spike.js stop-job 7859ef66`:

```
STOP check: id=7859ef66 name=famspike-stop-1 known=true
STOP 7859ef66 (famspike-stop-1)
$ claude stop 7859ef66
stopped 7859ef66
```
After 4 s, 14 s and 30 s: `sleep 280` still running (pid 2840790, parent shell 2840788 alive); the row stayed listed (`state done`) and the project folder kept the transcript. The same held for session 2: `claude stop fd774c08` left `sleep 282` running.

**Other routes read on the documentation (https://code.claude.com/docs/en/interactive-mode and /agent-view, read 2026-12-22):** `/tasks` and the dialog above (`x` per task); `Ctrl+X Ctrl+K` for all background sub-agents; Esc does not stop background agents; the `TaskStop` tool (the model calls it, so it needs a prompt: excluded by the rule that the panel never types one).

## 4. Findings that change what we have written

| # | Finding | Effect |
|---|---|---|
| F1 | `claude stop` leaves background **shells** running (orphans). | `handoff.js` and `tasks.js` say a stop kills background work. For shells that is wrong on 2.1.348; the guard is still right to warn (a sub-agent is in-process and does die), but the wording should not promise it. Not changed here (not my scope); flagged. |
| F2 | The Background dialog is the only per-task control; it identifies rows by their text only. | Two identical commands cannot be told apart by text. |
| F3 | `claude logs` is a raw byte stream. | No cheap way to confirm which dialog is open. |

## 5. Why no stop is built, and the brief that would

A stop from the panel would write Down, Enter, further Down presses and `x` through the hidden terminal. Each is unsafe alone: `x` outside the dialog types a letter into the draft; Down in an idle composer may walk the prompt history; rows are ordered by the CLI and named by text; the session may be waiting (never write: D-9); and the panel cannot read the screen. The button stays disabled with "Stopping one agent is not available in this version" (and the task variant).

**Proposed brief P-STOP-1 (not built; needs the owner's go):**

| Part | Rule |
|---|---|
| Scope | Shell and monitor tasks only (the rows proven to stop one by one). Not sub-agents (no per-agent route proven; `Ctrl+X Ctrl+K` stops all). |
| Preconditions | Session live, `status` idle, not waiting (`waitingFor` empty, D-9), composer draft empty, no queued message, the command text of the target unique among the session's running tasks. |
| Frames | Add `Down`, `Enter`, `Left`, and the single letter `x` to `input-frames.js` as named frames usable only by this flow; every other write stays refused. |
| Steps | Down, Enter; read `claude logs` and require the dialog text (`Background`, the target's command, `x to stop`) in the last frame; Down n times to the target (re-read after each press); `x`; confirm by the `<task-notification>` with `<status>killed</status>` in the transcript within 3 s; Esc to close the dialog. |
| Refuse and Esc | On any mismatch (dialog not found, target not unique, more rows than expected, timeout) send Esc once, report "Could not stop the task here" and offer the terminal step. |
| Tests | Fake attach with a scripted dialog (as `ci-check`), plus one real spike run per CLI version in the tested list; a drift of the dialog text disables the button. |
| Cost | About two days; the main risk is the parse of `claude logs`. |

**Recommendation:** keep the button disabled for 2.0; build P-STOP-1 for shell tasks only if the owner wants it, after the CLI offers a documented way (a verb or a JSON field) to address one task. Ask Anthropic for `claude stop <job> --task <id>`.

## 6. Cleanup (what was removed)

| What | How |
|---|---|
| Sessions `7859ef66` and `fd774c08` | both stopped with `claude stop` through `stopOwn` (the transcripts stay in the spike HOME under `.cache/20261222_stop-spike/`, git-ignored). |
| Orphaned shells | `sleep 280` (pid 2840790) and `sleep 282` (pid 2868992) ended with `kill -TERM`; their parent shells 2840788 and 2868991 exited with them. |
| Sub-agent and its shell | stopped during the run (`Ctrl+X Ctrl+K`). |
| tmux | the spike's own server (`-L famspike-stop`) closed; `tmux -L famspike-stop ls` says no server. |
| Daemon | the transient daemon this spike started (pid 2839582) and its spare pty hosts were gone after the stops; a second daemon (pid 2642042, cwd `20261222_latency/scratch`) belongs to another agent and was left alone. |
| Nothing in the real `~/.claude` was read or written. | |

Files: `spike.js` (driver with the own-session check), `logs/` (step outputs and `state.json`).
