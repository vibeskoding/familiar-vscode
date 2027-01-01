# Spike: which plan the CLI goes on with after an edited approval

Run 2027-01-01 12:11 +07:00 (05:11Z), Claude Code CLI 2.1.357, `--bg --model haiku --permission-mode plan`, Linux, its own HOME under
`.cache/`, one session per case in its own project, Familiar's own PermissionRequest hook and spool (`--settings`), no other hook. Each plan
says "create out.txt containing alpha"; the changed text says another word, so the file the session then writes shows which plan it took.

## What the request holds

| Field | Observed |
|---|---|
| `tool_input` | `plan` (the text) and `planFilePath` (`<config>/plans/<words>.md`); the file holds exactly `plan` at that moment |
| `tool_use_id` | Not in the PermissionRequest payload |

## While the hook waits, then allow

| Case | Plan file | `updatedInput.plan` | Approved plan (`toolUseResult.plan`, result text, `out.txt`) | `planWasEdited` | File afterwards |
|---|---|---|---|---|---|
| control | as written | as sent | as written | no | as written |
| file only | changed (`bravo`) | as sent | **the file's** (`bravo`) | no; the result says "Approved Plan" | the file's |
| input only | as written | changed (`charlie`) | **`updatedInput`** (`charlie`) | yes; "Approved Plan (edited by user)" | overwritten with `charlie` |
| both | changed (`bravo`) | changed (`charlie`) | **`updatedInput`** (`charlie`) | yes; "Approved Plan (edited by user)" | overwritten with `charlie` |

The next turn did what the approved column says in all four cases.

## What follows for Familiar

| Rule | Reason |
|---|---|
| "Edit plan" is offered: both ways were proven | |
| A changed plan is approved with `updatedInput.plan` set to the text on screen | It wins over the file, so a file changed after the click changes nothing |
| An unchanged plan is approved only after the file was read again and found equal to the text on screen | With `updatedInput` unchanged the CLI takes the file: a change by anyone is approved unseen |
| The transcript shows `toolUseResult.plan` once the plan is approved | It is what the CLI went on with; the call's own input keeps the first text |

Not closed: between Familiar's last read and the CLI's read of an **unchanged** plan the file can still change (milliseconds). The CLI does the
same without Familiar. Not covered: a `plansDirectory` setting that moves the plans folder; Familiar then offers no Edit.
