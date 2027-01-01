# Spike: which plan the CLI goes on with after an edited approval

First run 2027-01-01 12:11 +07:00 (05:11Z), Claude Code CLI 2.1.357, `--bg --model haiku --permission-mode plan`, Linux, its own HOME under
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

## Allow with the unchanged input when there is no file to take

Run the same day, same set-up, one session per case. The file was changed after the request was made and before the allow.

| Case | Approved plan | The model went on with |
|---|---|---|
| file deleted | no `toolUseResult.plan`; "User has approved exiting plan mode. You can now proceed." | its own input text |
| file not readable (mode `000`) | the same | its own input text |
| file empty | `toolUseResult.plan` is `""`; the same result text | its own input text |
| file changed, and `planFilePath` left out of `updatedInput` | **the file's** | the file's |

So a missing or unreadable file leaves the text on screen in force, and Familiar does not refuse the approval for it. Leaving
`planFilePath` out of the answer does not stop the CLI from reading the file: only a changed `updatedInput.plan` does. An emptied file is
shown as it is (no text) and is not approved.

## Where the file is read

| Case | Familiar does |
|---|---|
| A `.md` file directly in `<config>/plans` | Reads it before every approval and after each change; offers "Edit plan" |
| A file elsewhere (a `plansDirectory` setting moves the folder) | Reads it before every approval for the comparison; no "Edit plan" |
| A symbolic or hard link, a folder or other non-file, a file that is not `.md` or is past the request bound, a name that is not an absolute plain path | Refuses the approval, says so, offers the terminal |

Not closed: between Familiar's last read and the CLI's read of an **unchanged** plan the file can still change (milliseconds). The CLI does the
same without Familiar. Not run: a live session with a `plansDirectory` setting; the host side is covered by tests with a file outside
`<config>/plans`.
