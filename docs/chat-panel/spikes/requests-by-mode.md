# Spike: what the CLI asks in each mode, and what Familiar shows

Run 2027-01-01, Claude Code CLI 2.1.357, `--bg --model haiku`, Linux, its own HOME under `.cache/`, one session per case in its own project,
Familiar's own card host (`PanelCards`) with its PermissionRequest hook and spool, no other hook. The host answered each card the way a click
does; the editor was a fake. A session that planned in plan mode was run by the CLI on a larger model than the one asked for.

## Does the CLI ask, and which card shows

| Session mode | Shell command that writes | File edit | Question | Plan |
|---|---|---|---|---|
| Ask first (`default`) | asks; permission card | asks; permission card | asks; question card | after `EnterPlanMode`; plan card |
| Edit freely (`acceptEdits`) | asks; permission card | does not ask; no card | asks; question card | after `EnterPlanMode`; plan card |
| Plan only (`plan`) | not observed (1) | asks; permission card | asks; question card | asks; plan card |
| Auto (`auto`) | does not ask; no card | does not ask; no card | asks; question card | after `EnterPlanMode`; plan card |
| Bypass (`bypassPermissions`) | does not ask; no card | does not ask; no card | asks; question card | after `EnterPlanMode`; plan card |

1. The model would not call a writing command in plan mode: it ran a read-only one (no ask) and presented a plan instead.

Outside plan mode a first `ExitPlanMode` call fails in the CLI ("You are not in plan mode") without asking anyone. The model then calls
`EnterPlanMode`, which asks nothing, and the next `ExitPlanMode` asks.

One thing was wrong in the panel: the plan row of that first, failed call read "Kept planning". It now reads "Not presented, you were not
asked". Every other card and answer in this run behaved as listed.

## Each answer, and the mode afterwards

| Card | Answer | Effect | Mode afterwards |
|---|---|---|---|
| Shell, in `default` | Allow once | ran | `default` |
| Shell, in `default` | The CLI's own rule, not asked again | ran | `default` |
| Shell, in `default` | Deny | not run | `default` |
| Shell, in `default` | Deny with a note | not run; the model got the note | `default` |
| Shell, in `acceptEdits` | Allow once | ran | `acceptEdits` |
| Edit, in `default` | Allow once | written | `default` |
| Edit, in `default` | Allow and edit freely for this session | written | `acceptEdits` |
| Edit, in `default` | Deny, and Deny with a note | not written | `default` |
| Edit, in `plan` | Allow once | written | `plan` |
| Question, every mode | Answer | the model got the choice | unchanged |
| Question, in `default` | Skip | the model was told no | `default` |
| Plan, from every mode | Approve, ask before edits | approved; the next write asked | `default` |
| Plan, in a `plan` session | Approve, use auto mode | approved; the write ran unasked | `auto` |
| Plan, in a `plan` session | Keep planning, and Send feedback | not approved; the model got the text | `plan` |

Approving a plan with "ask before edits" leaves a session that was in Edit freely, Auto or Bypass in Ask first: the button sets that mode.
A session that started in Bypass gets "Approve, bypass permissions" as the second button. That button was not clicked in a live session; the
host tests cover its confirmation.

## Seen once

One run of the CLI's own rule ended with the session still waiting and nothing run. Eight reruns passed. The cause is not proven.
