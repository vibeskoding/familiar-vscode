# Spike: what the CLI shows when another hook answers a permission request

Run 2026-12-26 07:35 to 07:55 +07:00 (00:35 to 00:55Z), Claude Code CLI 2.1.357, `--model haiku --setting-sources project,local --permission-mode default`,
Linux, tmux, throwaway project. A temporary `--settings` file held two PermissionRequest hooks: one answers at once, one waits and logs signals.

## Results

| Question | Observed |
|---|---|
| Does the other hook end when one hook allows or denies? | No. No signal, its output stays connected; it runs until its own end or the session's (SIGTERM). The same after an answer in the terminal |
| Does a dialog appear? | Main thread: the session file says `waiting` from the moment the hooks start, and `busy` again 50 ms after the decision. A request that is not decided shows its dialog while the hooks run |
| Background sub-agent | No `waiting` and no dialog until EVERY hook has ended: its open request looks `busy`. The session status is therefore no evidence |
| Hook payload | No `tool_use_id` in PermissionRequest (PreToolUse and PostToolUse have it); `agent_id` for a sub-agent; `tool_input` equals the input in the transcript |

## What the transcript says about a decided call

| Record | Main thread | Sub-agent file |
|---|---|---|
| `call-started` `{ toolUseId, name, input }` | readable 12 to 14 ms after the call starts; not for a question | never written |
| attachment `hook_permission_decision` `{ toolUseID, decision, hookEvent }` | 150 to 260 ms; in a parallel batch only when the batch goes on (115 s seen) | only when the call ends (40 s seen) |
| `tool_use` | 105 to 590 ms; in a parallel batch as above | 105 to 120 ms |
| `tool_result` | 53 to 150 ms after the end | 56 ms after the end |

The `timestamp` of a record is when it was made, not when it could be read. A sub-agent's running Bash call is visible as a child process of the CLI,
`<shell> -c ... eval '<command>' < /dev/null && ...`, with `'` written as `'"'"'`.

The decisions of real hooks in the transcripts of 2026-12-24 to 26 came 147 to 581 ms after the call in 23 of 26 cases.

## Use

`src/core/decided-calls.js` (evidence; an open request is never settled by that of an equal one, in doubt the card stays), `src/core/request-gate.js` (the 1 s hold), `SessionFiles.steady` in `src/core/terminal-waiting.js` (a wait
counts once it is 0.8 s old). Not covered, the card stays until the call or the turn ends: a
sub-agent's long call that is not Bash, or is Bash while another request for the same command is open or was settled in the 3 s before it; equal calls made in parallel; a call
that ended before our hook had started; and a
result line over 1 MB that names its call after its content.
