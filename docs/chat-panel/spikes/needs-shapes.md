# Spike: the job-state `needs` line and the dialog text of each prompt kind

Run 2026-12-22 15:35 to 15:50 +07:00 (08:35 to 08:50Z), Claude Code CLI 2.1.348, `--model haiku --permission-mode default`, Linux, tmux 3.x. Follows
[`confirmations.md`](confirmations.md) (E1, E12) and answers the security review of the key route: which prompt kinds can Familiar identify
positively before it writes a key, and which cannot.

## 1. Method and safety record

| Item | State |
|---|---|
| Isolation | Temporary `HOME` and `XDG_*` under `.cache/20261222_needs/home` (a fresh `.claude/settings.json` with `{"worktree":{"bgIsolation":"none"}}` and the trust entry of the repository copied from the earlier spike's temporary HOME); `CLAUDE_*` session markers stripped; authentication through the token already in the environment (never printed). The owner's HOME, sessions and daemon were not used. |
| Sessions | `famspike-needs-<kind>` haiku background sessions, one per kind and run (ids in `.cache/20261222_needs/logs/sessions.log`). Each was answered with Esc (never approved), then `claude stop` and `claude rm` in the temporary HOME. Nothing ran that a prompt guarded. |
| Fields read | From `jobs/<id>/state.json` only `state`, `needs`, `detail`, `tempo` (the file can hold credentials; nothing else was read or stored). The dialog text is a `tmux capture-pane` of a real `claude attach <id>`. The tool input is read from the session's own transcript. |
| Default mode | The CLI's default permission mode is auto mode (session 1 of the first run ran `Bash echo ...` with no prompt). Every case passes `--permission-mode default`; a plain `echo` is allowed by the CLI itself, so commands that prompt write a file (`> out.txt`). |
| Scratch | `.cache/20261222_needs/` (git-ignored): `drive.py`, `probe_edit.py`, `logs/<kind>.json` (row, job fields, pane, unresolved calls). |

## 2. The `needs` line per kind

| Kind | `needs` (verbatim) | Tool input compared | Dialog (pane) | Transcript has the unresolved call while the prompt is open |
|---|---|---|---|---|
| Bash, one line | `approve Bash: echo famspike-hello > out1.txt` | `command` equal | "Do you want to proceed?" 1 Yes, 2 context, 3 auto mode, 4 No | yes |
| Bash, two lines | `approve Bash: echo one > a.txt echo two > b.txt` (each line break shown as a space) | `command` = `echo one > a.txt\necho two > b.txt` | not captured | yes |
| Bash, 460 characters | `approve Bash: echo xxxx... > long.txt` (all 460, not cut) | `command` equal after the prefix | not captured | yes |
| Bash, Unicode and quotes | `approve Bash: echo "héllo ☃" '$HOME' > u.txt` | not captured (equal by eye) | not captured | not captured |
| Write | `approve Write: <absolute path>/w1.txt` | `file_path` equal | "Do you want to create w1.txt?" 1 Yes, 2 accept edits, 3 No | yes |
| Edit | `approve Update: <absolute path>/e1.txt` (the label is `Update`, not `Edit`) | `file_path` equal (read from the resolved call) | "Do you want to make this edit to e1.txt?" 1 Yes, 2 accept edits, 3 No | **no**: 3 reads over 3 s show only the earlier Read; the Edit call is written when it is resolved |
| Read outside the project | `approve Read: /etc/hostname` | `file_path` equal | not captured | yes |
| WebFetch | `approve Fetch: https://example.com` (label `Fetch`) | `url` equal | not captured | yes |
| WebSearch | `approve Web Search` | the query is **not** in the line | not captured | not captured |
| MCP tool | `approve famspike - famecho (MCP)` | the arguments are **not** in the line | "About the famspike — Famecho Tool: ... Do you want to proceed?" 1 Yes, 2 don't ask again for this tool in this project, 3 No; the arguments are shown above it (`text: "hi"`) | not captured |
| Plan (ExitPlanMode) | `approve plan` | the plan is **not** in the line | the plan, then "Would you like to proceed?" 1 Yes, and use auto mode, 2 Yes, manually approve edits, 3 Tell Claude what to change | not captured |
| Question (AskUserQuestion), `waitingFor: input needed` | `answer: Which letter do you prefer? (A · B)` (question and option labels) | question and labels | "Ask · Pilihan" with options 1 A, 2 B, 3 Type something else | not captured |
| Task: the sub-agent's Bash | `approve Bash: echo sub-agent-ran > sub.txt` while the main session's unresolved call is the **Task** call | n/a | the sub-agent's command; 1 Yes, 2 always allow, 3 auto mode, 4 No | the Task call, not the Bash call |

Row for every kind above: `state: blocked`, `status: waiting`, `waitingFor: permission prompt` (`input needed` for the question); the job file says `state: working`, `tempo: blocked`.

Added 2026-12-23 (CLI 2.1.348, `--permission-mode plan`, own haiku sessions): a plan asked for in the first turn is in the transcript while its dialog is open (`ExitPlanMode` with `plan` and `planFilePath`). A plan asked for in the turn that follows a background agent's report is **not**: the line says `approve plan`, the row `permission prompt`, and there is no unresolved call for as long as the dialog is open. The plan is then in `plans/<slug>.md`; Familiar shows it for review only, with no key (`src/core/waiting-plan.js`).

## 3. What follows for the key route

| Finding | Consequence |
|---|---|
| The line of a Task or Agent call is the **sub-agent's** prompt (`approve Bash: ...` while the open call is Task). | A card for the open call must not use that line as its identity. Task and Agent are never confirmed (the security review's F-1). |
| A multi-line command is shown on one line with each break as a space. | `a\nb` and `a b` give the same line but are different commands. A multi-line command is never confirmed (F-2); its card is Deny only. |
| The label is the CLI's word, not the tool name (`Update` for Edit, `Fetch` for WebFetch). | One closed table of label and request per tool; a line with any other label, including `approve Edit:`, matches nothing. |
| Lines of WebSearch, MCP tools and plans carry no request; a question's line is answered by digit. | These are never confirmed by the line. They are answered by the hook route (B6, B7) or, for plans, questions and MCP grants, by route D once dialog signatures exist (B5, B9). |
| The Edit call is not in the transcript while its dialog is open. | The key route draws no card for an edit (no pending call): the hook route answers it. |
| The shape is observed on 2.1.348 only. | The key route confirms nothing on another version: 2.1.348 up to, not including, 2.2.0 (`shapesObserved`). The real-CLI leg re-runs this spike per release. |

## 4. Not observed

MultiEdit, NotebookEdit, Glob and Grep outside the project, an MCP tool with a long argument, a `needs` line for a Bash command with a heredoc, the line when two
prompts are queued, and whether a `PreToolUse` hook that rewrites a command changes the line. Each of them stays unconfirmed until observed.

## 5. Decision after the security re-review (F-8)

The lines of Write (`approve Write: <path>`) and Edit (`approve Update: <path>`) name only the path, while Allow grants the whole content, so a prompt for other content at the same path would be confirmed. Only Bash (one line), Read and WebFetch are confirmed by the key route; Write and Edit are Deny only and are answered by the hook route. A control or line-separator character in a command, path or URL (tab, VT, FF, U+0085, U+2028, U+2029, NUL, ESC) is never confirmed.
